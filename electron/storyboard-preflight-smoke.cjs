const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {createLocalCollabService} = require('./local-collab-service.cjs');
const {createLocalProjectMedia} = require('./local-project-media.cjs');
const {createStoryboardBatchHost} = require('./storyboard-batch-host.cjs');
const {prepareGenerationSubmission} = require('./generation-submission-preflight.cjs');
const {renewImageReferences} = require('./generation-reference-recovery.cjs');
const {verifiedGenerationFiles} = require('./workspace-file.cjs');

module.exports = async function storyboardPreflightSmoke(root, png) {
  const {storyboardBatchItems, storyboardGenerationInput} = await import('../core/storyboardBatch.js');
  const directory = path.join(root, 'storyboard-preflight');
  await fs.mkdir(directory, {recursive:true});
  const account = {id:'smoke-producer', username:'smoke', isProducer:true};
  const cloud = new Proxy({}, {get:(_, method) => () => { throw Error('Unexpected cloud call: ' + String(method)); }});
  const projectService = createLocalCollabService({
    cloud, getSession:() => ({token:'smoke-session', account}), getDirectory:() => directory,
    mediaFor:scope => createLocalProjectMedia({root:scope.root}),
  });
  const model = {id:'fixture-model', kind:'video', ratios:['16:9'], resolutions:['720p'], durations:[5], minImages:1, maxImages:3};
  const channels = ['libtv', 'likeai', 'custom'];
  const state = {mediaProfiles:channels.map(provider => ({
    id:provider, provider, kind:'video', model:model.id, modelCatalog:[model], capabilities:model,
    endpoint:provider === 'likeai' ? 'https://www.ustori.com' : 'https://fixture.invalid', apiKey:'fixture',
  }))};
  const prompt = '测试角色（参考@image1）走进屋内。';
  const project = await projectService.createProject({name:'安装包分镜引用验证', episodes:[{
    id:'ep1', episodeNumber:1, title:'第1集', content:'1-1 房间 日 内',
    prompts:channels.map((id, i) => ({id, label:'1-1-' + (i+1), content:prompt})),
  }]});
  const projectId = project.id;
  const asset = await projectService.createAsset({projectId, name:'测试角色'});
  const filePath = path.join(directory, 'character.png');
  await fs.writeFile(filePath, png);
  const adopted = await projectService.attachAssetImage({projectId, assetId:asset.id, filePath});
  const slot = {id:asset.id, assetId:asset.id, assetImageSlot:true, projectId, kind:'image', name:asset.name};
  const getProject = p => projectService.getProject(p);
  const prepare = (value, signal) => prepareGenerationSubmission(value, {
    getProject, getAccountId:() => account.id, signal,
    renewImageReferences:async request => verifiedGenerationFiles(await renewImageReferences(request, projectService), directory),
    ensureLibTVAccount:async () => account.id,
  });
  const checkImage = async (input, provider) => {
    assert.equal(input.provider, provider);
    assert.equal(input.references.length, 1);
    const [image] = input.references;
    assert.equal(image.id, slot.id);
    assert.equal(image.imageId, adopted.id);
    assert.equal(image.kind, 'image');
    assert.deepEqual(await fs.readFile(image.filePath), png);
    assert.match(input.prompt, /@image1/);
  };

  const single = [], batch = [];
  for (const provider of channels) {
    const value = {profileId:provider, model:model.id, duration:5, prompt, references:[slot], referenceBindingMode:'storyboard'};
    await projectService.patchStoryboard({projectId, episodeId:'ep1', shotId:provider, editPolicy:'direct',
      updates:{content:prompt, generationConfig:value}});
    const generated = await storyboardGenerationInput({state, value, getLibTVModel:async () => model, preserveReferenceTags:true});
    const request = {...generated, projectId, shotId:provider, storyboardEdit:true, storyboardVisibleImageIds:[slot.id]};
    await checkImage(await prepare(request), provider);
    await assert.rejects(prepare({...request, storyboardVisibleImageIds:[]}),
      error => error.beforeSubmission === true && error.message.includes('分镜参考图片已变化'));
    single.push(provider);
  }
  const host = createStoryboardBatchHost({
    directory:path.join(directory, 'queue'), owner:() => account.id, license:async () => {},
    getProject, listMedia:p => projectService.listMedia(p), listJobs:() => [], getState:() => state,
    schema:async () => model, pinLibTV:async () => ({libtvSlotId:'smoke-slot', libtvIdentity:'smoke-identity'}),
    patchShot:p => projectService.patchStoryboard(p),
    submit:async (value, signal) => {
      const input = await prepare(value, signal);
      assert.ok(input.storyboardBatchRunId);
      await checkImage(input, input.shotId);
      batch.push(input.provider);
      // End at the job dispatcher boundary, before any provider is contacted.
      return {id:'smoke-' + value.shotId, status:'submitted'};
    },
  });
  const scope = {projectId, accountId:account.id, scope:'project'};
  const items = storyboardBatchItems({...scope, project:await getProject({projectId})});
  await host.start({...scope, items});
  await host.idle();
  assert.deepEqual(batch.sort(), [...channels].sort(), JSON.stringify(host.list(scope)));
  return {single:single.sort(), batch, staleVisibleImagesRejected:single.length, paidRequests:0};
};
