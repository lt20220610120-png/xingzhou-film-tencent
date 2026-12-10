const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createLibTVReferenceCache, createSharedReferenceUploads, referenceNodeState} = require('./libtv-reference-cache.cjs');

function isolated(t) {
 const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xz-libtv-reference-'));
 t.after(() => fs.rmSync(root, {recursive:true,force:true}));
 return root;
}
const owner='a'.repeat(32), identity='space-user-identity';
const material={owner,identity,canvas:'canvas',kind:'image',strategy:'original-v1',digest:'b'.repeat(64),occurrence:0};

test('confirmed reference receipts persist independently, use actual content and isolate all scope components',t=>{
 const root=isolated(t);
 const original=createLibTVReferenceCache(root);
 original.confirm(material,'received');
 const reopened=createLibTVReferenceCache(root);
 assert.equal(reopened.get(material)?.nodeId,'received');
 for(const change of [{owner:'c'.repeat(32)},{identity:'other'},{canvas:'other'},{kind:'audio'},{strategy:'jpeg-q92'},{digest:'c'.repeat(64)},{occurrence:1}]){
  assert.equal(reopened.get({...material,...change}),undefined);
 }
 reopened.markAttached(material,'received');
 assert.equal(createLibTVReferenceCache(root).get(material)?.attached,true);
 assert.equal(reopened.remove(material,'a different node'),false);
 assert.equal(reopened.get(material).nodeId,'received');
 assert.equal(reopened.remove(material,'received'),true);
 assert.equal(createLibTVReferenceCache(root).get(material),undefined);
});

test('the global index expires idle data and caps entries across isolated owners',t=>{
 let time=100;
 const root=isolated(t),other={...material,owner:'c'.repeat(32)};
 const options={now:()=>time,maxRows:2,ttl:1000};
 const cache=createLibTVReferenceCache(root,options);
 cache.confirm(material,'a');time++;
 cache.confirm(other,'b');time++;
 cache.confirm({...other,canvas:'new'},'c');
 assert.equal(cache.get(material),undefined);
 assert.equal(cache.get(other).nodeId,'b');
 time+=1001;
 assert.equal(createLibTVReferenceCache(root,options).get(other),undefined);
});

test('only a structured exact missing-node statement is evidence to discard a cached reference',()=>{
 const exact={code:'NODE_NOT_FOUND',projectUuid:'canvas',nodeKey:'node'};
 assert.equal(referenceNodeState(exact,'canvas','node'),'missing');
 assert.equal(referenceNodeState({...exact,nodeKey:'other'},'canvas','node'),'unknown');
 assert.equal(referenceNodeState({code:'HTTP_404',projectUuid:'canvas',nodeKey:'node'},'canvas','node'),'unknown');
 assert.equal(referenceNodeState({matches:[]},'canvas','node'),'unknown');
 assert.equal(referenceNodeState({nodeType:'image',material:'node'},'canvas','node'),'unknown');
 assert.equal(referenceNodeState({matches:[{nodeKey:'node',nodeType:'image'}]},'canvas','node'),'found');
});

test('a shared upload owns its staged file and survives until its last live waiter leaves',async t=>{
 const root=isolated(t),queue=createSharedReferenceUploads(path.join(root,'shared'));
 const original=path.join(root,'source.wav'),stage=path.join(root,'prepared.wav');
 fs.writeFileSync(original,'audio');fs.copyFileSync(original,stage);
 const first=new AbortController(),second=new AbortController(),entered=Promise.withResolvers(),finish=Promise.withResolvers();
 let physical=0, notifications=0;
 const upload=async({filePath,signal,report})=>{
  physical++;entered.resolve(filePath);await finish.promise;
  signal.throwIfAborted();
  report({attempt:1});
  assert.equal(fs.readFileSync(filePath,'utf8'),'audio');
  return 'reference-node';
 };
 const a=queue.join('same',stage,first.signal,upload,()=>notifications++);
 const actual=await entered.promise;
 const b=queue.join('same','different staged file',second.signal,upload);
 assert.equal(b.shared,true);
 first.abort();
 await assert.rejects(a.result,{name:'AbortError'});
 assert.ok(fs.existsSync(actual));
 finish.resolve();
 assert.equal(await b.result,'reference-node');
 await queue.drain();
 assert.equal(physical,1);assert.equal(notifications,0);
 assert.equal(fs.existsSync(actual),false);
 assert.equal(fs.readFileSync(original,'utf8'),'audio');
});

test('last waiter cancellation aborts the shared attempt and removes its staged file',async t=>{
 const root=isolated(t),queue=createSharedReferenceUploads(path.join(root,'shared'));
 const file=path.join(root,'staged.mp4');fs.writeFileSync(file,'video');
 const entered=Promise.withResolvers(),controller=new AbortController();
 const joined=queue.join('same',file,controller.signal,async({filePath,signal})=>{
  entered.resolve(filePath);
  await require('node:timers/promises').setTimeout(2000,undefined,{signal});
 });
 const actual=await entered.promise;
 controller.abort();
 await assert.rejects(joined.result,{name:'AbortError'});
 await queue.drain();
 assert.equal(fs.existsSync(actual),false);
});
