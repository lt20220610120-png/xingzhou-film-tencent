import test from 'node:test';
import assert from 'node:assert/strict';
import { createQuickGenerationController } from './directorQuickGeneration.js';
import { createSceneSnapshot, commitQuickSceneRun, directorSceneInput } from './directorQuickStore.js';
import { buildSceneSourceTape, validateScenePlan } from './directorSegmentation.js';

function fixture(source, candidate, { maxDurationSeconds = 30 } = {}) {
  const episode = { id: 'episode', title: '第1集', content: source };
  const project = { id: 'project', name: '旧付费草稿恢复', style: '真人电影集', aspectRatio: '9:16', episodes: [episode] };
  const skill = { id: 'skill', name: 'generic', content: '生成编号提示词' };
  const profile = { id: 'profile', model: 'mock' };
  let state = { accountId: 'account', directorProjects: [project], skills: [skill], apiProfiles: [profile] };
  const records = new Map(), calls = [];
  const request = { accountId: state.accountId, project, episode, sceneLabel: '1-1', inputText: source, maxDurationSeconds, skill, profile };
  const getContext = () => {
    const project = state.directorProjects[0], episode = project.episodes[0];
    return { ...request, project, episode, inputText: directorSceneInput(project, episode, '1-1'), permissions: { canGenerate: true } };
  };
  const commit = async (run, partial) => {
    const result = commitQuickSceneRun(state, run, { partial });
    state = result.state;
    return result;
  };
  const controllerDeps = {legacyPromptReview:true,
    groundedTiming: true, maxQualityAttempts: 1, getContext,
    checkpoints: {
      save: async ({ run }) => records.set(run.id, structuredClone(run)),
      list: async () => [...records.values()].map(run => structuredClone(run)),
      load: async ({ runId }) => structuredClone(records.get(runId)),
    },
    executeText: async ({ messages }) => {
      const audit = messages[0].content.includes('核对'); calls.push(audit ? 'audit' : 'plan');
      return JSON.stringify(audit ? { ok: true, issues: [] } : candidate);
    },
    executeSkill: async ({ expectedLabels, preservedPrompts = [] }) => {
      calls.push('whole-scene');
      return expectedLabels.map(label => preservedPrompts.find(prompt => prompt.label === label)?.content || `${label}\n本次新生成的完整提示词。`).join('\n\n');
    },
    commitProgress: run => commit(run, true), commitRun: run => commit(run, false),
  };
  const reopen = options=>createQuickGenerationController({...controllerDeps,...options});
  return { request, controller:reopen(), reopen, records, calls, get state() { return state; }, set state(value) { state = value; } };
}

async function seedPartial(f, source, timings) {
  const snapshot = await createSceneSnapshot(f.request), tape = buildSceneSourceTape(source);
  const candidate = { segments: timings.map((speechSeconds, index) => ({
    end: { unitId: tape.units[index].id }, timing: { speechSeconds, actionSeconds: 0, overlapSeconds: 0, transitionSeconds: 0 },
    startState: '原文起点', endState: '原文终点', boundary: '原文衔接', visualNotes: [],
  })) };
  // The real older release had already approved this plan and saved its first
  // paid card. Seed it through the real store, without bypassing commit checks.
  const checked = validateScenePlan(candidate, { tape, maxDurationSeconds: 30 });
  assert.equal(checked.ok, true);
  const plan = {
    ...checked.plan, id: 'plan-legacy', version: 1, sceneLabel: snapshot.sceneLabel,
    sourceHash: snapshot.sourceHash, settingsHash: snapshot.settingsHash, skillHash: snapshot.skillHash, profileHash: snapshot.profileHash,
    rulesVersion: snapshot.rulesVersion, createdAt: '2026-10-01T00:00:00Z',
  };
  const run = {
    id: 'legacy', kind: 'scene', processingVersion: 3, snapshot, plan, phase: 'failed', commitKey: 'legacy',
    promptIds: plan.segments.map((_, i) => `paid-${i + 1}`),
    segmentDrafts: { [plan.segments[0].id]: { prompt: { label: '1-1-1', content: '1-1-1\n原来已经付费保存的提示词。' }, validated: true, baseline: '' } },
    checks: { audited: false, ranges: {} }, errors: [{ code: 'FAILED', message: '旧请求中断' }],
    segmentQualityFailures: {}, auditRepairIndexes: [], revision: 1,
  };
  const partial = commitQuickSceneRun(f.state, run, { partial: true });
  assert.equal(partial.applied, true, partial.conflict);
  f.state = partial.state; f.records.set(run.id, structuredClone(run));
  return run;
}

test('same-partition legacy resume keeps the published plan immutable and commits remaining cards through the real store', async () => {
  const source = `1-1 景：屋内 日 内\n甲：${'甲'.repeat(120)}。\n乙：${'乙'.repeat(40)}。`;
  const f = fixture(source, null), legacy = await seedPartial(f, source, [30, 10]);
  const publishedJson = JSON.stringify(f.state.directorProjects[0].episodes[0].quickScenePlans[0]);
  await f.controller.restore(); const done = await f.controller.resume(legacy.id);
  assert.equal(done.phase, 'completed', JSON.stringify(done.errors));
  assert.deepEqual(f.calls, ['whole-scene', 'audit']);
  assert.deepEqual(done.promptIds, legacy.promptIds);
  const project = f.state.directorProjects[0], episode = project.episodes[0];
  assert.equal(JSON.stringify(episode.quickScenePlans[0]), publishedJson);
  assert.deepEqual(episode.prompts.map(prompt => prompt.id), ['paid-1', 'paid-2']);
  assert.equal(episode.prompts[0].content, legacy.segmentDrafts[legacy.plan.segments[0].id].prompt.content);
  assert.equal(episode.prompts.every(prompt => prompt.sceneAuditStatus === 'passed'), true);
  assert.equal(project.promptHistory.length, 2);
});

test('version 6 complete paid drafts retain a legal published partition after dialogue parsing improves', async () => {
  const source = `1-1 景：屋内 日 内\n甲：${'甲'.repeat(80)}。\n乙：${'乙'.repeat(40)}。`;
  const f = fixture(source, null), legacy = await seedPartial(f, source, [30, 10]);
  legacy.processingVersion = 6;
  legacy.segmentDrafts[legacy.plan.segments[1].id] = { prompt: { label: '1-1-2', content: '1-1-2\n已付费保存的后一条。' }, validated: false };
  f.records.set(legacy.id, structuredClone(legacy));
  await f.controller.restore();const done = await f.controller.resume(legacy.id);
  assert.equal(done.phase, 'completed', JSON.stringify(done.errors));
  assert.deepEqual(f.calls, ['audit']);
  assert.deepEqual(done.plan, legacy.plan);
  assert.deepEqual(done.promptIds, legacy.promptIds);
  assert.equal(f.state.directorProjects[0].episodes[0].prompts.length, 2);
});

test('version 9 rejected storage recovers complete paid short clips without another generation request',async()=>{
 const source=`1-1 景：屋内 日 内\n甲：${'甲'.repeat(80)}。\n乙：${'乙'.repeat(40)}。`;
 const f=fixture(source,null),legacy=await seedPartial(f,source,[30,10]);
 legacy.processingVersion=9;legacy.phase='stale';legacy.reviewPolicy='advisory';
 Object.assign(legacy.plan.segments[0],{timing:{speechSeconds:20,actionSeconds:0,overlapSeconds:0,transitionSeconds:0},estimatedSeconds:20,recommendedDurationSeconds:20});
 for(const segment of legacy.plan.segments)legacy.segmentDrafts[segment.id]={prompt:{label:`1-1-${segment.index}`,content:`1-1-${segment.index}\n已付费返回但旧版拒绝保存的内容。`},validated:false,generationComplete:true};
 Object.assign(f.state.directorProjects[0].episodes[0],{quickScenePlans:[],prompts:[],activeQuickScenePlanIds:{}});f.state.directorProjects[0].promptHistory=[];
 f.records.set(legacy.id,structuredClone(legacy));await f.controller.restore();const done=await f.controller.resume(legacy.id);
 assert.equal(done.phase,'completed',JSON.stringify(done.errors));assert.deepEqual(f.calls,['audit']);
 assert.deepEqual(done.plan,legacy.plan);assert.deepEqual(done.promptIds,legacy.promptIds);
 assert.equal(f.state.directorProjects[0].episodes[0].prompts.length,2);
 assert.deepEqual(f.state.directorProjects[0].episodes[0].prompts.map(p=>p.recommendedDurationSeconds),[20,10]);
});

test('new sixteen-beat model plan becomes four full clips before Skill and saves all four through the real store',async()=>{
 const source='1-1 景：屋内 日 内\n'+Array.from({length:16},(_,i)=>`${i%2?'乙':'甲'}：${'字'.repeat(24)}。`).join('\n');
 const tape=buildSceneSourceTape(source),candidate={segments:tape.units.map(unit=>({end:{unitId:unit.id},timing:{speechSeconds:6,actionSeconds:0,overlapSeconds:0,transitionSeconds:0},startState:'原文起点',endState:'原文终点',boundary:'换话',visualNotes:[]}))};
 const f=fixture(source,candidate,{maxDurationSeconds:32}),done=await f.controller.start(f.request);
 assert.equal(done.phase,'completed',JSON.stringify(done.errors));assert.equal(done.plan.segments.length,4);
 assert.deepEqual(f.calls,['plan','whole-scene','audit']);
 assert.deepEqual(f.state.directorProjects[0].episodes[0].prompts.map(p=>p.recommendedDurationSeconds),[30,30,30,6]);
 assert.equal(done.plan.segments.map(s=>done.plan.sourceText.slice(s.sourceStart,s.sourceEnd)).join(''),tape.sourceText);
 assert.equal(f.state.directorProjects[0].promptHistory.length,4);
});

for (const plannerFailed of [false,true]) {
  test(`classic 15-second compact plan ${plannerFailed?'recovers locally':'recalibrates and merges'} and restores through the real store`,async()=>{
    const source='1-1 景：屋内 日 内\n甲：'+'天'.repeat(36)+'。\n乙：'+'地'.repeat(36)+'。';
    const tape=buildSceneSourceTape(source);
    const candidate={segments:tape.units.map(unit=>({
      end:{unitId:unit.id},timing:{speechSeconds:4,actionSeconds:0,overlapSeconds:0,transitionSeconds:0},
      startState:'原文起点',endState:'原文终点',boundary:'换话',visualNotes:[],
    }))};
    const f=fixture(source,plannerFailed?null:candidate,{maxDurationSeconds:15});
    const done=await f.controller.start(f.request);
    assert.equal(done.phase,'completed',JSON.stringify(done.errors));
    assert.deepEqual(done.plan.segments.map(item=>item.estimatedSeconds),[15]);
    assert.equal(done.plan.segments[0].durationCompression.naturalEstimatedSeconds,18);
    assert.equal(done.plan.segments[0].durationCompression.paceFactor,1.2);
    if(plannerFailed)assert.equal(done.planRecovery.method,'source-timing-recovery');
    else assert.ok(done.timingCalibration.changes.some(entry=>entry.wholeSceneMerged));

    f.state.directorProjects[0].promptHistory=[];
    Object.assign(f.state.directorProjects[0].episodes[0],{prompts:[],quickScenePlans:[],activeQuickScenePlanIds:{}});
    f.records.set(done.id,JSON.parse(JSON.stringify(done)));
    const reopened=f.reopen({editorialPlanning:true});
    await reopened.restore();
    const restored=await reopened.resume(done.id,{restoreOutput:true});
    assert.deepEqual(restored.plan,done.plan);
    assert.deepEqual(restored.promptIds,done.promptIds);
    assert.deepEqual(f.state.directorProjects[0].episodes[0].prompts[0].durationCompression,done.plan.segments[0].durationCompression);
    assert.deepEqual(f.calls,['plan','whole-scene','audit']);
  });
}

test('production editorial controller resumes a legal unpaid classic checkpoint using its original partition',async()=>{
  const source='1-1 景：屋内 日 内\n甲：'+'天'.repeat(44)+'。\n乙：'+'地'.repeat(44)+'。';
  const seed=fixture(source,null,{maxDurationSeconds:15});
  const tape=buildSceneSourceTape(source);
  const candidate={segments:tape.units.map(unit=>({
    end:{unitId:unit.id},timing:{speechSeconds:11,actionSeconds:0,overlapSeconds:0,transitionSeconds:0},
    startState:'原文起点',endState:'原文终点',boundary:'换话',visualNotes:[],
  }))};
  const started=fixture(source,candidate,{maxDurationSeconds:15});
  const first=await started.controller.start(started.request);
  assert.equal(first.phase,'completed');
  seed.records.set(first.id,JSON.parse(JSON.stringify({
    ...first,phase:'paused',checks:{audited:false,ranges:{}},segmentDrafts:{},wholeSceneResponses:[],
    wholeSceneOutput:'',processedWholeSceneResponseIndex:-1,
  })));
  const reopened=seed.reopen({editorialPlanning:true});
  await reopened.restore();
  const done=await reopened.resume(first.id);
  assert.equal(done.phase,'completed',JSON.stringify(done.errors));
  assert.deepEqual(done.plan,first.plan);
  assert.deepEqual(done.promptIds,first.promptIds);
  assert.deepEqual(seed.calls,['whole-scene','audit']);
});

test('version 7 partial paid partition stays immutable when source parsing reduces its estimated duration', async () => {
  const source = `1-1 景：屋内 日 内\n甲：${'甲'.repeat(80)}。\n乙：${'乙'.repeat(40)}。`;
  const f = fixture(source, null), legacy = await seedPartial(f, source, [30, 10]);
  legacy.processingVersion = 7;
  // The old parser thought the next utterance could not fit. Correct parsing
  // removes that reason for an early cut; it does not invalidate paid content.
  legacy.plan.segments[0].timing.speechSeconds = 20;
  legacy.plan.segments[0].estimatedSeconds = 20;
  legacy.plan.segments[0].recommendedDurationSeconds = 20;
  f.state.directorProjects[0].episodes[0].quickScenePlans[0] = structuredClone(legacy.plan);
  f.records.set(legacy.id, structuredClone(legacy));
  await f.controller.restore(); const done = await f.controller.resume(legacy.id);
  assert.equal(done.phase, 'completed', JSON.stringify(done.errors));
  assert.deepEqual(f.calls, ['whole-scene', 'audit']);
  assert.deepEqual(done.plan, legacy.plan);
  assert.deepEqual(done.promptIds, legacy.promptIds);
  assert.equal(f.state.directorProjects[0].episodes[0].prompts[0].content, legacy.segmentDrafts[legacy.plan.segments[0].id].prompt.content);
});

test('version 6 format-marker recovery reuses matching paid speech with fresh plan provenance', async () => {
  const source = '1-1 景：房间 日 内\n甲：好。\n-->';
  const f = fixture(source, null), legacy = await seedPartial(f, source, [2]);
  legacy.processingVersion = 6;
  legacy.plan.sourceText += '\n-->';
  f.records.set(legacy.id, structuredClone(legacy));
  await f.controller.restore();const done = await f.controller.resume(legacy.id);
  assert.equal(done.phase, 'completed', JSON.stringify(done.errors));
  assert.deepEqual(f.calls, ['audit']);
  assert.notEqual(done.plan.id, legacy.plan.id);
  assert.equal(done.segmentDrafts[done.plan.segments[0].id].prompt.content, legacy.segmentDrafts[legacy.plan.segments[0].id].prompt.content);
  assert.ok(f.state.directorProjects[0].episodes[0].prompts.some(prompt => prompt.id === 'paid-1'));
});

test('version 7 unpublished underfilled plan is repacked before requesting new output', async () => {
  const source = `1-1 景：屋内 日 内\n甲：${'甲'.repeat(80)}。\n乙：${'乙'.repeat(40)}。`;
  const f = fixture(source, null), legacy = await seedPartial(f, source, [30,10]);
  legacy.processingVersion=7;
  Object.assign(legacy.plan.segments[0], {timing:{speechSeconds:20,actionSeconds:0,overlapSeconds:0,transitionSeconds:0},estimatedSeconds:20,recommendedDurationSeconds:20});
  legacy.segmentDrafts={};
  const project=f.state.directorProjects[0];project.promptHistory=[];
  Object.assign(project.episodes[0],{prompts:[],quickScenePlans:[],activeQuickScenePlanIds:{}});
  f.records.set(legacy.id,structuredClone(legacy));
  await f.controller.restore();const done=await f.controller.resume(legacy.id);
  assert.equal(done.phase,'completed',JSON.stringify(done.errors));
  assert.equal(done.plan.segments.length,1);assert.notEqual(done.plan.id,legacy.plan.id);
  assert.deepEqual(f.calls,['whole-scene','audit']);
});

test('format-marker migration preserves different paid performances at repeated source positions', async () => {
  const source = `1-1 景：屋内 日 内\n甲：${'甲'.repeat(120)}。\n乙：${'乙'.repeat(120)}。\n甲：${'甲'.repeat(120)}。\n-->`;
  const f=fixture(source,null),legacy=await seedPartial(f,source,[30,30,30]);
  legacy.processingVersion=6;
  legacy.plan.sourceText+='\n-->';
  const outputs=['原场景第一处，甲站在门边。','原场景第二处，乙站在窗边。','原场景第三处，甲已经走到桌边。'];
  legacy.plan.segments.forEach((segment,index)=>{
    legacy.segmentDrafts[segment.id]={prompt:{label:`1-1-${index+1}`,content:`1-1-${index+1}\n${outputs[index]}`},validated:false};
  });
  f.records.set(legacy.id,structuredClone(legacy));
  await f.controller.restore();const done=await f.controller.resume(legacy.id);
  assert.equal(done.phase,'completed',JSON.stringify(done.errors));
  assert.deepEqual(f.calls,['audit']);
  assert.equal(done.plan.segments.length,3);
  done.plan.segments.forEach((segment,index)=>assert.equal(done.segmentDrafts[segment.id].prompt.content,`1-1-${index+1}\n${outputs[index]}`));
});

test('a shorter legacy scene gets a fresh merged plan ID while preserving its previous paid card and plan history', async () => {
  const source = `1-1 景：屋内 日 内\n甲：${'甲'.repeat(40)}。\n乙：${'乙'.repeat(40)}。`;
  const tape = buildSceneSourceTape(source);
  const candidate = { segments: [{ end: { unitId: tape.units.at(-1).id }, timing: { speechSeconds: 20, actionSeconds: 0, overlapSeconds: 0, transitionSeconds: 0 }, startState: '原文起点', endState: '原文终点', boundary: 'scene-end', visualNotes: [] }] };
  const f = fixture(source, candidate), legacy = await seedPartial(f, source, [30, 10]);
  const publishedJson = JSON.stringify(f.state.directorProjects[0].episodes[0].quickScenePlans[0]);
  await f.controller.restore(); const done = await f.controller.resume(legacy.id);
  assert.equal(done.phase, 'completed', JSON.stringify(done.errors));
  assert.deepEqual(f.calls, ['plan', 'whole-scene', 'audit']);
  assert.equal(done.plan.segments.length, 1); assert.equal(done.plan.segments[0].recommendedDurationSeconds, 20);
  assert.notEqual(done.plan.id, legacy.plan.id); assert.notEqual(done.plan.id, 'plan-legacy');
  assert.equal(done.promptIds.length, 1); assert.equal(done.promptIds.includes('paid-1'), false);
  assert.equal(done.previousDrafts[0].prompt.content, legacy.segmentDrafts[legacy.plan.segments[0].id].prompt.content);
  const project = f.state.directorProjects[0], episode = project.episodes[0];
  assert.equal(JSON.stringify(episode.quickScenePlans[0]), publishedJson);
  assert.equal(episode.quickScenePlans.length, 2); assert.equal(episode.activeQuickScenePlanIds['1-1'], done.plan.id);
  assert.equal(episode.prompts.find(prompt => prompt.id === 'paid-1').content, legacy.segmentDrafts[legacy.plan.segments[0].id].prompt.content);
  assert.equal(project.promptHistory.length, 2);
});

test('version 4 unfinished 30-plus-short-tail plan upgrades to the authorized single 30-second target with fresh IDs and preserved paid history', async () => {
  const source = `1-1 景：屋内 日 内\n甲：${'甲'.repeat(90)}。\n乙：${'乙'.repeat(40)}。`;
  const tape = buildSceneSourceTape(source);
  const candidate = { segments: [{ end: { unitId: tape.units.at(-1).id }, timing: { speechSeconds: 32.5, actionSeconds: 0, overlapSeconds: 0, transitionSeconds: 0 }, startState: '甲在桌边', endState: '乙收句', boundary: 'scene-end', visualNotes: [] }] };
  const f = fixture(source, candidate), legacy = await seedPartial(f, source, [30, 10]);
  legacy.processingVersion = 4;
  f.records.set(legacy.id, structuredClone(legacy));
  const paid = structuredClone(f.state.directorProjects[0].episodes[0].prompts[0]);
  await f.controller.restore(); const done = await f.controller.resume(legacy.id);
  assert.equal(done.phase, 'completed', JSON.stringify(done.errors));
  assert.equal(done.processingVersion, 10);
  assert.equal(done.plan.segments.length, 1);
  assert.equal(done.plan.segments[0].recommendedDurationSeconds, 30);
  assert.equal(done.plan.segments[0].naturalEstimatedSeconds, 32.5);
  assert.equal(done.plan.segments[0].durationCompression.paceFactor, 1.0833);
  assert.notEqual(done.plan.id, legacy.plan.id);
  assert.equal(done.plan.segments.some(segment => legacy.plan.segments.some(old => old.id === segment.id)), false);
  assert.equal(done.promptIds.some(id => legacy.promptIds.includes(id)), false);
  assert.deepEqual(done.previousPlans, [legacy.plan]);
  assert.equal(done.previousDrafts[0].prompt.content, paid.content);
  assert.deepEqual(f.state.directorProjects[0].episodes[0].prompts.find(prompt => prompt.id === paid.id), paid);
  assert.equal(f.state.directorProjects[0].promptHistory.length, 2);
  assert.deepEqual(f.calls, ['plan', 'whole-scene', 'audit']);
});

test('version 4 interrupted 15-second plan cannot reuse a half-sentence boundary and keeps its prior paid card unchanged', async () => {
  const finalSpeech = '现在这个危险的情况，先活过这七天再说。';
  const source = `1-1 景：走廊 清晨 内\n甲：${'甲'.repeat(56)}。\n乙：${finalSpeech}`;
  const tape = buildSceneSourceTape(source), cut = tape.sourceText.indexOf('情况');
  const candidate = { segments: [
    { end: { unitId: 'u1' }, timing: { speechSeconds: 14, actionSeconds: 0, overlapSeconds: 0, transitionSeconds: 0 }, startState: '甲交代', endState: '甲收句', boundary: '切乙', visualNotes: [] },
    { end: { unitId: 'u2' }, timing: { speechSeconds: 4.25, actionSeconds: 0, overlapSeconds: 0, transitionSeconds: 0 }, startState: '乙等待', endState: '乙说完整句', boundary: 'scene-end', visualNotes: [] },
  ] };
  const f = fixture(source, candidate, { maxDurationSeconds: 15 });
  const snapshot = await createSceneSnapshot(f.request);
  // This intentionally represents JSON already approved by v2.4.13. It
  // cannot be seeded through today's store, which must reject this old cut.
  const plan = { id: 'plan-old-cut', version: 1, sceneLabel: '1-1', sourceText: tape.sourceText, sourceSnapshot: source, sceneHeader: tape.sceneHeader,
    sourceHash: snapshot.sourceHash, settingsHash: snapshot.settingsHash, skillHash: snapshot.skillHash, profileHash: snapshot.profileHash,
    maxDurationSeconds: 15, rulesVersion: snapshot.rulesVersion, createdAt: '2026-10-02T00:00:00Z', segments: [
      { id: 'old-1', index: 1, sourceStart: 0, sourceEnd: cut, estimatedSeconds: 15, recommendedDurationSeconds: 15,
        timing: { speechSeconds: 15, actionSeconds: 0, overlapSeconds: 0, transitionSeconds: 0 }, startState: '甲讲话', endState: '乙说半句', boundary: '旧词语边界', visualNotes: [] },
      { id: 'old-2', index: 2, sourceStart: cut, sourceEnd: tape.sourceText.length, estimatedSeconds: 3, recommendedDurationSeconds: 3,
        timing: { speechSeconds: 3, actionSeconds: 0, overlapSeconds: 0, transitionSeconds: 0 }, startState: '乙续句', endState: '乙收句', boundary: 'scene-end', visualNotes: [] },
    ] };
  const paid = { id: 'paid-old-cut', label: '1-1-1', content: '1-1-1\n旧版已经付费并保存的前半句提示词。', generationRunId: 'old-cut', segmentId: 'old-1', segmentationPlanId: plan.id, sceneAuditStatus: 'pending' };
  f.state.directorProjects[0].episodes[0].quickScenePlans = [structuredClone(plan)];
  f.state.directorProjects[0].episodes[0].prompts = [structuredClone(paid)];
  f.state.directorProjects[0].promptHistory = [structuredClone(paid)];
  const run = { id: 'old-cut', kind: 'scene', processingVersion: 4, snapshot, plan, phase: 'failed', commitKey: 'old-cut', promptIds: [paid.id, 'paid-unfinished'],
    segmentDrafts: { 'old-1': { prompt: { label: paid.label, content: paid.content }, validated: true } }, checks: { audited: false, ranges: {} }, errors: [], segmentQualityFailures: {}, auditRepairIndexes: [], revision: 1 };
  f.records.set(run.id, run);
  await f.controller.restore(); const done = await f.controller.resume(run.id);
  assert.equal(done.phase, 'completed', JSON.stringify(done.errors));
  assert.equal(done.processingVersion, 10);
  assert.equal(done.plan.segments.length, 2);
  assert.equal(done.plan.segments[0].sourceEnd, tape.units[0].end);
  assert.equal(tape.sourceText.slice(done.plan.segments[1].sourceStart, done.plan.segments[1].sourceEnd), `乙：${finalSpeech}`);
  assert.equal(done.plan.segments.some(segment => segment.id === 'old-1' || segment.id === 'old-2'), false);
  assert.deepEqual(done.previousPlans, [plan]);
  assert.equal(done.previousDrafts[0].prompt.content, paid.content);
  assert.deepEqual(f.state.directorProjects[0].episodes[0].prompts.find(prompt => prompt.id === paid.id), paid);
  assert.equal(f.state.directorProjects[0].promptHistory.length, 3);
  assert.deepEqual(f.calls, ['plan', 'whole-scene', 'audit']);
});
