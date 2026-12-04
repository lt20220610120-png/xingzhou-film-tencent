const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {syncLikeExtension}=require('./like-extension.cjs');
test('UStori extension upgrade keeps the registered directory and pairing files',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-like-upgrade-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 assert.equal(syncLikeExtension(root,{existingOnly:true}),null);
 const folder=syncLikeExtension(root);fs.writeFileSync(path.join(folder,'keep-pairing'),'fixture');fs.writeFileSync(path.join(folder,'main.js'),'old adapter');
 assert.equal(syncLikeExtension(root,{existingOnly:true}),folder);
 assert.match(fs.readFileSync(path.join(folder,'main.js'),'utf8'),/wb-snapshot-select/);assert.equal(fs.readFileSync(path.join(folder,'keep-pairing'),'utf8'),'fixture');
 assert.equal(JSON.parse(fs.readFileSync(path.join(folder,'manifest.json'))).version,'1.2.0');
});
test('background worker uses a persistent single-submit latch and recovers the original document',async()=>{
 const vm=require('node:vm');
 const source=fs.readFileSync(path.join(__dirname,'../browser-extension/like-connector/background.js'),'utf8');
 const values={token:'fixture'};
 const local={async setAccessLevel(){},async get(key){return {[key]:values[key]};},async set(delta){Object.assign(values,delta);}};
 const origin='https://www.ustori.com',project=origin+'/projects/'+'a'.repeat(24);
 const command={id:'cmd',jobId:'job',pageId:'7:fixture-document',op:'submitVideo',references:[],deadline:Date.now()+30000};
 const replies=[],actions=[],authorizations=[];
 async function startWorker(scenario){
  let wake;
  const event={addListener(){}};
  const chrome={storage:{local},alarms:{create(){},onAlarm:event},
   runtime:{id:'fixture',onStartup:{addListener(fn){wake=fn;}},onInstalled:event,onMessage:event},
   tabs:{query:async()=>[{id:7,url:project+'?returnTo=/all-projects?kind=drama#canvas'}],onUpdated:event,onRemoved:event},
   scripting:{async executeScript(options){
    const action=options.args[0];
    actions.push(action);
    if(action!=='inspect')assert.deepEqual(Array.from(options.target.documentIds),['fixture-document']);
    if(action==='recover')assert.equal(options.args[2]?.providerTaskId,'original-task');
    const value=action==='inspect'?{url:project}:action==='prepareNode'?'original-node':
     action==='click'?{sent:true,providerTaskId:'original-task'}:
     action==='recover'?{status:'queued',nodeId:'original-node',providerTaskId:'original-task'}:true;
    return [{documentId:'fixture-document',result:{ok:true,value}}];
   }}};
  const fetch=async(url,options)=>{
   assert.equal(options.headers.Authorization,'Bearer fixture');
   const body=JSON.parse(options.body);
   if(url.endsWith('/poll')){assert.equal(body.version,3);assert.equal(body.pages[0].id,command.pageId);return Response.json({commands:[scenario]});}
   if(url.endsWith('/reply')){replies.push(body);return Response.json({ok:true});}
   if(url.endsWith('/node')||url.endsWith('/authorize')){authorizations.push(body.nodeId);return Response.json({ok:true});}
   assert.fail(url);
  };
  vm.runInNewContext(source,{importScripts(){},ustoriWorkbench(){},chrome,fetch,AbortSignal,Date,URL});
  wake();
  for(let i=0;i<100;i++){
   if(replies.at(-1)?.id===scenario.id)break;
   await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal(replies.at(-1)?.id,scenario.id);
 }
 await startWorker(command);
 await startWorker({...command,id:'after-sleep'});
 await startWorker({...command,id:'original-query',op:'taskStatus'});
 assert.equal(actions.filter(action=>action==='click').length,1);
 assert.equal(actions.filter(action=>action==='recover').length,2);
 assert.deepEqual(authorizations,['original-node','original-node']);
 assert.equal(replies.at(-1).result.nodeId,'original-node');
});
