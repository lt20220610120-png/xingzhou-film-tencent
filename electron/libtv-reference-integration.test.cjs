const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {createLibTVService}=require('./libtv-service.cjs');
const {createGenerationJobs}=require('./generation-jobs.cjs');
const {setTimeout:pause}=require('node:timers/promises');
const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
const owner='isolated-241',ownerKey=crypto.createHash('sha256').update(owner).digest('hex').slice(0,32);

function fixture(t,{reuseAcrossShots=true}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-ref-integration-'));
 const account=path.join(root,'accounts',ownerKey);
 fs.mkdirSync(account,{recursive:true});fs.writeFileSync(path.join(account,'credentials.enc'),'{}');
 const refs=new Map(),generated=new Map(),uploads=[],created=[],starts=[],services=[];
 let onUpload,onRead,onCreate,identity='source-person',space=1,serial=0;
 const service=()=>{
  const c=createLibTVService({root,safeStorage,reuseAcrossShots,uploadRetryDelays:[1,2],ensureBinary:async()=>'/isolated-cli',
   readReference:()=>Buffer.from('a'),
   runCLI:async(args,context)=>{
    if(args[0]==='account')return {user:{uuid:identity},activeAccount:{accountId:space},teamId:space};
    if(args[0]==='model'&&args[1]==='search')return {matches:[{modelKey:'model',modelName:'模型'}]};
    if(args[0]==='model')return {modelKey:'model',modelName:'模型',schema:{properties:{modeType:{items:{mixed2video:[0,16]}},duration:{enum:[5]},ratio:{enum:['16:9']}}}};
    if(args[0]==='project')return {projectUuid:'canvas'};
    if(args[0]==='upload'){
     const file=args.at(-1),kind=args[args.indexOf('-t')+1],bytes=fs.readFileSync(file);
     uploads.push({file,kind,bytes,alias:args[1]});
     const handled=await onUpload?.(args,context);
     if(handled)return handled;
     const nodeKey='ref-'+(++serial);
     refs.set(nodeKey,{nodeKey,nodeType:kind});
     return {nodeKey};
    }
    if(args.includes('--run')){starts.push(args);throw Error('mock paid command must not run');}
    if(args[1]==='create'){
     const nodeKey='gen-'+(++serial),nodeName=args[2],left=args.filter((_,i)=>args[i-1]==='--left');
     created.push({nodeKey,nodeName,left,prompt:args[args.indexOf('--prompt')+1]});
     generated.set(nodeName,{nodeKey,nodeType:'video',nodeName,data:{params:{}}});
     await onCreate?.();
     return {nodeKey};
    }
    if(args[1].startsWith('ref-'))return await onRead?.(args[1])||refs.get(args[1]);
    return generated.get(args[1])||[...generated.values()].find(row=>row.nodeKey===args[1]);
   }
  });
  services.push(c);return c;
 };
 t.after(async()=>{await Promise.allSettled(services.map(c=>c.close()));fs.rmSync(root,{force:true,recursive:true});});
 function file(name,contents,kind='image'){
  const filePath=path.join(root,name);fs.writeFileSync(filePath,contents);
  return {kind,filePath};
 }
 function input(refs,extra={}){return {libtvOwnerKey:ownerKey,provider:'libtv',endpoint:'https://www.liblib.tv',kind:'video',model:'model',prompt:'@image1 @audio1 @image2 @image3',duration:5,references:refs,accountId:owner,referenceAccountId:owner,...extra};}
 return {root,service,uploads,created,starts,refs,file,input,onUpload:fn=>onUpload=fn,onRead:fn=>onRead=fn,onCreate:fn=>onCreate=fn};
}

test('verified mock fan-out uses canonical bytes, preserves reference aliases, and real defaults only reuse unused nodes',async t=>{
 const f=fixture(t),c=f.service();
 const a=f.file('a.png','a'),b=f.file('b.png','b'),voice=f.file('voice.wav','audio','audio');
 const twin=f.file('same-name-is-irrelevant.jpg','a');
 await c.prepare(owner,f.input([a,voice,b,twin]));
 assert.equal(f.uploads.length,4);
 assert.deepEqual(f.created[0].left.map(id=>f.refs.get(id).nodeType),['image','audio','image','image']);
 assert.equal(new Set(f.created[0].left).size,4);
 assert.equal(f.created[0].prompt,'@image1 @audio1 @image2 @image3');
 await c.prepare(owner,f.input([{kind:'image',url:'https://fixture.invalid/new-signature?key=new'}]));
 assert.equal(f.uploads.length,4);
 assert.equal(f.created[1].left[0],f.created[0].left[0]);
 fs.writeFileSync(a.filePath,'changed');
 await c.prepare(owner,f.input([a]));assert.equal(f.uploads.length,5);
 await c.prepare(owner,f.input([a],{libtvAlwaysOriginal:true}));assert.equal(f.uploads.length,6);
 const safe=fixture(t,{reuseAcrossShots:false}),guard=safe.service(),same=safe.file('same.png','same');
 await guard.prepare(owner,safe.input([same]));await guard.prepare(owner,safe.input([same]));
 assert.equal(safe.uploads.length,2);
 assert.notEqual(safe.created[0].left[0],safe.created[1].left[0]);
 assert.equal(f.starts.length+safe.starts.length,0);
});

test('the ninth media failure keeps eight atomic receipts across service restart; ambiguous receipt cannot be reused',async t=>{
 const f=fixture(t,{reuseAcrossShots:false}),c=f.service(),progress=Promise.withResolvers();
 const files=Array.from({length:9},(_,index)=>f.file('sample-'+index+'.png','bytes-'+index));
 f.onUpload(async args=>{
  if(args[1]==='参考-9'){await progress.promise;return {nodeType:'image',result:'missing-receipt'};}
 });
 await assert.rejects(c.prepare(owner,f.input(files,{onLibTVProgress:event=>{if(event.completed===8)progress.resolve();}})),/结果未知/);
 assert.equal(f.uploads.length,9);assert.equal(f.created.length,0);
 f.onUpload(undefined);await c.close();
 await f.service().prepare(owner,f.input(files));assert.equal(f.uploads.length,10);
 assert.equal(f.uploads.at(-1).bytes.toString(),'bytes-8');assert.equal(f.starts.length,0);
});

test('only proven missing original reference heals once; an ambiguous or unrelated response does not remove it',async t=>{
 const f=fixture(t),c=f.service(),source=f.file('asset.png','content');
 await c.prepare(owner,f.input([source]));
 const original=f.created[0].left[0];
 for(const outcome of [{matches:[{nodeType:'image'}]},{code:'HTTP_404',nodeKey:original,projectUuid:'canvas'},
   {code:'NODE_NOT_FOUND',projectUuid:'another',nodeKey:original}]){
  f.onRead(()=>outcome);await assert.rejects(c.prepare(owner,f.input([source])),/保留上传记录/);assert.equal(f.uploads.length,1);
 }
 f.onRead(id=>id===original?{code:'NODE_NOT_FOUND',projectUuid:'canvas',nodeKey:id}:undefined);
 await c.prepare(owner,f.input([source]));
 assert.equal(f.uploads.length,2);assert.notEqual(f.created.at(-1).left[0],original);
});

test('two shots share a transfer with independent cancellation, and lost node-create response retains one original job',async t=>{
 const f=fixture(t),c=f.service(),file=f.file('isolated.wav','byte-identical','audio');
 const entered=Promise.withResolvers(),release=Promise.withResolvers(),joining=Promise.withResolvers();
 f.onUpload(async(_args,ctx)=>{entered.resolve();await release.promise;ctx.signal.throwIfAborted();});
 const a=new AbortController();
 const first=assert.rejects(c.prepare(owner,f.input([file],{signal:a.signal})),/停止/);
 await entered.promise;
 const second=c.prepare(owner,f.input([file],{onLibTVProgress:event=>{if(event.waitingReuse)joining.resolve();}}));
 await joining.promise;a.abort();await first;
 assert.equal(f.uploads.length,1);assert.ok(fs.existsSync(f.uploads[0].file));
 release.resolve();await second;
 assert.equal(f.uploads.length,1);
 const jobs=createGenerationJobs(f.root,{libtvService:c});
 f.onCreate(()=>{throw Object.assign(Error('response dropped'),{code:'LIBTV_NETWORK',networkCode:'FETCH_FAILED'});});
 const pending=await jobs.submit(f.input([file]));
 assert.equal(pending.remoteStatus,'awaiting-confirmation');
 assert.ok(pending.libtvCanvasUrl);assert.ok(pending.libtvNodeLabel);
 assert.equal(f.created.length,2);assert.equal(f.starts.length,0);
 const recovered=await jobs.refresh({id:pending.id,accountId:owner,manual:true});
 assert.equal(recovered.libtvNodeId,f.created[1].nodeKey);assert.equal(f.starts.length,0);
});

test('a failing sibling only cancels that shot, leaving the shared transfer and its temporary file alive',async t=>{
 const f=fixture(t),c=f.service();
 const sound=f.file('shared.wav','audio','audio'),bad=f.file('sibling.png','broken');
 const entered=Promise.withResolvers(),joined=Promise.withResolvers(),release=Promise.withResolvers();
 f.onUpload(async(args,context)=>{
  const bytes=fs.readFileSync(args.at(-1),'utf8');
  if(bytes==='broken'){
   await joined.promise;
   throw Object.assign(Error('authorization'),{code:'LIBTV_AUTH'});
  }
  entered.resolve(args.at(-1));
  await release.promise;
  context.signal.throwIfAborted();
 });
 const first=assert.rejects(c.prepare(owner,f.input([sound,bad])),/@image1.*登录失效/);
 const actual=await entered.promise;
 const second=c.prepare(owner,f.input([sound],{onLibTVProgress:event=>{if(event.waitingReuse)joined.resolve();}}));
 await first;
 assert.equal(fs.existsSync(actual),true);
 release.resolve();
 await second;
 assert.equal(f.uploads.filter(row=>row.kind==='audio').length,1);
 assert.equal(fs.existsSync(actual),false);
 assert.equal(f.starts.length,0);
});
