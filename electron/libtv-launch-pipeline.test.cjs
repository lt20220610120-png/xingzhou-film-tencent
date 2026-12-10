const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const {createLibTVService} = require('./libtv-service.cjs');
const {createGenerationJobs} = require('./generation-jobs.cjs');
const {createStoryboardBatchHost} = require('./storyboard-batch-host.cjs');

async function until(check, description, timeout = 30000) {
  const end = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await delay(15);
  } while (Date.now() < end);
  assert.fail(description);
}

const modelKey = kind => 'fixture-' + kind;
const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: value => Buffer.from(value),
  decryptString: bytes => bytes.toString(),
};

async function fixture(t, {ambiguousFirstRead = false, commandSpacing = 0} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xz-libtv-pipeline-'));
  const bindings = [
    {owner:'desktop-a', slot:'primary', user:'alpha', space:1},
    {owner:'desktop-a', slot:randomUUID(), user:'beta', space:2},
    {owner:'desktop-b', slot:'primary', user:'gamma', space:1},
  ];
  for (const binding of bindings) {
    const ownerKey = createHash('sha256').update(binding.owner).digest('hex').slice(0,32);
    const ownerDir = path.join(root, 'accounts', ownerKey);
    binding.dir = binding.slot === 'primary' ? ownerDir : path.join(ownerDir, 'slots', binding.slot);
    fs.mkdirSync(binding.dir, {recursive:true});
    fs.writeFileSync(path.join(binding.dir, 'credentials.enc'), JSON.stringify({user:binding.user, space:binding.space}));
  }
  const runs = new Map(), uploadedByScope=new Set();
  const releaseRuns = Promise.withResolvers();
  const releaseDownloads = Promise.withResolvers();
  const accept = Promise.withResolvers();
  const teardown = [];
  const metrics = {uploads:0, activeTransfers:0, peakTransfers:0, pendingLaunches:0, peakPending:0, activeRuns:0};
  // Node and canvas IDs intentionally repeat across independent provider accounts.
  const key = (user, node) => user + '/' + node;
  const identify = (row) => bindings.find(binding =>
    binding.pin?.libtvOwnerKey === row.libtvOwnerKey && binding.slot === row.libtvSlotId);
  function progress(row) {
    const binding = identify(row);
    const remote = binding && runs.get(key(binding.user, row.libtvNodeId));
    if (remote?.paid && !remote.confirmed && row.libtvConfirmedStarted) {
      remote.confirmed = true;
      remote.confirmedOnRead = remote.reads;
      metrics.pendingLaunches--;
    }
  }
  async function transfer(work) {
    metrics.peakTransfers = Math.max(metrics.peakTransfers, ++metrics.activeTransfers);
    try { return await work(); } finally { metrics.activeTransfers--; }
  }
  const service = createLibTVService({
    root, safeStorage, commandSpacing, reuseAcrossShots:true, ensureBinary: async () => 'isolated-cli-fixture',
    retryDelays:[], validateDownloadMedia: async file => path.extname(file),
    runCLI: async (args, {configDir}) => {
      const {user, space} = JSON.parse(fs.readFileSync(path.join(configDir,'credentials.json'), 'utf8'));
      const binding = bindings.find(item => item.user === user);
      assert.equal(binding.dir, configDir);
      assert.equal(binding.space, space);
      if (args[0] === 'account') return {user:{uuid:user}, activeAccount:{accountId:space,accountName:'space-'+space}, teamId:space === 1 ? 0 : 2};
      if (args[0] === 'model' && args[1] === 'search') return {matches:[{modelKey:modelKey(args[3]),modelName:args[3]+' model'}]};
      if (args[0] === 'model') {
        const kind = args[1] === modelKey('video') ? 'video' : 'image';
        return {modelKey:args[1], modelName:kind+' model', modality:kind, schema:{properties:{
          modeType:{items:kind === 'video' ? {text2video:[0,0],singleImage2video:[1,1]} : {text2image:[0,0],image2image:[1,1]}},
          duration:{enum:[5]}, ratio:{enum:['16:9']}, resolution:{enum:['720p']},
        }}};
      }
      if (args[0] === 'project') return {projectUuid:'canvas'};
      assert.equal(args[args.indexOf('-p')+1], 'canvas');
      if (args[0] === 'upload') return transfer(async () => {
        const index = ++metrics.uploads; uploadedByScope.add(key(user,'ref-'+index));
        await delay(4);
        return {nodeKey:'ref-'+index};
      });
      if (args[0] === 'node' && args[1] === 'create') {
        binding.nodeCount = (binding.nodeCount || 0) + 1;
        const id = 'node-'+binding.nodeCount;
        runs.set(key(user,id), {id, user, kind:args[args.indexOf('-t')+1], paid:0, reads:0, downloads:0});
        return {nodeKey:id};
      }
      const id = args[0] === 'download' ? args[args.indexOf('-n')+1] : args[1];
      if(args[0]==='node'&&uploadedByScope.has(key(user,id)))return {nodeKey:id,nodeType:'image'};
      const remote = runs.get(key(user,id));
      assert.ok(remote, 'command used a node from a different account');
      if (args.includes('--run')) {
        remote.paid++;
        remote.launchedAt = Date.now();
        metrics.peakPending = Math.max(metrics.peakPending, ++metrics.pendingLaunches);
        metrics.activeRuns++;
        try {
          await releaseRuns.promise;
          return {nodeKey:id, data:{taskInfo:{status:1,taskId:'task-'+id}}};
        } finally { metrics.activeRuns--; }
      }
      if (args[0] === 'download') return transfer(async () => {
        remote.downloads++;
        await releaseDownloads.promise;
        const extension = remote.kind === 'video' ? '.mp4' : '.png';
        fs.writeFileSync(path.join(args.at(-1), 'sample'+extension), key(user,id));
        return {};
      });
      assert.equal(args[0], 'node');
      if (!remote.paid) return {nodeKey:id,nodeType:remote.kind,data:{params:{}}};
      remote.reads++;
      if (ambiguousFirstRead) {
        remote.ambiguous = true;
        ambiguousFirstRead = false;
      }
      remote.firstReadAt ??= Date.now();
      await accept.promise;
      if (remote.ambiguous && remote.reads === 1) {
        return {nodeKey:id, nodeType:remote.kind, data:{taskInfo:{loading:true,status:0}}};
      }
      return {nodeKey:id, nodeType:remote.kind, data:{taskInfo:{
        taskId:'task-'+id, status:remote.complete ? 2 : remote.kind === 'video' ? 0 : 1, loading:!remote.complete,
      }}};
    },
  });
  t.after(async () => {
    accept.resolve(); releaseDownloads.resolve(); releaseRuns.resolve();
    for (const settle of teardown) await settle();
    await service.close();
    await until(() => !service.hasRunning(), 'service commands did not stop');
    fs.rmSync(root,{recursive:true,force:true});
  });
  for (const binding of bindings) binding.pin = await service.pin(binding.owner, {libtvSlotId:binding.slot});
  return {root,bindings,service,runs,metrics,key,identify,progress,accept,releaseRuns,releaseDownloads,teardown};
}

test('twelve held video and three image CLI jobs use bounded launch and transfer lanes across owners and slots', async t => {
  const f = await fixture(t, {ambiguousFirstRead:true});
  const jobs = createGenerationJobs(f.root, {libtvService:f.service, onLibTVUpdate:f.progress});
  const image = path.join(f.root,'reference.png');
  fs.writeFileSync(image,'fixture');
  const submits = Array.from({length:15}, (_, index) => {
    const binding = f.bindings[index % f.bindings.length];
    const kind = index % 5 === 0 ? 'image' : 'video';
    return jobs.submit({...binding.pin, accountId:binding.owner, referenceAccountId:binding.owner,
      provider:'libtv', endpoint:'https://www.liblib.tv', kind, model:modelKey(kind),
      prompt:'frame '+index, references:[{kind:'image',filePath:image}], autoDownload:true});
  });
  const receipts = Promise.all(submits);
  f.teardown.push(() => Promise.allSettled(submits));
  receipts.catch(() => {});
  await until(() => {
    const rows = jobs.list();
    return rows.length === 15 && rows.filter(row => row.remoteStatus === 'verifying-start').length === 2
      && rows.every(row => ['waiting-send','verifying-start'].includes(row.remoteStatus));
  }, 'original nodes must distinguish waiting locally from verifying an attempted launch');
  const waiting = jobs.list().filter(row => row.remoteStatus === 'waiting-send');
  const verifying = jobs.list().filter(row => row.remoteStatus === 'verifying-start');
  assert.equal(waiting.length,13);
  assert.ok(waiting.every(row => row.status === 'submitting' && row.submissionAttempted === false));
  assert.equal(verifying.length,2);
  assert.ok(verifying.every(row => row.status === 'submitting' && row.submissionAttempted));
  await until(() => [...f.runs.values()].filter(remote => remote.reads).length === 2,
    'both dispatched jobs must probe their original nodes without a manual refresh');
  assert.equal(f.metrics.activeRuns,2);
  f.accept.resolve();

  await until(() => jobs.list().every(row => row.libtvConfirmedStarted), 'all fifteen jobs must confirm before any --run exits');
  assert.equal((await receipts).length,15);
  assert.equal(f.metrics.activeRuns,15);
  assert.equal(f.metrics.peakPending,2);
  assert.equal(f.metrics.uploads,f.bindings.length);
  assert.equal(f.runs.size,15);
  const ambiguous = [...f.runs.values()].find(remote => remote.ambiguous);
  assert.ok(ambiguous.confirmedOnRead >= 2, 'loading without a task ID cannot acknowledge a paid launch');
  for (const row of jobs.list()) {
    const binding = f.identify(row);
    assert.equal(row.referenceAccountId,binding.owner);
    const remote = f.runs.get(f.key(binding.user,row.libtvNodeId));
    assert.equal(row.remoteStatus, row.kind === 'video' ? 'queued' : 'running');
    assert.equal(remote.paid,1);
    assert.ok(remote.firstReadAt - remote.launchedAt <= 2000, 'first original-node probe exceeded two seconds');
    remote.complete = true;
  }
  const rows = jobs.list();
  const refreshed = Promise.all(rows.map(row => jobs.refresh({id:row.id, accountId:row.referenceAccountId, manual:true})));
  refreshed.catch(() => {});
  await until(() => f.metrics.activeTransfers === 2, 'completed results must reach the transfer lane');
  const read = await f.service.query(rows[0].referenceAccountId, rows[0]);
  assert.equal(read.data.taskInfo.status,2);
  assert.equal(f.metrics.activeRuns,15);
  f.releaseDownloads.resolve();
  for (const row of await refreshed) {
    assert.equal(row.status,'success',row.warning);
    const user = f.identify(row).user;
    assert.equal(fs.readFileSync(row.filePath,'utf8'), f.key(user,row.libtvNodeId));
  }
  assert.equal(f.metrics.peakTransfers,2);
  assert.ok([...f.runs.values()].every(remote => remote.paid === 1 && remote.downloads === 1));
  const longestFirstRead = Math.max(...[...f.runs.values()].map(remote => remote.firstReadAt - remote.launchedAt));
  t.diagnostic('Held CLI processes: '+f.metrics.activeRuns+', peak unconfirmed: '+f.metrics.peakPending+
    ', peak transfers: '+f.metrics.peakTransfers+', longest first confirmation read: '+longestFirstRead+' ms');
  f.releaseRuns.resolve();
  await until(() => !f.service.hasRunning(), 'command leases did not drain');
  for (const binding of f.bindings) assert.ok(!fs.existsSync(path.join(binding.dir,'credentials.json')));
});

test('storyboard batch host dispatches twelve pinned shots while every paid CLI process stays open', async t => {
  const f = await fixture(t, {commandSpacing:140});
  const binding = f.bindings[1];
  const shots = Array.from({length:12}, (_, index) => ({
    id:'shot-'+index, label:'1-1-'+(index+1), content:'镜头 '+(index+1), generationConfig:{references:[]},
  }));
  const project = {id:'story', myRole:'producer', episodes:[{id:'ep', episodeNumber:1, storyboardPrompts:shots}]};
  const state = {activeVideoApiId:'v',mediaProfiles:[{id:'v',kind:'video',provider:'libtv',
    endpoint:'https://www.liblib.tv',model:modelKey('video'),libtvOwnerKey:binding.pin.libtvOwnerKey,
    modelCatalog:[{id:modelKey('video'),kind:'video'}]}]};
  let host;
  const jobs = createGenerationJobs(f.root, {
    libtvService:f.service, onLibTVUpdate:f.progress, beforeDispatch:input => host.assertDispatch(input),
  });
  host = createStoryboardBatchHost({
    directory:f.root, owner:() => binding.owner, license:async () => {}, getProject:async () => structuredClone(project),
    listMedia:async () => [], listJobs:() => jobs.list({includeArchived:true,includePreparing:true}),
    getState:() => state, pinLibTV:(owner,scope) => f.service.pin(owner,scope),
    schema:(owner,model,scope,signal) => f.service.schema(owner,model,'video',signal,scope),
    patchShot:async ({shotId,updates}) => {
      Object.assign(shots.find(shot => shot.id === shotId),updates);
      return project;
    },
    submit:(input,signal) => jobs.submit({...input,signal,accountId:binding.owner,referenceAccountId:binding.owner}),
  });
  const list = () => host.list({accountId:binding.owner,projectId:project.id});
  f.teardown.push(async () => { host.stopAll(); await host.idle(); });
  const payload = {scope:'scene', accountId:binding.owner, projectId:project.id, sceneId:'1-1', episodeId:'ep',
    libtvScope:binding.pin, items:shots.map(shot => ({shotId:shot.id,baseContent:shot.content,
      baseGenerationConfig:structuredClone(shot.generationConfig),publicationId:'',value:{
        prompt:shot.content, profileId:'v', model:modelKey('video'), references:[], duration:5, durationMode:'uniform',
      }}))};
  const run = await host.start(payload);
  await until(() => jobs.list().filter(row => row.remoteStatus === 'verifying-start').length === 2
    && jobs.list().some(row => row.remoteStatus === 'waiting-send'), 'batch cannot distinguish a waiting third row from its first two attempts');
  const inProgress = list()[0];
  assert.equal(inProgress.counts['verifying-start'],2);
  assert.ok(inProgress.counts['waiting-send'] > 0);
  assert.equal(inProgress.sent,2);
  f.accept.resolve();

  await until(() => list()[0].counts.queued === shots.length, 'the last batch row never reached the official queue');
  await host.idle();
  assert.equal(f.metrics.activeRuns,shots.length);
  assert.equal(f.metrics.peakPending,2);
  assert.equal(list()[0].sent,shots.length);
  assert.equal(list()[0].running,false);
  const rows = jobs.list();
  assert.equal(new Set(rows.map(row => row.storyboardBatchItemId)).size,shots.length);
  assert.equal(new Set(rows.map(row => row.shotId)).size,shots.length);
  assert.ok(rows.every(row => row.storyboardBatchRunId === run.id && row.libtvSlotId === binding.slot));
  const repeated = await host.start(payload);
  await host.idle();
  assert.equal(repeated.counts.skipped,shots.length);
  assert.equal(f.runs.size,shots.length);
  assert.ok([...f.runs.values()].every(remote => remote.user === binding.user && remote.paid === 1));
  const firstReadDelay=Math.max(...[...f.runs.values()].map(remote=>remote.firstReadAt-remote.launchedAt));
  t.diagnostic('All '+shots.length+' batch rows reached the official queue before a CLI process exited; longest first read '+firstReadDelay+' ms');
  assert.ok(firstReadDelay<=2000,'spaced production commands delayed the first batch probe beyond two seconds');
  f.releaseRuns.resolve();
  await until(() => !f.service.hasRunning(), 'batch command leases did not drain');
});
