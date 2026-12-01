const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { createLocalCollabService } = require('./local-collab-service.cjs');

function fixture(t, overrides = {}, mediaOverrides = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xz-local-project-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let account = { id: 'owner', username: 'owner', isProducer: true };
  const calls = [];
  const cloud = new Proxy(overrides, {
    get(target, name) {
      return async (...args) => {
        calls.push(name);
        if (target[name]) return target[name](...args);
        throw Error('cloud unavailable');
      };
    },
  });
  const setup = () => createLocalCollabService({
    cloud,
    getSession: () => ({ account, token: 'device-session' }),
    getDirectory: () => directory,
    mediaFor: () => ({
      materialize: structuredClone,
      capture: async bundle => bundle,
      prepareShare: async bundle => bundle,
      storeFile: async file => ({ ...file, localPath: 'media/reference.wav', url: `xzmedia://fixture/${file.id}` }),
      resolveReferences: refs => refs,
      ...mediaOverrides,
    }),
  });
  const storedFile = projectId => path.join(directory, '本地项目', createHash('sha256').update(account.id).digest('hex'), `${projectId}.json`);
  return { setup, calls, storedFile, switchAccount: id => { account = { ...account, id }; } };
}

const source = { name: '单人制作', episodes: [{ id: 'e1', title: '第一集', prompts: [{ id: 's1', label: '1-1-1', content: '原稿' }] }] };

test('prompt binding context avoids full-project reads and local import work', async t => {
  const remoteId=randomUUID(), requests=[];
  const f=fixture(t,{getProject:p=>{requests.push(p);return {id:remoteId,myRole:'producer',bindingUnchanged:true};}});
  const service=f.setup(), {id}=await service.createProject(source);
  const local=await service.getProject({projectId:id,bindingContext:true});
  assert.equal(local.myRole,'producer');
  assert.equal(local.bindingSources[1].length,64);
  assert.equal(local.episodes,undefined);
  const payload={projectId:remoteId,bindingContext:true,knownBindingRevision:4};
  assert.equal((await service.getProject(payload)).bindingUnchanged,true);
  assert.deepEqual(requests,[payload]);
  assert.deepEqual(f.calls,['getProject']);
});

test('local asset rename rejects an existing name immediately and preserves the asset', async t => {
  const f=fixture(t), service=f.setup(), {id:projectId}=await service.createProject(source);
  const first=await service.createAsset({projectId,name:'甲'});
  await service.createAsset({projectId,name:'乙'});
  await assert.rejects(service.updateAsset({projectId,assetId:first.id,updates:{name:' 乙 ',description:'未保存'}}),{status:409});
  assert.equal((await service.listAssets({projectId})).find(row=>row.id===first.id).name,'甲');
});

test('a failed local rehome after removing the last collaborator can be retried by refresh',async t=>{
  let stateAvailable=false,shared;
  const f=fixture(t,{
    prepareLocalShare:()=>({revision:'r1'}),
    commitLocalShare:p=>{shared={...p.project,owner_id:'owner',myRole:'producer'};return {project:shared,member:{id:'other'}};},
    removeMember:()=>({ok:true}),
    getProject:()=>shared,
    localProjectState:()=>{if(!stateAvailable)throw Error('offline');return {revision:'r2',updatedAt:shared.updated_at,project:shared};},
    listAssets:()=>[],listMedia:()=>[],listTasks:()=>[],listMessages:()=>[],
  });
  const service=f.setup(),{id:projectId}=await service.createProject(source);
  await service.addMember({projectId,username:'other',role:'artist'});
  await service.removeMember({projectId,memberId:'other'});
  assert.match((await service.getProject({projectId})).localPreparationError,/刷新/);
  stateAvailable=true;
  assert.equal((await service.getProject({projectId,retryLocal:true})).localPreparing,true);
  await service.waitForLocalPreparation(projectId);
  assert.equal((await service.getProject({projectId})).storageMode,'local');
});

test('first share reuses the completed upload after restart and deletes only unreferenced managed bytes', async t => {
  const {createLocalProjectMedia}=require('./local-project-media.cjs');
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'xz-share-progress-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const image=path.join(directory,'fixture.png');
  fs.writeFileSync(image,'image fixture');
  let signed=0,failSecond=true,commits=0;
  const setup=()=>createLocalCollabService({
    getDirectory:()=>directory,getSession:()=>({token:'fixture',account:{id:'owner',username:'owner',isProducer:true}}),
    mediaFor:scope=>createLocalProjectMedia({root:scope.root,upload:async(id,file)=>{
      signed++;
      if(signed===2&&failSecond)throw Error('transfer interrupted');
      return {objectKey:`projects/${id}/image/upload-${signed}.png`};
    }}),
    cloud:{prepareLocalShare:async()=>({revision:'revision',pending:true}),commitLocalShare:async p=>{commits++;return {project:p.project,member:{id:'member'}};}},
  });
  const service=setup(),{id:projectId}=await service.createProject(source);
  const {id:assetId}=await service.createAsset({projectId,name:'资产'});
  const deleted=await service.attachAssetImage({projectId,assetId,filePath:image});
  const retained=await service.attachAssetImage({projectId,assetId,filePath:image});
  await service.updateProject({projectId,updates:{episodes:[{id:'e1',title:'第1集',storyboardPrompts:[{id:'s1',generationConfig:{references:[{kind:'image',mediaId:retained.id,filePath:retained.filePath}]}}]}]}});
  await service.deleteMedia({projectId,mediaId:deleted.id});
  assert.equal(fs.existsSync(deleted.filePath),false);
  await service.deleteMedia({projectId,mediaId:retained.id});
  assert.equal(fs.existsSync(retained.filePath),true);
  assert.equal((await service.listAssets({projectId}))[0].adoptedImageId,null);
  await service.attachAssetImage({projectId,assetId,filePath:image});
  await service.attachAssetImage({projectId,assetId,filePath:image});
  const invitation={projectId,username:'other',role:'artist'};
  await assert.rejects(service.addMember(invitation),/interrupted/);
  assert.equal(commits,0);
  failSecond=false;
  await setup().addMember(invitation);
  assert.equal(signed,3);
  assert.equal(commits,1);
});

test('local asset deletion keeps the exact card, chooses the newest survivor and persists through restart', async t => {
  const f = fixture(t), service = f.setup(), { id: projectId } = await service.createProject(source);
  const first = await service.createAsset({ projectId, name: '旧妆造' });
  const second = await service.createAsset({ projectId, name: '其他妆造' });
  const old = await service.attachAssetImage({ projectId, assetId: first.id, filePath: 'old.png' });
  const adopted = await service.attachGeneratedAssetImage({ projectId, assetId: first.id, filePath: 'adopted.png' });
  const latest = await service.attachGeneratedAssetImage({ projectId, assetId: first.id, filePath: 'latest.png' });
  const other = await service.attachAssetImage({ projectId, assetId: second.id, filePath: 'other.png' });
  await service.updateAsset({ projectId, assetId: first.id, updates: { adoptedImageId: adopted.id } });
  const del = imageId => service.deleteAssetImage({ projectId, assetId: first.id, imageId });
  const snapshot = async () => (await f.setup().listAssets({ projectId })).map(asset => [asset.images.map(image => image.id), asset.adoptedImageId, asset.image_url]);
  await assert.rejects(del(other.id), { status: 404 });
  await assert.rejects(del('missing'), { status: 404 });
  await assert.rejects(service.deleteAssetImage({ projectId, assetId: first.id, imageId: old.id, accountId: 'another' }), { status: 403 });
  await service.setProjectLocked({ projectId, locked: true });
  await assert.rejects(del(old.id), { status: 423 });
  await service.setProjectLocked({ projectId, locked: false });
  assert.deepEqual(await del(old.id), { ok: true });
  assert.deepEqual(await snapshot(), [[[adopted.id, latest.id], adopted.id, adopted.url], [[other.id], other.id, other.url]]);
  assert.deepEqual(await del(adopted.id), { ok: true });
  assert.deepEqual(await snapshot(), [[[latest.id], latest.id, latest.url], [[other.id], other.id, other.url]]);
  assert.deepEqual(await del(latest.id), { ok: true });
  assert.deepEqual(await snapshot(), [[[], null, ''], [[other.id], other.id, other.url]]);
  assert.deepEqual((await f.setup().listMedia({ projectId })).map(image => image.id), [other.id]);
  assert.deepEqual(f.calls, []);
});

test('local deletion replaces an older URL-only adoption and only tombstones its imported image', async t => {
  let shared;
  const f = fixture(t, { prepareLocalShare: () => ({ revision: 'r1' }), commitLocalShare: value => {
    shared = value;
    return { project: value.project, member: { id: 'member' } };
  } });
  const service = f.setup(), { id: projectId } = await service.createProject(source);
  const { id: assetId } = await service.createAsset({ projectId, name: '旧版妆造' });
  const old = await service.attachAssetImage({ projectId, assetId, filePath: 'cloud.png' });
  const newer = await service.attachAssetImage({ projectId, assetId, filePath: 'local.png' });
  const recordFile = f.storedFile(projectId), record = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
  const cloudUrl = 'https://fixture.invalid/image.png?signature=old';
  for (const row of [record.assets[0].images[0], record.media[0]]) {
    row.url = cloudUrl;
    row.objectKey = `projects/${projectId}/image/imported.png`;
  }
  delete record.assets[0].adoptedImageId;
  record.assets[0].image_url = 'https://fixture.invalid/image.png?signature=new';
  fs.writeFileSync(recordFile, JSON.stringify(record));
  await service.deleteAssetImage({ projectId, assetId, imageId: old.id });
  const [asset] = await f.setup().listAssets({ projectId });
  assert.equal(asset.adoptedImageId, newer.id);
  assert.equal(asset.image_url, newer.url);
  await service.addMember({ projectId, username: 'editor', role: 'artist' });
  assert.deepEqual(shared.deletedMediaIds, [old.id]);
  assert.deepEqual(shared.assets[0].images.map(image => image.id), [newer.id]);
});

test('local deletion preserves a distinct legacy adoption outside the image history', async t => {
  const f = fixture(t), service = f.setup(), { id: projectId } = await service.createProject(source);
  const { id: assetId } = await service.createAsset({ projectId, name: '旧版妆造' });
  const image = await service.attachAssetImage({ projectId, assetId, filePath: 'newer.png' });
  const legacyUrl = 'https://fixture.invalid/legacy.png';
  const recordFile = f.storedFile(projectId), record = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
  delete record.assets[0].adoptedImageId;
  record.assets[0].image_url = legacyUrl;
  fs.writeFileSync(recordFile, JSON.stringify(record));
  await service.deleteAssetImage({ projectId, assetId, imageId: image.id });
  const [asset] = await f.setup().listAssets({ projectId });
  assert.deepEqual(asset.images, []);
  assert.equal(asset.image_url, legacyUrl);
});

test('local asset image clearing targets only the specified card or the whole image gallery', async t => {
  const f = fixture(t), service = f.setup(), { id: projectId } = await service.createProject(source);
  const first = await service.createAsset({ projectId, name: '第一角色' });
  const second = await service.createAsset({ projectId, name: '第二角色' });
  await service.attachAssetImage({ projectId, assetId: first.id, filePath: 'first.png' });
  const survivor = await service.attachAssetImage({ projectId, assetId: second.id, filePath: 'second.png' });
  const reference = await service.uploadMedia({ projectId, kind: 'audio', filePath: 'reference.wav' });
  const recordFile = f.storedFile(projectId), record = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
  record.media.find(row => row.id === reference.id).assetId = first.id;
  fs.writeFileSync(recordFile, JSON.stringify(record));
  assert.deepEqual(await service.clearAssetImages({ projectId, assetId: first.id }), { ok: true });
  assert.deepEqual((await f.setup().listMedia({ projectId })).map(row => row.id), [survivor.id, reference.id]);
  await assert.rejects(service.clearAssetImages({ projectId, assetId: 'missing' }), { status: 404 });
  assert.deepEqual(await service.clearAssetImages({ projectId }), { ok: true });
  assert.deepEqual((await f.setup().listAssets({ projectId })).map(asset => [asset.images, asset.adoptedImageId, asset.image_url]), [[[], null, ''], [[], null, '']]);
  assert.deepEqual((await f.setup().listMedia({ projectId })).map(row => row.id), [reference.id]);
  assert.deepEqual(f.calls, []);
});

test('cloud asset deletion and clearing keep the existing route and surface rejection unchanged', async t => {
  const received = [];
  const f = fixture(t, { deleteAssetImage: payload => {
    received.push(payload);
    throw Object.assign(Error('云端无权限'), {status: 403});
  }, clearAssetImages: payload => { received.push(payload);return { ok: true }; } });
  const projectId = randomUUID(), payload = { projectId, assetId: randomUUID(), imageId: randomUUID() };
  await assert.rejects(f.setup().deleteAssetImage(payload), {status: 403, message: '云端无权限'});
  assert.deepEqual(await f.setup().clearAssetImages({ projectId }), { ok: true });
  assert.deepEqual(f.calls, ['deleteAssetImage', 'clearAssetImages']);
  assert.deepEqual(received, [payload, { projectId }]);
});

test('local reference-image preference survives restart and protects the adopted image of another look', async (t) => {
  const f = fixture(t), service = f.setup();
  const {id: projectId} = await service.createProject(source);
  const empty = await service.createAsset({projectId, name:'张三（便装）'});
  const drawn = await service.createAsset({projectId, name:'张三（制服）'});
  const image = await service.attachAssetImage({projectId, assetId:drawn.id, filePath:'uniform.png'});
  const set = (target, assetIds, noReferenceImage) => target.setAssetReferenceImagePreference({projectId, assetIds, noReferenceImage});
  assert.deepEqual(await set(service, [drawn.id, empty.id, empty.id], true), {updatedIds:[empty.id], skippedIds:[drawn.id]});
  const reopened = f.setup();
  let assets = await reopened.listAssets({projectId});
  assert.equal(assets.find(asset => asset.id === empty.id).noReferenceImage, true);
  assert.equal(assets.find(asset => asset.id === drawn.id).adoptedImageId, image.id);
  assert.notEqual(assets.find(asset => asset.id === drawn.id).noReferenceImage, true);
  await set(reopened, [empty.id], false);
  assert.equal((await f.setup().listAssets({projectId})).find(asset => asset.id === empty.id).noReferenceImage, false);
  await set(reopened, [empty.id], true);
  await reopened.attachAssetImage({projectId, assetId:empty.id, filePath:'casual.png'});
  assets = await f.setup().listAssets({projectId});
  assert.equal(assets.find(asset => asset.id === empty.id).noReferenceImage, false);
  assert.equal(assets.find(asset => asset.id === drawn.id).adoptedImageId, image.id);
  assert.deepEqual(f.calls, []);
});

test('local presence reads one record at startup and never scans it again during rapid requests',async t=>{
 const f=fixture(t),writer=f.setup();
 const project=await writer.createProject(source);await writer.createProject(source);await writer.createProject(source);
 const service=f.setup(),disk=fs.promises.readFile;
 let reads=0;
 t.mock.method(fs.promises,'readFile',(...args)=>{if(/\.json$/.test(String(args[0])))reads++;return disk(...args);});
 assert.deepEqual(await Promise.all(Array.from({length:8},()=>service.hasLocalProjects())),Array(8).fill(true));
 assert.equal(reads,1);
 assert.equal(await service.hasLocalProjects(),true);
 assert.equal(reads,1);
 f.switchAccount('another');
 assert.equal(await service.isLocal(project.id),false);
 assert.equal(await service.hasLocalProjects(),false);
 await service.createProject(source);
 assert.equal(await service.hasLocalProjects(),true);
});

test('an existing first invitation can retry with the selected director cloud binding', async t => {
  const requests = [];
  const f = fixture(t, {
    prepareLocalShare: () => ({revision:'reserved'}),
    commitLocalShare: p => {
      requests.push(p);
      if (!p.directorCloudProjectId) throw Object.assign(Error('source conflict'), {status:403});
      return {project:{...p.project,id:p.projectId},member:{id:'member',user_id:'other'}};
    },
  });
  const directorProjectId = '1795323477214-blxktuy';
  const directorCloudProjectId = '894d33cf-1faa-4113-8aed-9ad311462ca5';
  const project = await f.setup().createProject({...source,directorProjectId});
  const invite = {projectId:project.id,username:'other',role:'collaborator'};
  await assert.rejects(f.setup().addMember({...invite,directorSource:{id:'unrelated',cloudProjectId:directorCloudProjectId}}), /source conflict/);
  await f.setup().addMember({...invite,directorSource:{id:directorProjectId,cloudProjectId:directorCloudProjectId}});
  assert.equal(requests[1].requestId, requests[0].requestId);
  assert.equal(requests[1].directorCloudProjectId, directorCloudProjectId);
  assert.equal(requests[1].project.director_project_id, directorProjectId);
});

test('retrying a 2.8.209 incomplete invite threads the current staging request through media and preserves local data', async t => {
  const stages = [];
  const {setup,storedFile} = fixture(t, {
    prepareLocalShare: payload => {
      stages.push(payload);
      return {revision:'pending-revision',pending:true};
    },
    commitLocalShare: payload => {
      assert.equal(payload.assets.length,1);
      assert.equal(payload.media.length,1);
      return {project:{id:payload.projectId},member:{id:'confirmed'}};
    },
  }, {
    prepareShare: async (bundle, options) => {
      assert.deepEqual(options,{localShareRequestId:stages.at(-1).requestId});
      return bundle;
    },
  });
  const service=setup(), project=await service.createProject(source);
  const asset=await service.createAsset({projectId:project.id,name:'隔离资产'});
  await service.attachAssetImage({projectId:project.id,assetId:asset.id,filePath:'fixture.png'});
  const file=storedFile(project.id), before=JSON.parse(fs.readFileSync(file,'utf8'));
  const requestId=randomUUID(), invitation={username:'fixture_member',role:'collaborator'};
  fs.writeFileSync(file,JSON.stringify({...before,share:{requestId,revision:'pending-revision',invitation,committing:false}}));
  await setup().addMember({projectId:project.id,...invitation});
  assert.deepEqual(stages,[{projectId:project.id,revision:'pending-revision',requestId,invitation}]);
  const after=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.equal(after.shared,true);
  assert.equal(after.share,null);
  for(const key of ['project','assets','media'])assert.deepEqual(after[key],before[key]);
});

test('an interrupted uncommitted invitation can change the requested account and role', async t => {
  const stages=[];
  const f=fixture(t,{
    prepareLocalShare: payload => { stages.push(payload);return {revision:'pending-revision',pending:true}; },
    commitLocalShare: payload => {
      assert.equal(payload.requestId,stages.at(-1).requestId);
      assert.deepEqual(payload.invitation,{username:'new_member',role:'collaborator'});
      return {project:{id:payload.projectId},member:{id:'confirmed'}};
    },
  },{
    prepareShare: bundle => {
      if(stages.length===1)throw Object.assign(Error('模拟断线，素材尚未传完'),{status:502});
      return bundle;
    },
  });
  const project=await f.setup().createProject(source);
  await assert.rejects(f.setup().addMember({projectId:project.id,username:'old_member',role:'artist'}),/素材尚未传完/);
  await f.setup().addMember({projectId:project.id,username:'new_member',role:'collaborator'});
  assert.equal(stages.length,2);
  assert.equal(stages[1].revision,null);
  assert.notEqual(stages[1].requestId,stages[0].requestId);
});

test('sharing an established solo cloud project keeps its base revision and ordinary media upload', async t => {
  const stages=[];
  const f=fixture(t,{
    prepareLocalShare: payload => { stages.push(payload);return {revision:'confirmed-cloud-revision'}; },
    commitLocalShare: payload => ({project:{id:payload.projectId},member:{id:'confirmed'}}),
  },{
    prepareShare: (bundle, options) => {
      assert.equal(options,undefined);
      if(stages.length===1)throw Error('模拟上传中断');
      return bundle;
    },
  });
  const project=await f.setup().createProject(source);
  const file=f.storedFile(project.id), record=JSON.parse(fs.readFileSync(file,'utf8'));
  fs.writeFileSync(file,JSON.stringify({...record,cloudRevision:'original-cloud-revision'}));
  const invite = {projectId:project.id,username:'fixture_member'};
  await assert.rejects(f.setup().addMember({...invite,role:'artist'}),/上传中断/);
  await f.setup().addMember({...invite,role:'collaborator'});
  assert.deepEqual(stages.map(stage=>stage.revision),['original-cloud-revision','confirmed-cloud-revision']);
  assert.equal(stages[1].requestId,stages[0].requestId);
});

test('a lost commit receipt keeps the original invitation until its outcome is confirmed', async t => {
  let completed, preparations=0, receiptReads=0;
  const f=fixture(t,{
    prepareLocalShare: () => {
      preparations++;
      if(preparations===2)throw Object.assign(Error('认证暂时不可用'),{status:401});
      return {revision:'one-revision',pending:true,completed};
    },
    commitLocalShare: payload => {
      completed={project:{id:payload.projectId},member:{id:'confirmed'}};
      throw Error('响应中断');
    },
    readLocalShareReceipt: () => { receiptReads++;throw Error('连接仍不可用'); },
  });
  const project=await f.setup().createProject(source);
  const original={projectId:project.id,username:'first_member',role:'artist'};
  await assert.rejects(f.setup().addMember(original),/响应中断/);
  assert.equal(receiptReads,1);
  await assert.rejects(f.setup().addMember(original),/认证暂时不可用/);
  assert.equal(JSON.parse(fs.readFileSync(f.storedFile(project.id),'utf8')).share.committing,true);
  await assert.rejects(f.setup().addMember({...original,username:'second_member'}),/重试上一条邀请/);
  assert.equal(preparations,2);
  assert.equal((await f.setup().addMember(original)).id,'confirmed');
});

test('an invalidated invitee releases an unknown share only after the cloud fences its request', async t => {
  let previous, release=false;
  const f=fixture(t,{
    prepareLocalShare: p=>{
      if(p.requestId===previous)throw Object.assign(Error('协作者已停用'),{status:403});
      return {revision:'prepared',pending:true};
    },
    commitLocalShare: p=>{
      if(!previous){previous=p.requestId;throw Error('提交超时');}
      assert.notEqual(p.requestId,previous);
      return {project:{id:p.projectId},member:{id:'new-member'}};
    },
    readLocalShareReceipt:()=>({completed:null}),
    recoverLocalShare: p=>{
      assert.equal(p.requestId,previous);
      assert.equal(p.revision,'prepared');
      return release?{released:true,revision:null}:{};
    },
  });
  const service=f.setup(),project=await service.createProject(source);
  const p={projectId:project.id,username:'old_member',role:'artist'};
  await assert.rejects(service.addMember(p),/提交超时/);
  await assert.rejects(service.addMember(p),/已停用/);
  assert.equal((await service.getProject(p)).localSharePending,true);
  await assert.rejects(service.updateProject({...p,updates:{name:'应保持原名'}}),/待确认/);
  release=true;
  await assert.rejects(service.addMember(p),/已解除|已停用/);
  assert.equal((await service.getProject(p)).localSharePending,undefined);
  await service.updateProject({...p,updates:{name:'保留的本地编辑'}});
  assert.equal((await service.getProject(p)).name,'保留的本地编辑');
  assert.equal((await service.addMember({...p,username:'new_member'})).id,'new-member');
});

test('local prompt associations survive restart and enter the invitation snapshot',async t=>{
 let shared;
 const f=fixture(t,{prepareLocalShare:()=>({revision:'reserved'}),commitLocalShare:p=>{
  shared=p.project;return {project:{...p.project,id:p.projectId,myRole:'producer'},member:{id:'member',user_id:'other'}};
 }}),service=f.setup(),project=await service.createProject(source);
 const data={enabled:true,snapshot:{projectId:project.id,cards:[],entries:[]},decisions:{s1:{confirmed:true}}};
 await service.savePromptBinding({projectId:project.id,baseRevision:0,writeId:'first',data});
 assert.equal(f.calls.length,0);
 assert.equal((await f.setup().getProject({projectId:project.id})).analysis_progress._sharedPromptBinding.revision,1);
 await f.setup().addMember({projectId:project.id,username:'other',role:'collaborator'});
 assert.equal(shared.analysis_progress._sharedPromptBinding.decisions.s1.confirmed,true);
});

test('single-user project survives restart and saves actual storyboard while cloud is unavailable', async t => {
  const f = fixture(t);
  const project = await f.setup().createProject(source);
  const service = f.setup();
  const saved = await service.patchStoryboard({ projectId: project.id, episodeId: 'e1', shotId: 's1', editPolicy: 'direct', updates: { content: '本机修改' } });
  assert.equal(saved.episodes[0].storyboardPrompts[0].content, '本机修改');
  assert.equal((await service.getProject({ projectId: project.id })).storageMode, 'local');
  assert.equal((await service.listProjects())[0].id, project.id);
  assert.deepEqual(f.calls, []);
  f.switchAccount('other');
  assert.equal(await service.isLocal(project.id), false);
  await assert.rejects(service.getProject({ projectId: project.id }));
});

test('local storyboard saves precise timing and protects manual duration after service restart', async t => {
  const f=fixture(t), service=f.setup(), project=await service.createProject(source), projectId=project.id;
  const target={projectId,episodeId:'e1',shotId:'s1',editPolicy:'direct'};
  const durationEstimate={version:'2.0.0',status:'estimated',maxDurationSeconds:30,naturalSeconds:17,recommendedSeconds:17,
    needsResegment:false,capacityStatus:'正常',breakdown:{speechSeconds:7,nonparallelActionSeconds:8.8,pauseBufferSeconds:0.9},reason:'台词发声后独立动作，留出收尾。'};
  await service.patchStoryboard({...target,base:{content:'原稿'},updates:{durationEstimate,generationConfig:{duration:12,durationMode:'uniform',durationManuallyAdjusted:true,model:'old'}}});
  const reopened=f.setup(), ready=await reopened.getProject({projectId});
  assert.deepEqual(ready.episodes[0].storyboardPrompts[0].durationEstimate,durationEstimate);
  const settings={projectId,operation:'settings',scope:'episode',episodeId:'e1',revision:'r',durationMode:'recommended',
    supportedDurations:[5,15,20,30],settings:{profileId:'p',model:'v',ratio:'16:9',resolution:'720p'}};
  const kept=await reopened.patchStoryboard(settings);
  const retained={duration:12,durationMode:'uniform',durationManuallyAdjusted:true,...settings.settings,libtvMode:'auto',libtvParams:{},storyboardDefaultsRevision:'r'};
  assert.deepEqual(kept.episodes[0].storyboardPrompts[0].generationConfig,retained);
  assert.deepEqual((await f.setup().getProject({projectId})).episodes[0].storyboardPrompts[0].generationConfig,retained);
  const updated=await reopened.patchStoryboard({...settings,revision:'reset',includeManualDuration:true});
  assert.equal(updated.episodes[0].storyboardPrompts[0].generationConfig.duration,20);
  assert.equal(updated.episodes[0].storyboardPrompts[0].generationConfig.durationManuallyAdjusted,undefined);
  await reopened.patchStoryboard({...target,updates:{content:'改稿'}});
  const dirty=await f.setup().getProject({projectId});
  assert.equal(dirty.episodes[0].storyboardPrompts[0].durationEstimate.status,'needs-review');
  assert.equal(dirty.episodes[0].prompts[0].content,'原稿');
  assert.deepEqual(f.calls,[]);
});

test('sole-owner cloud snapshot becomes local while shared project continues using cloud', async t => {
  const { randomUUID } = require('node:crypto');
  const solo = randomUUID(), shared = randomUUID();
  const f = fixture(t, {
    getProject: ({projectId}) => ({...source,id:projectId,myRole:'producer',owner_id:'owner',updated_at:'v1'}),
    localProjectState: ({projectId}) => {
      if (projectId === shared) throw Object.assign(Error('shared'), {status:409});
      return {revision:'r1',updatedAt:'v1'};
    },
    listAssets: () => [], listMedia: () => [], listMessages: () => [], listTasks: () => [],
  });
  const service = f.setup();
  await service.getProject({projectId:solo});
  await service.waitForLocalPreparation(solo);
  assert.equal(await service.isLocal(solo),true);
  await service.getProject({projectId:shared});
  await service.waitForLocalPreparation(shared);
  assert.equal(await service.isLocal(shared),false);
  const count=f.calls.length;
  assert.equal((await service.getProject({projectId:solo})).storageMode,'local');
  assert.equal(f.calls.length,count);
});

test('invitation transfers snapshot once and reconciles lost commit acknowledgement using same request', async t => {
  const requests=[];
  let completed;
  const f=fixture(t,{
    prepareLocalShare: () => ({revision:'reserved',...(completed ? {completed} : {})}),
    commitLocalShare: p => {
      requests.push(p);
      completed={project:{...p.project,id:p.projectId,myRole:'producer'},member:{id:'member',user_id:'other'}};
      throw Error('connection reset after commit');
    },
  });
  const service=f.setup(), project=await service.createProject(source);
  const invitation={projectId:project.id,username:'other',role:'collaborator'};
  await assert.rejects(service.addMember(invitation), /connection reset/);
  assert.equal(await service.isLocal(project.id),true);
  const member=await f.setup().addMember(invitation);
  assert.equal(member.user_id,'other');
  assert.equal(await f.setup().isLocal(project.id),false);
  assert.equal(requests.length,1);
  assert.equal(requests[0].project.name,source.name);
});

for(const immediate of [true,false])test(`lost acknowledgement is recovered by read-only ${immediate?'verification':'project refresh'}`,async t=>{
 let completed,requestId,readable=immediate;
 const f=fixture(t,{
  prepareLocalShare:()=>({revision:'reserved'}),
  commitLocalShare:p=>{requestId=p.requestId;completed={project:{id:p.projectId,name:source.name,episodeCount:1},member:{id:'member',user_id:'other'}};throw Error('云端未确认本次保存');},
  readLocalShareReceipt:p=>{assert.equal(p.requestId,requestId);assert.equal(p.invitation.username,'other');return {completed:readable?completed:null};},
  getProject:p=>({...source,id:p.projectId,myRole:'producer'}),
 }),service=f.setup(),project=await service.createProject(source);
 const result=service.addMember({projectId:project.id,username:'other',role:'collaborator'});
 if(immediate)assert.equal((await result).id,'member');
 else{await assert.rejects(result,/未确认/);assert.equal(await service.isLocal(project.id),true);readable=true;assert.equal((await f.setup().getProject({projectId:project.id,retryLocal:true})).storageMode,'cloud');}
 assert.equal(await service.isLocal(project.id),false);
 assert.equal(f.calls.filter(n=>n==='commitLocalShare').length,1);
});

test('owned snapshot stays immediately readable during media preparation without calling expensive cloud get',async t=>{
 const {randomUUID}=require('node:crypto');const id=randomUUID();let release;
 const project={...source,id,owner_id:'owner',myRole:'producer',updated_at:'v1'};
 const f=fixture(t,{localProjectState:()=>({revision:'r1',updatedAt:'v1',project}),listAssets:()=>new Promise(r=>release=r),listMedia:()=>[],listTasks:()=>[],listMessages:()=>[]});
 const service=f.setup();await service.getProject({projectId:id});while(!release)await new Promise(r=>setImmediate(r));
 assert.equal((await service.getProject({projectId:id})).id,id);assert.equal(f.calls.includes('getProject'),false);
 release([]);await service.waitForLocalPreparation(id);
});
test('a failed discovery can retry while the first error remains visible',async t=>{
 let attempts=0;const f=fixture(t,{listProjects:()=>{if(++attempts===1)throw Error('network unavailable');return [];}});
 const service=f.setup();await assert.rejects(service.listProjects(),/network unavailable/);assert.deepEqual(await service.listProjects(),[]);assert.equal(attempts,2);
});
test('two initial list callers await the same cloud index instead of flashing an empty project list',async t=>{
 let started,release,calls=0;
 const entered=new Promise(resolve=>started=resolve),received=new Promise(resolve=>release=resolve);
 const f=fixture(t,{listProjects:()=>{calls++;started();return received;}});
 const service=f.setup(),first=service.listProjects();
 await entered;const second=service.listProjects();
 await new Promise(resolve=>setTimeout(resolve,20));
 release([{id:'remote-project',updated_at:'2026-10-01T00:00:00Z'}]);
 assert.deepEqual((await first).map(row=>row.id),['remote-project']);
 assert.deepEqual((await second).map(row=>row.id),['remote-project']);
 assert.equal(calls,1);
});

test('local version workspaces survive restart, legacy updates and separate generation settings',async t=>{
 const f=fixture(t),service=f.setup(),{id:projectId}=await service.createProject(source);
 const publish=(workspaceVersionId,publicationId,count)=>service.patchStoryboard({projectId,workspaceVersionId,operation:'publish',
  episodeNumber:1,sceneIds:['1-1'],publicationId,prompts:Array.from({length:count},(_,i)=>({id:i?'s'+(i+1):'s1',label:'1-1-'+(i+1),content:publicationId+' '+i})),
 });
 const original=await publish('legacy','30-second',2);
 const edited=await publish('edition:15-second','15-second',4);
 const alternate=edited.episodes[0].storyboardEditions['edition:15-second'].storyboardPrompts;
 assert.equal(alternate.length,4);
 await service.patchStoryboard({projectId,workspaceVersionId:'edition:15-second',operation:'settings',scope:'project',
  revision:'15-second-config',settings:{profileId:'mock',model:'mock',ratio:'16:9',resolution:'720p',duration:15}});
 await service.updateProject({projectId,scope:'storyboard',updates:{episodes:original.episodes}});
 const restored=(await f.setup().getProject({projectId})).episodes[0];
 assert.deepEqual(restored.storyboardPrompts,JSON.parse(JSON.stringify(original.episodes[0].storyboardPrompts)));
 assert.equal(restored.storyboardEditions['edition:15-second'].storyboardPrompts[0].generationConfig.duration,15);
 assert.deepEqual(f.calls,[]);
});

test('local collaboration trash migrates missing dates, purges after three days and protects active projects',async t=>{
 const f=fixture(t,{listProjects:()=>[{id:'other',owner_id:'outsider',deleted_at:new Date().toISOString()}]});
 const svc=f.setup(),scope={accountId:'owner'},id=(await svc.createProject(source)).id;
 const live=(await svc.createProject({...source,name:'活动项目'})).id;
 await assert.rejects(svc.purgeProject({projectId:live,...scope}),/不在回收站/);
 await svc.deleteProject({projectId:id,...scope});
 let trash=await svc.listRecycle(scope);
 assert.equal(trash.items.length,1);assert.equal(trash.items[0].id,id);
 assert.equal(Date.parse(trash.items[0].purge_after)-Date.parse(trash.items[0].deleted_at),3*86400000);
 const filename=f.storedFile(id),record=JSON.parse(fs.readFileSync(filename,'utf8'));
 record.project.deleted_at='1970-01-01T00:00:00.000Z';delete record.project.purge_after;
 fs.writeFileSync(filename,JSON.stringify(record));
 trash=await svc.listRecycle(scope);
 assert.ok(Date.parse(trash.items[0].deleted_at)>Date.UTC(2000,0,1));
 await svc.restoreProject({projectId:id,...scope});
 assert.equal((await svc.getProject({projectId:id})).deleted_at,null);
 await svc.deleteProject({projectId:id,...scope});
 const expired=JSON.parse(fs.readFileSync(filename,'utf8'));
 expired.project.deleted_at=new Date(Date.now()-3*86400000-1000).toISOString();
 fs.writeFileSync(filename,JSON.stringify(expired));
 await svc.cleanupRecycle({...scope,policy:{automatic:false,retentionDays:3}});
 assert.equal(fs.existsSync(filename),true);
 await svc.cleanupRecycle(scope);
 assert.equal(fs.existsSync(filename),false);
 assert.ok(fs.existsSync(f.storedFile(live)));
 await svc.deleteProject({projectId:live,...scope});
 await assert.rejects(svc.purgeProject({projectId:live,accountId:'other'}),/无权/);
 await svc.purgeProject({projectId:live,...scope});
 assert.equal(fs.existsSync(f.storedFile(live)),false);
});
