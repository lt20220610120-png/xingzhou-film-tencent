const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createGenerationJobs}=require('./generation-jobs.cjs');

async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'xz-external-video-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const dataDir=path.join(root,'data'),mediaRoot=path.join(dataDir,'画布素材'),input=path.join(root,'original');
 await Promise.all([fs.mkdir(input),fs.mkdir(mediaRoot,{recursive:true})]);
 return {root,dataDir,mediaRoot,input};
}

test('图视生成清理拒绝整批混入的协作视频，保留历史与共用文件',async t=>{
 const {mediaRoot}=await fixture(t),shared=path.join(mediaRoot,'clip.mp4');
 await fs.writeFile(shared,'keep');
 const rows=[
  {id:'visual',kind:'video',status:'success',promptBookId:'book',bindingProjectId:'collab',filePath:shared},
  {id:'legacy-shot',kind:'video',status:'success',projectId:'collab',shotLabel:'1-1-1',filePath:shared},
  {id:'imported',kind:'video',status:'success',projectId:'collab',shotId:'s',storyboardVersionId:'edition:short',resultDomain:'storyboard'},
 ];
 await fs.writeFile(path.join(mediaRoot,'generation-jobs.json'),JSON.stringify(rows));
 const jobs=createGenerationJobs(mediaRoot);
 assert.deepEqual(jobs.list({domain:'generation'}).map(row=>row.id),['visual']);
 assert.throws(()=>jobs.clear({ids:['visual','legacy-shot'],domain:'generation',includeActive:true}),/图视生成/);
 assert.equal(jobs.list().length,3);
 assert.equal(jobs.clear({ids:['visual'],domain:'generation',includeActive:true}).removed,1);
 assert.equal(await fs.readFile(shared,'utf8'),'keep');
 assert.deepEqual(jobs.list({includeArchived:true}).map(row=>row.id),['legacy-shot','imported']);
});

test('导入复制进账号、项目、版本与镜头专属目录，且只核准有效视频',async t=>{
 const {importStoryboardVideos,isManagedStoryboardVideo,ownsManagedStoryboardVideo}=require('./storyboard-video-import.cjs');
 const {dataDir,mediaRoot,input}=await fixture(t);
 const good=path.join(input,'sample.mov'),empty=path.join(input,'empty.mp4'),broken=path.join(input,'broken.webm');
 await Promise.all([fs.writeFile(good,'valid fixture'),fs.writeFile(empty,''),fs.writeFile(broken,'broken fixture')]);
 const jobs=createGenerationJobs(mediaRoot),project={id:'proj',storyboardVersionId:'edition:short'};
 const shot={id:'shot',label:'1-2-3',storyboardPublicationId:'pub'},owner='owner';
 let picked=0;
 const imported=await importStoryboardVideos({dataDir,mediaRoot,owner,project,shot,pick:async()=>{picked++;return [good,empty,broken];},
  probe:async file=>file.endsWith('.mov')?{duration:1250000,width:1920,height:1080}:null,
  guard:async()=>{},record:rows=>jobs.recordImportedVideos(rows)});
 assert.equal(picked,1);
 assert.equal(imported.imported.length,1);
 assert.deepEqual(imported.errors.map(row=>row.name),['empty.mp4','broken.webm']);
 const row=imported.imported[0];
 assert.equal(row.resultDomain,'storyboard');
 assert.equal(row.projectId,'proj');
 assert.equal(row.storyboardVersionId,'edition:short');
 assert.equal(row.shotId,'shot');
 assert.equal(row.duration,1.25);
 assert.equal(row.referenceAccountId,owner);
 assert(isManagedStoryboardVideo(dataDir,row.filePath));
 assert(ownsManagedStoryboardVideo(dataDir,row.filePath,owner));
 assert(!ownsManagedStoryboardVideo(dataDir,row.filePath,'other'));
 assert(!JSON.stringify(row).includes(input));
 await fs.unlink(good);
 assert.equal(await fs.readFile(row.filePath,'utf8'),'valid fixture');
});

test('选片后权限变化、登记失败均保留原片并清理未登记复制件',async t=>{
 const {importStoryboardVideos}=require('./storyboard-video-import.cjs');
 const {dataDir,mediaRoot,input}=await fixture(t);
 const source=path.join(input,'source.mp4');
 await fs.writeFile(source,'original');
 const project={id:'p',storyboardVersionId:'legacy'},shot={id:'s',label:'2-1-1'};
 let read;
 const options={dataDir,mediaRoot,owner:'u',project,shot,pick:async()=>[source],guard:async()=>{},
  probe:async file=>{read=file;return {duration:1000000,width:2,height:2};},record:()=>{throw Error('登记写入失败');}};
 await assert.rejects(importStoryboardVideos(options),/登记写入失败/);
 assert.equal(await fs.readFile(source,'utf8'),'original');
 await assert.rejects(fs.stat(read),{code:'ENOENT'});
 let reads=0;
 await assert.rejects(importStoryboardVideos({...options,guard:async()=>{if(++reads===2)throw Error('账号已切换');},
  record:()=>assert.fail('权限变化后不能登记')}),/账号已切换/);
 assert.equal(await fs.readFile(source,'utf8'),'original');
});

test('import target requires an editable project and exact shot in the chosen version',()=>{
 const {storyboardVideoImportTarget}=require('./storyboard-video-import.cjs');
 const data={id:'proj',myRole:'producer',episodes:[{storyboardPrompts:[{id:'original',label:'1-1-1'}],
  storyboardEditions:{'edition:short':{storyboardPrompts:[{id:'sbv:scoped',label:'1-1-1'}]}}}]};
 const request={storyboardVersionId:'edition:short',shotId:'sbv:scoped'};
 assert.equal(storyboardVideoImportTarget(data,request).shot.id,'sbv:scoped');
 assert.throws(()=>storyboardVideoImportTarget(data,{...request,shotId:'original'}),/分镜不存在/);
 for(const updates of [{myRole:'artist'},{locked:true},{is_locked:true},{deleted_at:Date.now()}]){
  assert.throws(()=>storyboardVideoImportTarget({...data,...updates},request),/权限/);
 }
});
