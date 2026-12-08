import test from 'node:test';
import assert from 'node:assert/strict';
import {directorSceneGenerationMatches,restoreDirectorCalibration} from './directorCalibration.js';
import {directorBatchCalibration,directorSceneCalibration,planEditorialScene} from './directorSceneBudget.js';
import {createSceneSnapshot,directorSettingsHash,sha256Text} from './directorQuickStore.js';
import {buildSceneSourceTape} from './directorSegmentation.js';

function sceneFixture(first, second) {
  const source = ['1-1 客厅 日 内', '△ 她等待 ' + first + ' 秒。', '△ 他等待 ' + second + ' 秒。'].join('\n');
  const episode = {id:'episode', title:'第1集', content:source};
  return {source, episode, project:{id:'project',episodes:[episode]}};
}

const baseline={episodeId:'episode',sceneLabel:'1-1',maxDurationSeconds:30,pace:100,timingScale:1,totalEstimatedSeconds:35};

test('保存的精准标定在原场改变后仍保留精准秒数和系数',()=>{
  const {project}=sceneFixture(21,20);
  const priorRelease={...baseline,unroundedTimingScale:0.55,unroundedTotalEstimatedSeconds:35.001};
  assert.strictEqual(restoreDirectorCalibration(priorRelease,project),priorRelease);
  assert.deepEqual(directorBatchCalibration(priorRelease,30),{totalEstimatedSeconds:35.001,timingScale:0.55,targetCount:2,compact:false});
  const saved={...baseline,totalEstimatedSeconds:35.001,timingScale:0.55};
  assert.strictEqual(restoreDirectorCalibration(saved,project),saved);
  const exactInteger={...baseline,version:2};
  assert.strictEqual(restoreDirectorCalibration(exactInteger,sceneFixture(16,19.001).project),exactInteger);
});

test('依据原场及双重历史标定数据恢复旧整数总秒的小数',()=>{
  const {project}=sceneFixture(16,19.001);
  const restored=restoreDirectorCalibration(baseline,project);
  assert.equal(restored.unroundedTotalEstimatedSeconds,35.001);
  assert.equal(restored.unroundedTimingScale,1);
  assert.equal(directorBatchCalibration(restored,30).targetCount,2);

  const compact=sceneFixture(29.3,28.35);
  const legacy={...baseline,pace:-150,totalEstimatedSeconds:32,timingScale:32/57.65};
  const restoredCompact=restoreDirectorCalibration(legacy,compact.project);
  assert.equal(restoredCompact.unroundedTotalEstimatedSeconds,31.7075);
  assert.equal(restoredCompact.unroundedTimingScale,0.55);
});

test('原场缺失、发生已知更改或旧系数不符时，继续采用已存基准',()=>{
  const {project}=sceneFixture(16,19.001);
  const wrongScale={...baseline,timingScale:0.99};
  const editedWithSameLegacyTotal={...baseline,sourceHash:sha256Text(sceneFixture(16,19).source)};
  const changed=sceneFixture(16,20);
  assert.strictEqual(restoreDirectorCalibration(wrongScale,project),wrongScale);
  assert.strictEqual(restoreDirectorCalibration(editedWithSameLegacyTotal,project),editedWithSameLegacyTotal);
  assert.strictEqual(restoreDirectorCalibration(baseline,changed.project),baseline);
  assert.strictEqual(restoreDirectorCalibration(baseline,{episodes:[]}),baseline);
  const deleted={...baseline,sceneLabel:'1-9'};
  assert.strictEqual(restoreDirectorCalibration(deleted,project),deleted);
  assert.deepEqual(directorBatchCalibration(baseline,30),{totalEstimatedSeconds:35,timingScale:1,targetCount:1,compact:true});
});

test('旧超紧凑快照和已存计划使用原系数，改原文、节奏或档位准确标为已变化',async()=>{
  const context={...sceneFixture(29.3,28.35),maxDurationSeconds:30,pace:-150};
  const timingScale=32/57.65;
  const settingsHash=directorSettingsHash({...context,timingScale});
  const saved={sourceSnapshot:context.source,settingsHash,maxDurationSeconds:30,pace:-150};
  const oldRecords=[{...saved,timingScale},{...saved,editorialBudget:{version:1,timingScale,totalEstimatedSeconds:32}}];
  const exact=directorSceneCalibration(buildSceneSourceTape(context.source),context);
  assert.equal(exact.timingScale,0.55);
  const next=await createSceneSnapshot({...context,inputText:context.source,timingScale:exact.timingScale,
    accountId:'account',sceneLabel:'1-1',skill:{id:'skill'},profile:{id:'profile'}});
  assert.equal(next.timingScale,0.55);
  assert.notEqual(next.settingsHash,settingsHash);
  assert.equal(directorSceneGenerationMatches(next,context),true);
  for(const record of oldRecords){
    assert.equal(directorSceneGenerationMatches(record,context),true);
    assert.equal(directorSceneGenerationMatches(record,{...context,source:context.source+'\n她起身。'}),false);
    assert.equal(directorSceneGenerationMatches(record,{...context,pace:-149}),false);
    assert.equal(directorSceneGenerationMatches(record,{...context,maxDurationSeconds:15}),false);
    assert.equal(directorSceneGenerationMatches(record,{...context,project:{...context.project,style:'水墨'}}),false);
  }
  const inferredScalePlan={...oldRecords[1],settingsHash:directorSettingsHash(context)};
  assert.equal(directorSceneGenerationMatches(inferredScalePlan,context),true);
});

test('相同 32 秒原文的旧计划保持两条，主动新规划生成带压缩标记的一条',()=>{
  const context={...sceneFixture(20,12),maxDurationSeconds:30,pace:100,timingScale:1};
  const saved={sourceSnapshot:context.source,settingsHash:directorSettingsHash(context),maxDurationSeconds:30,pace:100,
    editorialBudget:{version:1,totalEstimatedSeconds:32,targetCount:2,timingScale:1},
    segments:[{id:'old-1',index:1},{id:'old-2',index:2}]};
  assert.equal(directorSceneGenerationMatches(saved,context),true);
  assert.deepEqual(saved.segments.map(({id,index})=>[id,index]),[['old-1',1],['old-2',2]]);
  const current=planEditorialScene({...context,tape:buildSceneSourceTape(context.source)});
  assert.equal(current.segments.length,1);
  assert.deepEqual(current.segments[0].durationCompression,{version:1,kind:'whole-scene-30-second-fast-pace',targetDurationSeconds:30,naturalEstimatedSeconds:32,paceFactor:1.0667});
});
