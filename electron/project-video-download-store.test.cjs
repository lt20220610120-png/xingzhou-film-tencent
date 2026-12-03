const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {createVideoDownloadStore,runProjectVideoDownload}=require('./project-video-download-store.cjs');
const {exportProjectVideos,completeVideoContainer}=require('./project-video-export.cjs');

async function fixture(t,count=6){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'xz-pool-restore-'));
 t.after(()=>fs.rm(root,{force:true,recursive:true}));
 const mediaRoot=path.join(root,'media'),folder=path.join(root,'export'),storeRoot=path.join(root,'profile');
 await fs.mkdir(mediaRoot);await fs.mkdir(folder);
 const source=path.join(mediaRoot,'sample.mp4'),sample=await fs.readFile(path.join(__dirname,'fixtures','preview-seek.mp4'));
 await fs.writeFile(source,sample);
 const project={id:'project',name:'剧'},scope=['资料 A','账号 A',project.id,'legacy'];
 const jobs=Array.from({length:count},(_,index)=>({id:'clip-'+(index+1),projectId:project.id,shotLabel:(index+1)+'-1-1',kind:'video',status:'success',provider:'libtv'}));
 const requests=[],proofChecks=[];
 const blocked=new Set([jobs[4].id,jobs[5].id]);
 let store=createVideoDownloadStore(storeRoot);
 const run=(retryToken,specificScope=scope,overrides={})=>runProjectVideoDownload({store,scope:specificScope,retryToken,
  options:async()=>({folder,layout:'episodes',wrapProject:true,projectFolder:project.name,ids:jobs.map(job=>({jobId:job.id})),...overrides}),
  exportVideos:options=>exportProjectVideos({...options,project,media:[],jobs,mediaRoot,
   validateVideo:async file=>{proofChecks.push(file);return completeVideoContainer(file);},
   localizeLibTV:async job=>{
    requests.push(job.id);
    if(blocked.has(job.id))throw Object.assign(Error('original account unavailable'),{code:'LIBTV_ORIGINAL_ACCOUNT'});
    return {filePath:source};
   },
  }),
 });
 const destination=(n)=>path.join(folder,'剧','第'+n+'集',n+'-1-1-clip-'+n+'.mp4');
 return {scope,run,destination,folder,sample,requests,proofChecks,blocked,get store(){return store;},restart(){store=createVideoDownloadStore(storeRoot);}};
}
test('unfinished export is durable, scoped and cumulative across multiple retries',async t=>{
 const f=await fixture(t);
 const first=await f.run();
 assert.equal(first.completed,4);
 assert.deepEqual(first.failures.map(row=>row.label),['5-1-1','6-1-1']);
 const before=(await fs.stat(f.destination(1),{bigint:true})).mtimeNs;
 f.restart();
 const saved=await f.store.pending(f.scope);
 assert.equal(saved.retryToken,first.retryToken);
 assert.deepEqual(saved.failures,first.failures);
 for(const i of [0,1,2,3]){
  const different=f.scope.map((value,n)=>n===i?value+' other':value);
  assert.equal((await f.store.pending(different)).retryToken,undefined);
  await assert.rejects(f.run(first.retryToken,different),/下载记录已更新/);
 }
 f.requests.length=0;f.blocked.delete('clip-5');
 const second=await f.run(saved.retryToken);
 assert.equal(second.completed,5);
 assert.deepEqual(f.requests,['clip-5','clip-6']);
 assert.deepEqual(second.failures.map(row=>row.label),['6-1-1']);
 f.restart();f.requests.length=0;f.blocked.clear();
 const complete=await f.run((await f.store.pending(f.scope)).retryToken);
 assert.deepEqual(f.requests,['clip-6']);
 assert.equal(complete.completed,6);
 assert.equal(complete.failures.length,0);
 assert.equal((await f.store.pending(f.scope)).retryToken,undefined);
 assert.equal((await fs.stat(f.destination(1),{bigint:true})).mtimeNs,before);
});
test('same directory skips verified bytes offline, repairs missing, empty and truncated copies, and preserves a foreign collision',async t=>{
 const f=await fixture(t);
 f.blocked.clear();await f.run();f.restart();
 f.requests.length=0;f.proofChecks.length=0;
 f.blocked.add('clip-1');f.blocked.add('clip-6');
 await fs.unlink(f.destination(2));
 await fs.truncate(f.destination(3),0);
 await fs.truncate(f.destination(4),Math.min(f.sample.length-16,12000));
 const other=Buffer.from(f.sample);
 other[other.length-1]^=1;
 assert.equal(await completeVideoContainer(f.destination(5)),true);
 await fs.writeFile(f.destination(5),other);
 const permanent=(await fs.stat(f.destination(1),{bigint:true})).mtimeNs;
 const report=await f.run();
 assert.equal(report.skipped,2);
 assert.equal(report.downloaded,3);
 assert.deepEqual(report.failures.map(row=>row.label),['5-1-1']);
 assert.match(report.failures[0].reason,/同名文件/);
 assert.deepEqual(f.requests,['clip-2','clip-3','clip-4']);
 assert.deepEqual(await fs.readFile(f.destination(5)),other);
 for(const n of [1,2,3,4,6])assert.deepEqual(await fs.readFile(f.destination(n)),f.sample);
 assert.equal((await fs.stat(f.destination(1),{bigint:true})).mtimeNs,permanent);
 assert(!f.proofChecks.includes(f.destination(1)));
 assert(!f.proofChecks.includes(f.destination(6)));
});
test('missing original folder is actionable, cancel preserves the record and clearing leaves files intact',async t=>{
 const f=await fixture(t);
 const result=await f.run();
 await fs.rename(f.folder,f.folder+'-moved');
 await assert.rejects(f.run(result.retryToken),/原保存目录已移动或删除/);
 assert.equal((await f.store.pending(f.scope)).retryToken,result.retryToken);
 const canceled=await runProjectVideoDownload({store:f.store,scope:f.scope,options:async()=>null,exportVideos:()=>assert.fail('cancel must not export')});
 assert.equal(canceled,null);
 assert.equal((await f.store.pending(f.scope)).retryToken,result.retryToken);
 await f.store.clear(f.scope,'different-token');
 assert.equal((await f.store.pending(f.scope)).retryToken,result.retryToken);
 await f.store.clear(f.scope,result.retryToken);
 assert.equal((await f.store.pending(f.scope)).retryToken,undefined);
 assert.equal((await fs.stat(f.destination(1).replace(f.folder,f.folder+'-moved'))).size,f.sample.length);
});

test('a 107-video export skips every verified clip without source validation or provider reads',async t=>{
 const f=await fixture(t,107);
 f.blocked.clear();
 const first=await f.run();
 assert.equal(first.downloaded,107);
 f.restart();f.requests.length=0;f.proofChecks.length=0;
 const repeat=await f.run();
 assert.deepEqual({downloaded:repeat.downloaded,skipped:repeat.skipped,errors:repeat.errors},{downloaded:0,skipped:107,errors:[]});
 assert.deepEqual(f.requests,[]);
 assert.deepEqual(f.proofChecks,[]);
});
