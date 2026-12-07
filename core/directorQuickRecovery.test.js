import test from 'node:test';
import assert from 'node:assert/strict';
import { createQuickGenerationController } from './directorQuickGeneration.js';

const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const waitFor = async predicate => {
  for (let index = 0; index < 100; index += 1) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 2)); }
  throw new Error('test fixture never reached expected stage');
};

function makeFixture({ textHook, skillHook, saveHook, progressHook, groundedTiming=false, maxQualityAttempts=2,
  source='1-1 景：书房 夜 内\n甲：先把灯关了。\n乙：已经关好了。' } = {}) {
  const episode = { id: 'episode', title: '第1集', kind: 'episode', content: source };
  const project = { id: 'project', style: '真人电影集', aspectRatio: '9:16', episodes: [episode] };
  const skill = { id: 'skill', name: 'generic-fixture', content: '按照用户指定编号生成镜头提示词。' };
  const profile = { id: 'profile', model: 'mock' };
  const candidate = { segments: [
    { end: { unitId: 'u1' }, timing: { speechSeconds: 28, actionSeconds: 2, overlapSeconds: 0, transitionSeconds: 0 }, startState: '甲在灯旁', endState: '灯已熄灭', boundary: '切乙反应', visualNotes: [] },
    { end: { unitId: 'u2' }, timing: { speechSeconds: 8, actionSeconds: 2, overlapSeconds: 0, transitionSeconds: 0 }, startState: '灯已熄灭', endState: '灯保持熄灭', boundary: 'scene-end', visualNotes: [] },
  ] };
  let accountId = 'account';
  let currentSource = source;
  const records = new Map(), calls = [], commits = [], saves = [];
  const request = { accountId, project, episode, sceneLabel: '1-1', inputText: source, skill, profile, maxDurationSeconds: 30 };
  const deps = {
    groundedTiming,
    maxQualityAttempts,
    getContext: () => ({ accountId, project, episode, inputText: currentSource, skill, profile, permissions: { canGenerate: true } }),
    checkpoints: {
      list: async () => [...records.values()].map(value => structuredClone(value)),
      load: async ({ runId }) => structuredClone(records.get(runId)),
      save: async ({ run }) => { const copy = structuredClone(run); saves.push(copy); await saveHook?.(copy, saves.length); records.set(run.id, copy); },
    },
    executeText: async payload => {
      const type = payload.messages[0].content.includes('核对') ? 'audit' : 'plan';
      const call = { type, payload }; calls.push(call);
      const override = await textHook?.(call, calls, candidate);
      return override ?? JSON.stringify(type === 'plan' ? candidate : { ok: true, issues: [] });
    },
    executeSkill: async payload => {
      const labels = payload.expectedLabels || [...new Set(payload.input.match(/\d+-\d+-\d+/g))];
      const label = labels[0];
      const call = { type: 'skill', label, labels, payload }; calls.push(call);
      const override = await skillHook?.(call, calls);
      return { output: override ?? labels.map(current=>`${current}\n【画面内容】\n自然镜头与对应原话。`).join('\n\n') };
    },
    commitRun: async run => { commits.push(structuredClone(run)); return { applied: true }; },
    commitProgress: progressHook,
  };
  return { controller: createQuickGenerationController({...deps,legacyPromptReview:true}), deps, calls, commits, saves, records, request, candidate, changeAccount: () => { accountId = 'other'; }, changeSource: value => { currentSource = value; } };
}

test('partial whole-scene results are saved before repair fails and resume preserves accepted paid output',async()=>{
  const progress=[];let fail=true,paidCalls=0;
  const f=makeFixture({progressHook:async run=>{progress.push(structuredClone(run));return {applied:true};},skillHook:async call=>{
    if(!fail)return;
    if(++paidCalls===1)return `${call.labels[0]}\n【画面内容】\n自然镜头与对应原话。`;
    throw new Error('网络中断');
  }});
  const stopped=await f.controller.start(f.request);
  assert.equal(stopped.phase,'failed');
  assert.equal(Object.values(progress[0].segmentDrafts).filter(d=>d.prompt?.content).length,1);
  assert.equal(Object.values(progress[0].segmentDrafts).filter(d=>d.validated).length,0);
  assert.equal(Object.values(progress.at(-1).segmentDrafts).filter(d=>d.validated).length,1);
  const first=stopped.plan.segments[0],accepted=structuredClone(stopped.segmentDrafts[first.id].prompt);
  assert.equal(stopped.wholeSceneResponses[0].output,accepted.content);
  fail=false;const done=await f.controller.resume(stopped.id);
  assert.equal(done.phase,'completed');assert.equal(f.calls.filter(c=>c.type==='skill').length,3);
  assert.deepEqual(done.segmentDrafts[first.id].prompt,accepted);
  assert.deepEqual(done.promptIds,stopped.promptIds);
  const resumed=f.calls.filter(c=>c.type==='skill').at(-1);
  assert.deepEqual(resumed.labels,['1-1-1','1-1-2']);
  assert.deepEqual(resumed.payload.preservedPrompts,[{label:'1-1-1',content:accepted.content}]);
  assert.match(resumed.payload.input,/（1）/);assert.match(resumed.payload.input,/（2）/);
});

test('truncated output gets one bounded retry with larger output budget',async()=>{
  let count=0;
  const f=makeFixture({skillHook:async call=>{if(call.label==='1-1-1'&&++count===1)throw Object.assign(new Error('模型输出被截断'),{partialText:'部分付费输出'});}});
  const done=await f.controller.start(f.request);
  assert.equal(done.phase,'completed');assert.equal(done.recoveries.length,1);
  assert.equal(f.calls.filter(c=>c.label==='1-1-1')[1].payload.maxOutputTokens,32768);
  assert.equal(done.recoveries[0].partialText,'部分付费输出');
});

test('ambiguous timeout is not automatically billed again',async()=>{
  const f=makeFixture({skillHook:async()=>{throw new Error('请求超时');}});
  const run=await f.controller.start(f.request);assert.equal(run.phase,'failed');
  assert.equal(f.calls.filter(c=>c.type==='skill').length,1);
});

test('HTTP gateway failures never automatically repeat a possibly forwarded request, with or without partial paid text', async () => {
  for (const status of [502, 503, 504]) for (const partialText of ['', '已付费的部分正文']) {
    const f=makeFixture({skillHook:async()=>{throw Object.assign(new Error(`HTTP ${status}`), {partialText});}});
    const run=await f.controller.start(f.request);
    assert.equal(run.phase,'failed');
    assert.equal(f.calls.filter(call=>call.type==='skill').length,1);
    if(partialText)assert.equal(run.wholeSceneResponses[0].output,partialText);
  }
});

test('grounded short scene is one real short segment rather than an inflated 30-second clip',async()=>{
  const f=makeFixture({groundedTiming:true,textHook:async call=>call.type==='plan'?JSON.stringify({segments:[{end:{unitId:'u2'},timing:{speechSeconds:30,actionSeconds:7,overlapSeconds:0,transitionSeconds:0},startState:'灯亮',endState:'灯灭',boundary:'scene-end',visualNotes:[]}]}):undefined});
  const run=await f.controller.start(f.request);assert.equal(run.phase,'completed');
  assert.equal(run.plan.segments.length,1);assert.equal(run.plan.segments[0].recommendedDurationSeconds,3, 'ten spoken characters do not justify seven additional seconds of invented staging');
});

test('classic 45-second compression restores a completed original reply from an older checkpoint', async () => {
  const source = `1-1 景：书房 夜 内\n甲：${'我'.repeat(188)}。`;
  const f = makeFixture({ source, groundedTiming: true, textHook: (call, calls, candidate) => call.type === 'plan'
    ? JSON.stringify({ segments: [{ ...candidate.segments[0], timing: { speechSeconds: 47, actionSeconds: 0, overlapSeconds: 0, transitionSeconds: 0 } }] })
    : undefined });
  const first = await f.controller.start({ ...f.request, maxDurationSeconds: 45 });
  assert.equal(first.phase, 'completed');
  assert.equal(first.plan.segments[0].durationCompression.naturalEstimatedSeconds, 47);
  const restored = makeFixture({ source, groundedTiming: true });
  const checkpoint = { ...first, processingVersion: 9, phase: 'needs-review', checks: { audited: false, ranges: {} } };
  restored.records.set(first.id, JSON.parse(JSON.stringify(checkpoint)));
  await restored.controller.restore();
  const recovered = await restored.controller.resume(first.id);
  assert.equal(recovered.phase, 'completed');
  assert.equal(recovered.recoveredPaidPartition, true);
  assert.deepEqual(recovered.plan.segments[0].durationCompression, first.plan.segments[0].durationCompression);
  assert.deepEqual(recovered.promptIds, first.promptIds);
  assert.equal(restored.calls.filter(call => call.type === 'skill' || call.type === 'plan').length, 0);
});

test('underfilled model beats are packed and committed without another paid planning call',async()=>{
  const progress=[];
  const f=makeFixture({groundedTiming:true,progressHook:async run=>{progress.push(run);return {applied:true};}});
  const run=await f.controller.start(f.request);
  assert.equal(run.phase,'completed');assert.equal(run.plan.segments.length,1);
  assert.equal(f.calls.filter(c=>c.type==='plan').length,1);
  assert.equal(f.calls.filter(c=>c.type==='skill').length,1);
  assert.equal(Object.keys(progress[0].segmentDrafts).length,1);
  assert.equal(Object.values(progress[0].segmentDrafts)[0].validated,false);
  assert.equal(Object.values(progress.at(-1).segmentDrafts)[0].validated,true);
  assert.equal(run.planPacking.originalSegmentCount,2);
});

test('planning repair receives the previous candidate and preserves rejected evidence',async()=>{
  let plans=0;
  const f=makeFixture({textHook:async(call,calls,candidate)=>{
    if(call.type!=='plan')return;
    if(++plans===1){const bad=structuredClone(candidate);bad.segments[0].end.prefix='无此原文';return JSON.stringify(bad);}
    assert.ok(call.payload.messages.some(m=>m.role==='assistant'&&m.content.includes('无此原文')));
  }});
  const run=await f.controller.start(f.request);
  assert.equal(run.phase,'completed');assert.equal(run.planningHistory.length,1);
  assert.equal(run.planningHistory[0].issues[0].code,'INVALID_ANCHOR');
});

test('explicit resume gets a fresh bounded repair round for rejected segments',async()=>{
  let bad=true;const f=makeFixture({skillHook:async()=>bad?'编号缺失且无法解析':undefined});
  const failed=await f.controller.start(f.request);assert.equal(failed.phase,'needs-review');
  bad=false;const done=await f.controller.resume(failed.id);assert.equal(done.phase,'completed');
});

test('planning capacity feedback explains that a long scene must become multiple clips',async()=>{
 let plans=0;const f=makeFixture({textHook:async call=>{
   if(call.type==='plan'&&++plans===1)return JSON.stringify({capacityIssue:{message:'整场超过30秒'}});
   if(call.type==='plan')assert.match(call.payload.messages.at(-1).content,/上限只限制每一条视频/);
 }});
 const run=await f.controller.start(f.request);assert.equal(run.phase,'completed');assert.equal(plans,2);
});

test('legacy rejected paid drafts are revalidated locally before any new Skill request',async()=>{
 const before=makeFixture();const completed=await before.controller.start(before.request);
 const legacy={...completed,processingVersion:1,phase:'needs-review',checks:{audited:false,ranges:{}}};
 for(const [id,draft] of Object.entries(legacy.segmentDrafts)){draft.validated=false;draft.issues=[{code:'DIALOGUE_TEXT_CHANGED'}];legacy.segmentQualityFailures[id]=3;}
 const restored=makeFixture();restored.records.set(legacy.id,legacy);await restored.controller.restore();
 const done=await restored.controller.resume(legacy.id);assert.equal(done.phase,'completed');
 assert.equal(restored.calls.filter(c=>c.type==='skill').length,0);assert.deepEqual(done.promptIds,completed.promptIds);
});

test('legacy inflated plan is rechecked and old paid drafts remain available while replanning',async()=>{
 const before=makeFixture();const completed=await before.controller.start(before.request);
 const restored=makeFixture({groundedTiming:true,textHook:async call=>call.type==='plan'?JSON.stringify({segments:[{end:{unitId:'u2'},timing:{speechSeconds:3,actionSeconds:7,overlapSeconds:0,transitionSeconds:0},startState:'灯亮',endState:'灯灭',boundary:'scene-end',visualNotes:[]}]}):undefined});
 const legacy={...completed,processingVersion:1,phase:'needs-review',checks:{audited:false,ranges:{}}};
 restored.records.set(legacy.id,legacy);await restored.controller.restore();const done=await restored.controller.resume(legacy.id);
 assert.equal(done.phase,'completed');assert.equal(done.plan.segments.length,1);assert.equal(done.previousDrafts.length,2);
 assert.equal(done.previousPlan.segments.length,2);assert.equal(restored.calls.filter(c=>c.type==='plan').length,1);
});

test('pause and resume before old response returns keeps fixed IDs and ignores old response', async () => {
  const pending = deferred(); let first = true;
  const fixture = makeFixture({ skillHook: async call => { if (call.label === '1-1-1' && first) { first = false; return pending.promise; } } });
  const oldTask = fixture.controller.start(fixture.request);
  await waitFor(() => fixture.calls.some(call => call.type === 'skill'));
  const run = fixture.controller.entries()[0];
  const ids = [...run.promptIds];
  await fixture.controller.stop(run.id);
  const completed = await fixture.controller.resume(run.id);
  assert.equal(completed.phase, 'completed');
  assert.deepEqual(completed.promptIds, ids);
  pending.resolve('9-9-9\n这个晚回包不得写入');
  await oldTask;
  assert.equal(fixture.commits.length, 1);
  assert.ok(!JSON.stringify(fixture.commits[0]).includes('晚回包'));
});

test('stop during the initial durable checkpoint does not start a model request afterward', async () => {
  const pending = deferred();
  const fixture = makeFixture({ saveHook: async (run, number) => { if (number === 1) await pending.promise; } });
  const started = fixture.controller.start(fixture.request);
  await waitFor(() => fixture.saves.length === 1);
  const run = fixture.controller.entries()[0];
  const stopped = fixture.controller.stop(run.id);
  pending.resolve();
  await stopped;
  await started;
  assert.equal(fixture.calls.length, 0);
  assert.equal(fixture.controller.get(run.id).phase, 'paused');
});

test('restored validated-plan input reuses saved planning response without billing planning twice', async () => {
  const fixture = makeFixture();
  const complete = await fixture.controller.start(fixture.request);
  const paused = fixture.saves.find(run => run.phase === 'validating-plan');
  assert.ok(paused.lastPlanningOutput);
  const restored = makeFixture();
  restored.records.set(paused.id, { ...paused, phase: 'paused' });
  await restored.controller.restore();
  const done = await restored.controller.resume(paused.id);
  assert.equal(done.phase, 'completed');
  assert.equal(restored.calls.filter(call => call.type === 'plan').length, 0);
  assert.deepEqual(done.plan.segments.map(segment => segment.recommendedDurationSeconds), [30, 10]);
  assert.equal(done.id, complete.id);
});

test('first lighting baseline and accepted draft survive interrupted whole-scene repair', async () => {
  let failed = false,paidCalls=0;
  const firstContent='1-1-1\n【整体视听】\n光影基调：测试固定基准\n镜头：甲关闭灯。';
  const fixture = makeFixture({ skillHook: async call => {
    if (++paidCalls>1) { failed = true; throw new Error('模拟断网'); }
    return firstContent;
  } });
  const interrupted = await fixture.controller.start(fixture.request);
  assert.equal(interrupted.phase, 'failed'); assert.equal(failed, true);
  assert.equal(interrupted.sharedBaseline, '测试固定基准');
  const resumed = makeFixture({ skillHook: async call => {
    assert.deepEqual(call.labels,['1-1-1','1-1-2']);
    assert.deepEqual(call.payload.preservedPrompts,[{label:'1-1-1',content:firstContent}]);
    return `${firstContent}\n\n1-1-2\n光影基调：测试固定基准\n乙在灯灭后回答。`;
  } });
  resumed.records.set(interrupted.id, structuredClone(interrupted));
  await resumed.controller.restore();
  const done = await resumed.controller.resume(interrupted.id);
  assert.equal(done.phase, 'completed');
  assert.deepEqual(done.promptIds, interrupted.promptIds);
  assert.equal(resumed.calls.filter(call => call.type === 'skill').length, 1);
  assert.equal(done.segmentDrafts[done.plan.segments[0].id].prompt.content,firstContent);
  assert.match(JSON.stringify(resumed.calls.find(call => call.type === 'skill').payload), /测试固定基准/);
});

test('changed source or account while waiting prevents committing any late response', async () => {
  for (const change of ['source', 'account']) {
    const pending = deferred();
    const fixture = makeFixture({ skillHook: async () => pending.promise });
    const task = fixture.controller.start(fixture.request);
    await waitFor(() => fixture.calls.some(call => call.type === 'skill'));
    if (change === 'source') fixture.changeSource('1-1 景：书房 夜 内\n甲已经退出。'); else fixture.changeAccount();
    pending.resolve('1-1-1\n旧场景结果');
    const run = await task;
    assert.equal(run.phase, change === 'source' ? 'stale' : 'paused');
    assert.equal(fixture.commits.length, 0);
  }
});

test('semantic review annotates existing outputs once without paid quality regeneration', async () => {
  let first = true;
  const fixture = makeFixture({skillHook:async call=>{if(call.label==='1-1-1'&&first){first=false;return '缺失编号';}}, textHook: async call => call.type === 'audit' ? JSON.stringify({ ok: false, issues: [{ code: 'STATE_RESET', segmentIndex: 1, message: '灯状态需要复核', evidence: { sourceQuote: '灯关了' } }] }) : undefined });
  const run = await fixture.controller.start(fixture.request);
  assert.equal(run.phase, 'completed');
  assert.equal(run.auditWarnings[0].code, 'STATE_RESET');
  assert.equal(fixture.commits.length, 1);
  assert.equal(fixture.calls.filter(call => call.type === 'audit').length, 1);
  assert.equal(fixture.calls.filter(call => call.type === 'skill' && call.label === '1-1-1').length, 2);
});

test('malformed planning replies recover locally and proceed to Skill, without more planning calls',async()=>{
 const f=makeFixture({groundedTiming:true,textHook:call=>call.type==='plan'?'JSON已截断 {':undefined});
 const run=await f.controller.start(f.request);
 assert.equal(run.phase,'completed');assert.equal(run.planRecovery.method,'source-timing-recovery');
 assert.equal(f.calls.filter(c=>c.type==='plan').length,2);assert.equal(f.calls.filter(c=>c.type==='skill').length,1);
 assert.equal(run.plan.segments.map(s=>run.plan.sourceText.slice(s.sourceStart,s.sourceEnd)).join(''),run.plan.sourceText);
});
test('prior interrupted planning checkpoint resumes through local recovery and preserves completed result IDs',async()=>{
 const f=makeFixture({groundedTiming:true,textHook:call=>call.type==='plan'?'{broken':undefined});
 const run=await f.controller.start(f.request);assert.equal(run.phase,'completed');
 const saved={...run,phase:'needs-review',plan:null,segmentDrafts:{},checks:{audited:false,ranges:{}},wholeSceneResponses:[],processedWholeSceneResponseIndex:-1,planQualityFailures:2};
 f.records.set(run.id,saved);const controller=createQuickGenerationController({...f.deps,legacyPromptReview:true});
 const resumed=await controller.resume(run.id);assert.equal(resumed.phase,'completed');
 const ids=[...resumed.promptIds];await controller.resume(run.id);assert.deepEqual(controller.get(run.id).promptIds,ids);
});

test('valid JSON with null segment still recovers instead of throwing during calibration',async()=>{
 const f=makeFixture({groundedTiming:true,textHook:call=>call.type==='plan'?'{"segments":[null]}':undefined});
 const run=await f.controller.start(f.request);assert.equal(run.phase,'completed');assert.equal(run.planRecovery.method,'source-timing-recovery');
 assert.equal(f.calls.filter(c=>c.type==='skill').length,1);
});
