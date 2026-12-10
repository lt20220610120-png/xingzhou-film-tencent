const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createCollabService,uploadToBucket}=require('./collab-service.cjs');

const origin='https://bucket-fixture.cos.ap-guangzhou.myqcloud.com';
const reference='/projects/project-fixture/video/';
const ttl=14*60_000;
const ok=()=>new Response(null,{status:200});
const lost=()=>Object.assign(Error('network failure https://fixture.invalid/?signature=never-show'),{code:'ECONNRESET'});
const xml=(code,message)=>new Response('<?xml version="1.0"?><Error><Code>'+code+'</Code><Message>'+message+'</Message></Error>',
 {status:403,headers:{'Content-Type':'application/xml'}});

async function fixture(t,{bytes=0}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'xz-cos-put-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const file=path.join(root,'fixture.mp4');
 await fs.writeFile(file,'synthetic clip');
 if(bytes)await fs.truncate(file,bytes);
 let time=Date.now();
 const calls={sign:[],put:[],wait:[],timeout:[]};
 const signed=(key,expiresAt=time+ttl)=>({
  url:origin+reference+key,objectKey:reference.slice(1)+key,authorization:'credential-'+key,
  contentType:'video/mp4',expiresAt,
 });
 const options={
  clock:()=>time,
  wait:async(ms,signal)=>{signal?.throwIfAborted();calls.wait.push(ms);time+=ms;},
  timeoutSignal:ms=>{calls.timeout.push(ms);return new AbortController().signal;},
  requestSignature:async(action,payload,token)=>{
   calls.sign.push({action,payload,token});
   return signed('asset-'+calls.sign.length+'.mp4');
  },
  putObject:async(address,init)=>{calls.put.push({address,init});return ok();},
 };
 const upload=(overrides={})=>uploadToBucket('project-fixture',file,'video','token-fixture',undefined,{...options,...overrides});
 return {file,calls,signed,options,upload,advance:ms=>{time+=ms;},time:()=>time};
}

test('same signed COS object is retransmitted after a lost success response and registered exactly once',async t=>{
 const f=await fixture(t);
 const remote=new Map(),registrations=[];
 const service=createCollabService(()=>({token:'token-fixture',account:{id:'owner-fixture'}}),{
  upload:(projectId,file,kind,token,onUploaded)=>uploadToBucket(projectId,file,kind,token,onUploaded,{...f.options,putObject:async(address,options)=>{
   f.calls.put.push({address,init:options});
   remote.set(address,Buffer.from(await options.body.arrayBuffer()));
   if(f.calls.put.length===1)throw lost();
   return ok();
  }}),
  callGateway:async(action,payload,token)=>{registrations.push({action,payload,token});return {id:'media-fixture'};},
 });
 assert.deepEqual(await service.recordGeneratedMedia({projectId:'project-fixture',filePath:f.file,kind:'video'}),{id:'media-fixture'});
 assert.equal(f.calls.sign.length,1);
 assert.equal(f.calls.put.length,2);
 assert.equal(new Set(f.calls.put.map(({address})=>address)).size,1);
 assert.equal(new Set(f.calls.put.map(({init})=>init.headers.Authorization)).size,1);
 assert.deepEqual(f.calls.wait,[3000]);
 assert.equal(remote.size,1);
 assert.equal([...remote.values()][0].toString(),'synthetic clip');
 assert.equal(registrations.length,1);
 assert.equal(registrations[0].action,'media-record');
 assert.equal(registrations[0].payload.objectKey,'projects/project-fixture/video/asset-1.mp4');
});

test('dynamic request budget keeps the small floor and increases with the actual file size',async t=>{
 const small=await fixture(t);
 const large=await fixture(t,{bytes:20*1024*1024});
 await small.upload();
 await large.upload();
 assert.ok(small.calls.timeout[0]>=120_000);
 assert.ok(large.calls.timeout[0]>small.calls.timeout[0]);
 assert.equal(large.calls.put[0].init.headers['Content-Length'],String(20*1024*1024));
});

test('a signature can be replaced only before the first PUT, with the original first-share fields',async t=>{
 const f=await fixture(t);
 const context={localShareRequestId:'share-fixture',purpose:'share-fixture-purpose',filename:'original.mp4'};
 const signature=f.options.requestSignature;
 const requestSignature=async(...args)=>{
  const fresh=await signature(...args);
  return f.calls.sign.length===1?{...fresh,expiresAt:f.time()+2000}:fresh;
 };
 const receipt=await f.upload({...context,requestSignature});
 assert.equal(f.calls.sign.length,2);
 assert.deepEqual(f.calls.sign[0],f.calls.sign[1]);
 assert.deepEqual(f.calls.sign[0].payload,{projectId:'project-fixture',filename:'original.mp4',kind:'video',mime:'video/mp4',
  purpose:'share-fixture-purpose',localShareRequestId:'share-fixture'});
 assert.equal(f.calls.put.length,1);
 assert.equal(f.calls.put[0].address,origin+reference+'asset-2.mp4');
 assert.equal(receipt.objectKey,'projects/project-fixture/video/asset-2.mp4');
});

test('both unusable signatures stop before sending any PUT',async t=>{
 const f=await fixture(t);
 let signed=0;
 await assert.rejects(f.upload({requestSignature:async()=>f.signed('unused-'+(++signed)+'.mp4',f.time()+1000)}),
  {code:'COS_UPLOAD_SIGNATURE_EXPIRED'});
 assert.equal(signed,2);
 assert.equal(f.calls.put.length,0);
});

test('an uncertain PUT with too little signature life for backoff and room to start stays on the original receipt',async t=>{
 const f=await fixture(t);
 const requestSignature=async(...args)=>{const signed=await f.options.requestSignature(...args);return {...signed,expiresAt:f.time()+35_000};};
 await assert.rejects(f.upload({requestSignature,putObject:async(address,init)=>{
  f.calls.put.push({address,init});f.advance(17_500);throw lost();
 }}),error=>error.code==='COS_UPLOAD_RESULT_UNKNOWN'&&/结果待核对.*本地文件已保留/.test(error.message)&&!/fixture|signature/i.test(error.message));
 assert.equal(f.calls.sign.length,1);
 assert.equal(f.calls.put.length,1);
 assert.deepEqual(f.calls.wait,[]);
 assert.equal(await fs.readFile(f.file,'utf8'),'synthetic clip');
});

test('expiry and ordinary 403 responses are classified by the bounded official fields',async t=>{
 const cases=[
  ['exact expiry',()=>xml('AccessDenied','Request has expired'),'COS_UPLOAD_RESULT_UNKNOWN'],
  ['expired token',()=>xml('ExpiredToken','Expired user token'),'COS_UPLOAD_RESULT_UNKNOWN'],
  ['ordinary forbidden',()=>xml('AccessDenied','Access Denied.'),'COS_UPLOAD_FORBIDDEN'],
  ['clock skew',()=>xml('RequestTimeTooSkewed','Request has expired'),'COS_UPLOAD_FORBIDDEN'],
  ['HTML envelope',()=>new Response('<html><Error><Code>ExpiredToken</Code></Error></html>',{status:403,headers:{'Content-Type':'text/html'}}),'COS_UPLOAD_FORBIDDEN'],
  ['oversized envelope',()=>xml('AccessDenied','X'.repeat(9000)+'Request has expired'),'COS_UPLOAD_FORBIDDEN'],
 ];
 for(const [name,response,code] of cases){
  const f=await fixture(t);
  await assert.rejects(f.upload({putObject:async(address,init)=>{
   f.calls.put.push({address,init});return response();
  }}),{code,status:403},name);
  assert.equal(f.calls.sign.length,1,name);
  assert.equal(f.calls.put.length,1,name);
  assert.equal(await fs.readFile(f.file,'utf8'),'synthetic clip',name);
 }
});

test('first share 403, 404 and 409 keep the existing request scope without uploading or registering',async t=>{
 for(const status of [403,404,409]){
  const f=await fixture(t);
  let signatures=0;
  const denied=Object.assign(Error('fixture access response'),{status,code:'APP_EXISTING_CONTRACT'});
  await assert.rejects(f.upload({purpose:'first-share-purpose',localShareRequestId:'request-fixture',
   requestSignature:async(action,payload,token)=>{
    signatures++;
    assert.equal(action,'media-upload-url');
    assert.equal(token,'token-fixture');
    assert.equal(payload.localShareRequestId,'request-fixture');
    assert.equal(payload.purpose,'first-share-purpose');
    assert.equal(Object.hasOwn(payload,'objectKey'),false);
    throw denied;
   }}),error=>error===denied);
  assert.equal(signatures,1);
  assert.equal(f.calls.put.length,0);
 }
});

test('cancel during production backoff stops the next PUT immediately',async t=>{
 const f=await fixture(t);
 const controller=new AbortController();
 await assert.rejects(f.upload({signal:controller.signal,wait:undefined,putObject:async(address,init)=>{
  f.calls.put.push({address,init});setImmediate(()=>controller.abort(new Error('fixture cancelled')));throw lost();
 }}),{message:'fixture cancelled'});
 assert.equal(f.calls.sign.length,1);
 assert.equal(f.calls.put.length,1);
});

test('automatic same-file continuation reuses one grant and restart preserves only a private unresolved marker',async t=>{
 const {configureCosUploadSafety}=require('./collab-service.cjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'xz-cos-ledger-'));
 t.after(()=>{configureCosUploadSafety(null);return fs.rm(root,{recursive:true,force:true});});
 const configure=()=>configureCosUploadSafety({directory:root,accountForToken:token=>{
  assert.equal(token,'token-fixture');return 'owner-fixture';
 }});
 const file='cos-unconfirmed-uploads.json';
 const ledgerPath=path.join(root,file);
 configure();
 const retained=await fixture(t);
 const put=async(address,init)=>{retained.calls.put.push({address,init});throw lost();};
 await assert.rejects(retained.upload({putObject:put}),{code:'COS_UPLOAD_RESULT_UNKNOWN'});
 assert.equal(retained.calls.put.length,3);
 const saved=JSON.parse(await fs.readFile(ledgerPath,'utf8'));
 assert.equal(saved.length,1);
 assert.match(saved[0],/^[a-f0-9]{64}$/);
 assert.equal((await retained.upload()).objectKey,'projects/project-fixture/video/asset-1.mp4');
 assert.equal(retained.calls.sign.length,1);
 assert.deepEqual(JSON.parse(await fs.readFile(ledgerPath,'utf8')),[]);

 const interrupted=await fixture(t);
 await assert.rejects(interrupted.upload({putObject:async()=>{throw lost();}}),{code:'COS_UPLOAD_RESULT_UNKNOWN'});
 assert.equal(interrupted.calls.sign.length,1);
 configure(); // The persisted marker has no credential to replay with.
 await assert.rejects(interrupted.upload(),{code:'COS_UPLOAD_RESULT_UNKNOWN'});
 assert.equal(interrupted.calls.sign.length,1);
 assert.equal(interrupted.calls.put.length,0);
 assert.equal(await fs.readFile(interrupted.file,'utf8'),'synthetic clip');
});

test('a definitive permission rejection clears write-ahead state for a later explicit retry',async t=>{
 const {configureCosUploadSafety}=require('./collab-service.cjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'xz-cos-definite-'));
 t.after(()=>{configureCosUploadSafety(null);return fs.rm(root,{recursive:true,force:true});});
 configureCosUploadSafety({directory:root,accountForToken:()=> 'owner-fixture'});
 const f=await fixture(t);
 await assert.rejects(f.upload({putObject:async()=>xml('AccessDenied','Access Denied.')}),{code:'COS_UPLOAD_FORBIDDEN'});
 assert.equal((await f.upload()).objectKey,'projects/project-fixture/video/asset-2.mp4');
 assert.equal(f.calls.sign.length,2);
});

test('an unresolved signed object stays held after expiry within the same process',async t=>{
 const {configureCosUploadSafety}=require('./collab-service.cjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'xz-cos-expired-ledger-'));
 t.after(()=>{configureCosUploadSafety(null);return fs.rm(root,{recursive:true,force:true});});
 configureCosUploadSafety({directory:root,accountForToken:()=> 'owner-fixture'});
 const f=await fixture(t);
 await assert.rejects(f.upload({putObject:async(address,init)=>{
  f.calls.put.push({address,init});
  f.advance(ttl+1000);
  throw lost();
 }}),{code:'COS_UPLOAD_RESULT_UNKNOWN'});
 await assert.rejects(f.upload(),{code:'COS_UPLOAD_RESULT_UNKNOWN'});
 assert.equal(f.calls.sign.length,1);
 assert.equal(f.calls.put.length,1);
});

test('an unclassified rejection after invoking PUT preserves its uncertain object without replaying',async t=>{
 const {configureCosUploadSafety}=require('./collab-service.cjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'xz-cos-unknown-transport-'));
 t.after(()=>{configureCosUploadSafety(null);return fs.rm(root,{recursive:true,force:true});});
 configureCosUploadSafety({directory:root,accountForToken:()=> 'owner-fixture'});
 const f=await fixture(t);
 await assert.rejects(f.upload({putObject:async(address,init)=>{
  f.calls.put.push({address,init});
  throw Error('fixture lost its response object');
 }}),{code:'COS_UPLOAD_RESULT_UNKNOWN'});
 assert.equal(f.calls.put.length,1);
 assert.equal(f.calls.sign.length,1);
 assert.match(await fs.readFile(path.join(root,'cos-unconfirmed-uploads.json'),'utf8'),/[a-f0-9]{64}/);
});
