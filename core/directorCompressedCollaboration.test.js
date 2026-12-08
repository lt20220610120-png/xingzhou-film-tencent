import test from 'node:test';
import assert from 'node:assert/strict';
import {directorLiveRepository} from '../cloud-backend/src/director-live.cjs';
import {Y, seedDocument} from '../cloud-backend/shared/directorSharedDocument.mjs';
import {currentDirectorScenePrompts} from './directorCreative.js';
import {directorLiveWork} from './directorLiveProjection.js';
import {createDirectorRealtime} from './directorRealtime.js';
import {planEditorialScene} from './directorSceneBudget.js';
import {buildSceneSourceTape} from './directorSegmentation.js';

function isolatedStorage(document) {
  const seeded = seedDocument(document);
  const row = {
    ...document, id: 'shared-project', owner_id: 'owner', owner_name: '制片',
    genre: '[DIRECTOR_PROJECT]', deleted_at: null,
  };
  const stored = {state: Buffer.from(Y.encodeStateAsUpdate(seeded)), revision: 1, checkpoint_at: new Date()};
  const updates = new Set();
  seeded.destroy();
  return {
    row, stored, updates,
    pool: {
      connect: async () => ({
        release() {},
        async query(sql, args = []) {
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return {rows: []};
          assert.equal(args[0], row.id);
          if (sql.startsWith('select id,owner_id')) return {rows: [row]};
          if (sql.startsWith('select 1 as ok from collab_members')) {
            return {rows: args[1] === 'collaborator' ? [{ok: 1}] : []};
          }
          if (sql.startsWith('select revision,checkpoint_at') || sql.startsWith('select state,revision')) return {rows: [stored]};
          if (sql.startsWith('select update_id')) return {rows: updates.has(args[1]) ? [{update_id: args[1]}] : []};
          if (sql.startsWith('insert into director_live_updates')) {
            updates.add(args[1]);
            return {rows: []};
          }
          if (sql.startsWith('update director_live_documents set state=')) {
            stored.state = Buffer.from(args[1]);
            return {rows: [{revision: ++stored.revision}]};
          }
          if (sql.startsWith('update collab_projects set name=')) {
            Object.assign(row, {name: args[1], script: args[2], episodes: JSON.parse(args[3]), style: args[4]});
            return {rows: []};
          }
          assert.fail('Unexpected isolated collaboration query: ' + sql);
        },
      }),
    },
  };
}

test('a collaborator reopening selects the saved 15-second compressed batch and keeps its real timing', async () => {
  const sceneLabel = '1-1';
  const source = '1-1 客厅 日 内\n△ 她等待 8 秒。\n△ 他等待 9.5 秒。';
  const oldBatch = {runId: 'old-run', kind: 'auto-scene', createdAt: '2026-12-08T00:00:00.000Z'};
  const oldPrompt = {id: 'old-prompt', label: '1-1-1', content: '已有提示词', generationRunId: oldBatch.runId, segmentationPlanId: 'old-plan'};
  const episode = {id: 'episode', content: source, prompts: [oldPrompt], quickScenePlans: [{id: 'old-plan', sceneLabel}],
    activeSceneGenerationRuns: {[sceneLabel]: oldBatch}, activeQuickScenePlanIds: {[sceneLabel]: 'old-plan'}};
  const document = {name: '隔离协作', script: source, episodes: [episode], style: '', aspectRatio: ''};
  const storage = isolatedStorage(document);
  const backend = directorLiveRepository(storage.pool);

  function connect(user, repository, project) {
    let local = structuredClone(project);
    let receipt;
    const client = createDirectorRealtime({
      readProject: () => local,
      applyProject: (remote, result) => {
        receipt = result;
        local = {...local, ...directorLiveWork(local, remote.episodes, result.replaceHistory), name: remote.name, masterScript: remote.script};
      },
      call: payload => repository.syncDirectorLive(storage.row.id, payload, user, user),
    });
    return {client, project: () => local, receipt: () => receipt, setProject(next) { local = next; }};
  }

  const owner = connect('owner', backend, document);
  const before = connect('collaborator', backend, document);
  try {
    await owner.client.start();
    await before.client.start();
    assert.deepEqual(currentDirectorScenePrompts(before.project().episodes[0], sceneLabel), [oldPrompt]);
  } finally {
    await before.client.stop();
  }

  const plan = {...planEditorialScene({tape: buildSceneSourceTape(source), maxDurationSeconds: 15, timingScale: 1}), id: 'compact-plan', sceneLabel};
  const segment = plan.segments[0];
  assert.equal(plan.segments.length, 1);
  assert.equal(segment.durationCompression.naturalEstimatedSeconds, 17.5);
  assert.equal(segment.durationCompression.targetDurationSeconds, 15);
  assert.equal(segment.durationCompression.paceFactor, 1.1667);
  const batch = {runId: 'compact-run', kind: 'auto-scene', createdAt: '2026-12-08T00:01:00.000Z'};
  const prompt = {...oldPrompt, id: 'compact-prompt', content: '紧凑版提示词', generationRunId: batch.runId, segmentationPlanId: plan.id,
    naturalEstimatedSeconds: segment.naturalEstimatedSeconds, durationCompression: segment.durationCompression};
  const updatedEpisode = {...owner.project().episodes[0], prompts: [prompt, oldPrompt],
    quickScenePlans: [plan, ...episode.quickScenePlans],
    activeSceneGenerationRuns: {[sceneLabel]: batch}, activeQuickScenePlanIds: {[sceneLabel]: plan.id}};
  try {
    owner.setProject({...owner.project(), episodes: [updatedEpisode]});
    await owner.client.sync();
    assert.equal(storage.updates.size, 1);
    assert.deepEqual(storage.row.episodes[0].quickScenePlans[0].segments[0].durationCompression, segment.durationCompression);
  } finally {
    await owner.client.stop();
  }

  const reopened = connect('collaborator', directorLiveRepository(storage.pool), before.project());
  try {
    await reopened.client.start();
    const received = reopened.project().episodes[0];
    assert.equal(reopened.receipt().myRole, 'collaborator');
    assert.deepEqual(received.activeSceneGenerationRuns[sceneLabel], batch);
    assert.equal(received.activeQuickScenePlanIds[sceneLabel], plan.id);
    assert.deepEqual(received.quickScenePlans.find(row => row.id === plan.id).segments[0].durationCompression, segment.durationCompression);
    assert.deepEqual(currentDirectorScenePrompts(received, sceneLabel), [prompt]);
    assert.equal(storage.updates.size, 1);
  } finally {
    await reopened.client.stop();
  }
});
