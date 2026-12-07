import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSceneSourceTape } from './directorSegmentation.js';
import { parseDirectorDialogues } from './directorDialogue.js';
import { buildEditorialSceneFacts, createSceneDurationBudget, directorSceneCalibration, planEditorialScene, validateEditorialPlan, estimateSpokenPerformance } from './directorSceneBudget.js';

test('45-second calibrated and model plans use the exact whole-scene duration before counting clips', () => {
  for (const [tail, extra, total, count] of [[5.01, 0, 45.01, 1], [10, 0, 50, 1], [10.01, 0, 50.01, 2], [10.001,0,50.001,2], [15, 40, 95, 3]]) {
    const actions = [20, 20, tail, ...(extra ? [20, 20] : [])];
    const tape = buildSceneSourceTape(actions.map(seconds => `△ 她等待 ${seconds} 秒。`).join('\n'));
    const calibration = directorSceneCalibration(tape, { pace: 100, maxDurationSeconds: 45 });
    assert.equal(calibration.targetCount, count);
    for (const options of [{ timingScale: calibration.timingScale }, { assessment: { estimatedSceneSeconds: total } }]) {
      const plan = planEditorialScene({ tape, maxDurationSeconds: 45, ...options });
      assert.equal(plan.editorialBudget.totalEstimatedSeconds, total);
      assert.equal(plan.editorialBudget.targetCount, count);
      assert.equal(plan.segments.length, count);
      assert.equal(plan.segments.map(clip => tape.sourceText.slice(clip.sourceStart, clip.sourceEnd)).join(''), tape.sourceText);
      assert.ok(validateEditorialPlan(JSON.parse(JSON.stringify(plan)), tape, 45));
      if (count === 1) {
        const clip = plan.segments[0];
        assert.equal(clip.recommendedDurationSeconds, 45);
        assert.equal(clip.durationCompression.naturalEstimatedSeconds, total);
        assert.equal(clip.durationCompression.paceFactor, Math.round(total / 45 * 10000) / 10000);
      }
    }
  }
});

test('an overloaded first draft can require multiple clips even when its 45-second plan predicted one', () => {
  const tape = buildSceneSourceTape('△ 她等待 24 秒。\n△ 他停顿 24 秒。');
  const first = planEditorialScene({ tape, maxDurationSeconds: 45, timingScale: 1 });
  assert.equal(first.segments[0].durationCompression?.naturalEstimatedSeconds, 48);
  const replacement = planEditorialScene({ tape, maxDurationSeconds: 45, timingScale: 1, minimumSegments: 2 });
  assert.equal(replacement.segments.length, 2);
  assert.equal(replacement.segments.some(clip => clip.durationCompression), false);
});

test('a calibrated reference near 45 seconds controls the budget of larger scenes before cut selection',()=>{
  const line='甲：这件事情没你想的那么简单，我们现在必须马上赶过去处理清楚！';
  const tape=n=>buildSceneSourceTape(Array(n).fill(line).join('\n'));
  const anchor=tape(24),double=tape(48),maxDurationSeconds=30;
  const candidates=Array.from({length:101},(_,i)=>-200+i).map(pace=>directorSceneCalibration(anchor,{pace,maxDurationSeconds}));
  const chosen=candidates.find(budget=>Math.round(budget.totalEstimatedSeconds)===45);
  assert.ok(chosen);
  assert.equal(chosen.targetCount,2);
  const plan=planEditorialScene({tape:double,maxDurationSeconds,pace:chosen.pace,timingScale:chosen.timingScale,assessment:{estimatedSceneSeconds:180}});
  assert.equal(plan.editorialBudget.totalEstimatedSeconds,chosen.totalEstimatedSeconds*2);
  assert.equal(plan.segments.length,3);
  const reference=candidates.find(budget=>budget.totalEstimatedSeconds===30);
  assert.equal(reference.targetCount,1);
  const changedCap=directorSceneCalibration(anchor,{pace:reference.pace,maxDurationSeconds:15});
  assert.equal(changedCap.totalEstimatedSeconds,30);
  assert.equal(changedCap.timingScale,reference.timingScale);
  assert.equal(changedCap.targetCount,2);
  const twice=planEditorialScene({tape:double,maxDurationSeconds,pace:reference.pace,timingScale:reference.timingScale});
  assert.equal(twice.editorialBudget.totalEstimatedSeconds,60);
  assert.equal(twice.segments.length,2);
  assert.ok(validateEditorialPlan(twice,double,maxDurationSeconds));
});
import { manorScene, englishManorScene } from './directorSceneBudget.fixtures.js';

test('real bilingual manor example: 32-second limit produces two clips with every source character retained', () => {
  const tape = buildSceneSourceTape(manorScene), facts = buildEditorialSceneFacts(tape);
  const plan = planEditorialScene({ tape, maxDurationSeconds: 32, facts });
  assert.equal(facts.translationPairs.length, 6, JSON.stringify(facts.performances));
  assert.equal(plan.segments.length, 2, JSON.stringify(plan.editorialBudget));
  assert.equal(plan.segments.map(s => tape.sourceText.slice(s.sourceStart, s.sourceEnd)).join(''), tape.sourceText);
  assert.equal(validateEditorialPlan(plan, tape, 32), true);
  const cut = plan.segments[0].sourceEnd;
  assert.ok(cut > tape.sourceText.indexOf('properly looked after.'), JSON.stringify(plan));
  assert.ok(cut < tape.sourceText.indexOf('Sebastian Paik：'), JSON.stringify(plan));
});

test('English-only scene has essentially the same duration and count; surnames and V.O. preserved', () => {
  const tape = buildSceneSourceTape(englishManorScene), facts = buildEditorialSceneFacts(tape);
  assert.ok(parseDirectorDialogues(tape.sourceText).some(row => row.speaker === 'Family Doctor'));
  assert.ok(parseDirectorDialogues(tape.sourceText).some(row => row.speaker === 'Sebastian Paik' && row.mode === '场外声音'));
  const bilingual = buildEditorialSceneFacts(buildSceneSourceTape(manorScene));
  assert.ok(Math.abs(facts.referenceSeconds - bilingual.referenceSeconds) < 1);
  assert.equal(planEditorialScene({ tape, maxDurationSeconds: 32 }).segments.length, 2);
  assert.ok(estimateSpokenPerformance("Before he fell into a coma, the chairman asked her to stay.").seconds < 6);
});

test('fixed scene budget: 50 seconds uses 2 clips; 70 uses 3 regardless of proposed extra cuts', () => {
  const tape = buildSceneSourceTape(Array.from({length:10}, (_,i) => `${i%2?'乙':'甲'}：这是一段完整的对白，表达同一场戏接下来的事情。`).join('\n'));
  for (const [total, count] of [[50,2],[70,3]]) {
    const plan = planEditorialScene({ tape, maxDurationSeconds: 30, assessment: { estimatedSceneSeconds: total, cuts: tape.units.map(u=>({unitId:u.id})) } });
    assert.equal(plan.editorialBudget.totalEstimatedSeconds, total);
    assert.equal(plan.segments.length, count);
    assert.ok(plan.segments.every(s => s.recommendedDurationSeconds <= 30));
  }
});

test('32/33 second single performance may compact into 30; 35/38 seconds require two', () => {
  for (const [total, count] of [[32,1],[33,1],[35,2],[38,2]]) {
    assert.equal(createSceneDurationBudget({ facts:{referenceSeconds:total,speechSeconds:total,explicitActionSeconds:0},maxDurationSeconds:30,assessment:{estimatedSceneSeconds:total} }).targetCount, count);
  }
});

test('same actor consecutive speeches stay together when another natural cut is available', () => {
  const source = `甲：${'这一段话需要完整地说完。'.repeat(3)}\n甲：${'然后我还要接着把这件事情说明白。'.repeat(2)}\n△乙抬起头。\n乙：${'我理解了你的意思。'.repeat(6)}`;
  const tape = buildSceneSourceTape(source), plan=planEditorialScene({tape,maxDurationSeconds:32,assessment:{estimatedSceneSeconds:50}});
  assert.equal(plan.segments.length, 2);
  assert.ok(plan.segments[0].sourceEnd >= source.indexOf('△乙'));
});

test('unrelated bilingual speakers are not silently considered a translation pair', () => {
  const facts=buildEditorialSceneFacts(buildSceneSourceTape('甲：请进。\nBob: Thank you for inviting me.'));
  assert.equal(facts.translationPairs.length,0);
  assert.equal(facts.performances.length,2);
  const repeated=buildEditorialSceneFacts(buildSceneSourceTape('甲：请把钥匙还给我，我现在要离开这里。\nBob: No. You are staying here until the police arrive.\n甲：我已经说过这不是我做的，你凭什么把我关在这里？\nBob: Because I saw you take the money with my own eyes.'));
  assert.equal(repeated.translationPairs.length,0);assert.equal(repeated.performances.length,4);
});

test('bad estimates/oversegmentation/capacity refusal never reject valid source; tiny cap is advisory', () => {
  const tape=buildSceneSourceTape(englishManorScene);
  for (const assessment of [{capacityIssue:{message:'4字每秒拒绝'}},{estimatedSceneSeconds:999999},{estimatedSceneSeconds:-1},{segments:Array(6).fill({})}]) {
    const plan=planEditorialScene({tape,maxDurationSeconds:32,assessment});
    assert.equal(plan.segments.length,2);
    assert.equal(validateEditorialPlan(plan,tape,32),true);
  }
  const long=buildSceneSourceTape('Alice Cooper: This is one complete sentence with no natural cut.');
  const plan=planEditorialScene({tape:long,maxDurationSeconds:1});
  assert.equal(validateEditorialPlan(plan,long,1),true);
  assert.ok(plan.planningWarnings.length);
});
