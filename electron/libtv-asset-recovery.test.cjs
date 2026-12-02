const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createGenerationJobs}=require('./generation-jobs.cjs');
const {verifyReceipt}=require('./libtv-asset-recovery.cjs');
const canvas='https://www.liblib.tv/canvas?projectId=original';
function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-legacy-asset-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const job={id:'old',projectId:'local',assetId:'hat',provider:'libtv',kind:'image',libtvNodeId:'node',libtvProjectId:'original',libtvIdentity:'verified-user-space',status:'downloading',libtvCanvasUrl:canvas};
  fs.writeFileSync(path.join(dir,'generation-jobs.json'),JSON.stringify([job]));
  const manager=createGenerationJobs(dir);
  const scope={libtvSlotId:'slot',libtvOwnerKey:'owner-key',libtvIdentity:job.libtvIdentity};
  return {job,manager,owner:'director',payload:{projectId:'local',assetId:'hat'},checkProject:async(p,a)=>assert.deepEqual([p,a],['local','hat']),service:{claim:async()=>scope}};
}
test('legacy asset claim requires original project, node and a verified connected identity, persists only for its owner',async t=>{
  const ctx=fixture(t);
  for(const field of ['libtvNodeId','libtvProjectId','libtvIdentity']){
    await assert.rejects(verifyReceipt({...ctx,job:{...ctx.job,[field]:''}}),/缺少原/);
  }
  await assert.rejects(verifyReceipt({...ctx,service:{claim:async()=>({libtvIdentity:'wrong-space'})}}),/不匹配/);
  await assert.rejects(verifyReceipt({...ctx,payload:{projectId:'other',assetId:'hat'}}),/不匹配/);
  await assert.rejects(verifyReceipt({...ctx,checkProject:async()=>{throw Error('无权访问原项目');}}),/无权/);
  assert.equal(ctx.manager.list()[0].referenceAccountId,undefined);
  const claimed=await verifyReceipt(ctx);
  assert.equal(claimed.referenceAccountId,'director');
  assert.equal(claimed.libtvSlotId,'slot');
  await assert.rejects(verifyReceipt({...ctx,job:claimed,owner:'stranger'}),/原行舟账号/);
  const cancel=new AbortController();
  await assert.rejects(verifyReceipt({...ctx,signal:cancel.signal,service:{claim:async()=>{cancel.abort(Error('切号'));return {};}}}),/切号/);
});
test('recovery stores terminal reason and original canvas without blocking next generation',async()=>{
  const r=await import('../core/assetImageRecovery.js');
  const api={mediaGenerateImage:async()=>({pendingGeneration:{id:'old',provider:'libtv',libtvCanvasUrl:canvas},error:'下载等待'}),generationRefresh:async()=>({provider:'libtv',status:'failed',error:'上游节点已经取消',libtvCanvasUrl:canvas})};
  await assert.rejects(r.requestAssetImage(api,'p','a',{}, {accountId:'own'}),/下载等待/);
  assert.equal(r.readAssetImageRecovery('p','a','own').libtvCanvasUrl,canvas);
  await assert.rejects(r.requestAssetImage(api,'p','a',{}, {accountId:'own',recoveryOnly:true}),/已经取消/);
  assert.equal(r.readAssetImageRecovery('p','a','own'),null);
  assert.equal(r.readAssetImageNotice('p','a','own').libtvCanvasUrl,canvas);
  assert.equal(r.readAssetImageNotice('p','a','other'),null);
  assert.match(r.readAssetImageNotice('p','a','own').message,/已经取消/);
  await assert.rejects(r.requestAssetImage(api,'p','a',{}, {accountId:'own'}),/下载等待/);
  assert.equal(r.readAssetImageNotice('p','a','own'),null);
});
test('save failure retains verified local original, warning and canvas; retry only reattaches',async()=>{
  const r=await import('../core/assetImageRecovery.js');
  let submits=0,reads=0;
  const args=[{mediaGenerateImage:async()=>{submits++;return {pendingGeneration:{id:'original',provider:'libtv',libtvCanvasUrl:canvas}};},
    generationRefresh:async()=>{reads++;return {status:'success',provider:'libtv',filePath:'downloaded.png',watermarkNotice:'社区水印'};}},'p2','asset',{}, {accountId:'owner'}];
  await assert.rejects(r.requestAssetImage(...args));
  assert.equal((await r.requestAssetImage(...args)).filePath,'downloaded.png');
  r.recordAssetSaveFailure('p2','asset','owner',Error('保存时云端拒绝写入'));
  assert.match(r.assetImageRecoverySummary(r.readAssetImageRecovery('p2','asset','owner')),/拒绝写入/);
  assert.equal((await r.requestAssetImage(...args)).filePath,'downloaded.png');
  assert.equal(r.readAssetImageNotice('p2','asset','owner').message,'社区水印');
  assert.deepEqual([submits,reads],[1,1]);
});
