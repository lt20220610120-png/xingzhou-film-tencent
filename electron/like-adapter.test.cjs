const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const {webcrypto}=require('node:crypto');

// In the fixture browser, only the three pinned public modules are supplied.
const source=fs.readFileSync(path.join(__dirname,'../browser-extension/like-connector/main.js'),'utf8')
 .replace('import(SITE+source)','fixtureImport(source)');
const origin='https://www.ustori.com',projectId='a'.repeat(24),canvasId='fixture-canvas';
const workbenchPath='/api/projects/'+projectId+'/workbench';
function fixture({nativeSave=false,saveLag=0}={}){
 const ref=value=>({__v_isRef:true,value});
 const projectUrl=origin+'/projects/'+projectId;
 const selected=ref(''),nodes=ref([]),edges=ref([]),account=ref({id:'fixture-account'}),readonly=ref(false);
 const model=(value,label,max)=>({value,label,t2v:'text',reference:'ref',api_controls:{text:true,ref:true},
  args:{aspect_ratio:{options:['16:9']},resolution:{options:['720p']},duration:{type:'number',min:4,max,step:1}},
  hubProfile:{references:{images:{supported:true,max:4},audios:{supported:false},videos:{supported:false}}}});
 const rows=ref([model('std','Seedance 2.5',30),model('flash','Seedance 2.5 flash',27)]);
 const select={type:{name:'ElSelect'},props:{modelValue:canvasId},setupState:{selectedLabel:'隔离测试画布'}};
 const toolbar={props:{class:'wb-snapshot-select'},component:select};
 const location={origin,pathname:'/projects/'+projectId,href:projectUrl};
 const script={src:origin+'/static/main-BbiT6Ux-.js'};
 const requests=[];
 let saved={nodes:[],edges:[]};
 let invalidWire=false;
 const graph={nodes,edges,selectedNodeId:selected};
 const contexts={app:{projectId:ref(projectId),isReadonly:readonly},graph,models:{videoModels:rows},
  'shared-node-content':{persistGraph(){
   const snapshot=structuredClone({nodes:nodes.value,edges:edges.value});
   if(!saveLag)saved=snapshot;
   else for(let tick=0;tick<saveLag;tick++)snapshots.push(tick===saveLag-1?snapshot:null);
  }},
  'canvas-menus':{handleAddNodeFromPane(){nodes.value.push({id:'original-node',type:'video',data:{}});}},
  generation:{async generateNodeContent(){
   const node=nodes.value.find(x=>x.id===selected.value);
   if(nativeSave)await window.fetch(workbenchPath+'/snapshot',{method:'POST',
    body:JSON.stringify({snapshot_id:canvasId,create_new:false,content:{nodes:nodes.value,edges:edges.value}})});
   return window.fetch(workbenchPath+'/video/generate',{method:'POST',
    body:JSON.stringify({node_id:invalidWire?'unrelated-node':node.id,snapshot_id:canvasId,use_api_name:node.data.model,
     is_edit:false,params:node.data.params})});
  }}};
 const wb={type:{__name:'Workbench'},get props(){return {currentUserId:account.value.id};},
  provides:Object.fromEntries(Object.entries(contexts).map(([name,value])=>[Symbol('workbench-'+name+'-context'),value])),
  subTree:{children:[toolbar]}};
 const snapshots=[];
 const modules={
  '/static/main-BbiT6Ux-.js':{a:()=>({user:account,userProfileLoadCompleted:ref(true),async fetchUser(){}}),W(){}},
  '/static/likecanvas-CqOnRegi.js':{w:{authHeaders:()=>({Authorization:'fixture browser session'}),
   getSnapshot:async()=>Response.json({success:false,error:'snapshot_not_found'},{status:404})}},
  '/static/videoModelDefaults-CRu_bqDq.js':{m:row=>row,v:(params,key)=>params[key]}
 };
 const window={async fetch(url,init){
  if(url===workbenchPath+'/snapshot/'+canvasId){
   assert.equal(init.headers.Authorization,'fixture browser session');
   saved=snapshots.shift()||saved;
   return Response.json({success:true,data:{_id:canvasId,content:saved}});
  }
  if(url===workbenchPath+'/video/task/original-task'){
   assert.equal(init.headers.Authorization,'fixture browser session');
   return Response.json({success:true,data:{status:'completed',result:{videos:['https://cdn.example/result.mp4']}}});
  }
  requests.push([url,JSON.parse(init.body)]);return Response.json({success:true,data:{task_id:'original-task'}});
 }};
 window.top=window;
 const run=vm.runInNewContext(source+';ustoriWorkbench',{window,location,document:{
  querySelector:()=>({__vue_app__:{_container:{_vnode:{component:wb}}}}),querySelectorAll:()=>[script]},
  fixtureImport:async name=>modules[name],crypto:webcrypto,TextEncoder,Uint8Array,URL,AbortSignal,Response,
  setTimeout:saveLag?fn=>setTimeout(fn,1):setTimeout});
 const command=async()=>{
  const result=await run('inspect');
  return {projectId,projectUrl,canvasId,accountId:result.value.accountId,modelId:'flash',seconds:13,resolution:'720p',
   aspectRatio:'16:9',references:[],marker:'durable-fixture-marker',commandId:'fake-command',deadline:Date.now()+5000,prompt:'Fixture'};
 };
 return {wb,toolbar,select,run,command,requests,script,account,readonly,location,rows,saved:()=>saved,badWire:()=>{invalidWire=true;}};
}
test('UStori verifies the dedicated canvas selector and exposes independent per-second model options',async()=>{
 const f=fixture();
 f.wb.subTree.children.unshift({component:{type:{name:'ElSelect'},props:{modelValue:'unrelated'}}});
 const result=(await f.run('inspect')).value;
 assert.equal(result.canvasId,canvasId);
 assert.equal(result.models.length,2);
 assert.ok(result.models.every(model=>model.durationByResolution['720p'].includes(7)&&model.durationByResolution['720p'].includes(13)));
 assert.equal(result.models.find(model=>model.id==='flash').allowedSeconds.at(-1),27);
 assert.equal(result.models.find(model=>model.id==='std').allowedSeconds.at(-1),30);
 f.rows.value=f.rows.value.slice(0,1);
 assert.equal((await f.run('inspect')).value.models.length,1);
});
test('UStori waits for the deferred server save and permits its native pre-submit snapshot write',async()=>{
 const f=fixture({nativeSave:true,saveLag:18}),command=await f.command();
 const prepared=await f.run('prepareNode',command,[]);
 assert.equal(prepared.value,'original-node');
 const click=await f.run('click',command,{nodeId:prepared.value});
 assert.equal(click.value.providerTaskId,'original-task');
 assert.equal(f.requests.length,2);
 assert.equal(f.requests[1][0],workbenchPath+'/video/generate');
 assert.equal(f.requests[1][1].operation_id,undefined);
});
test('UStori refuses expired account, other canvas, readonly, list page, and changed frontend revision',async()=>{
 const f=fixture(),command=await f.command(),validate=()=>f.run('validate',command);
 assert.equal((await validate()).ok,true);
 f.readonly.value=true;assert.equal((await validate()).ok,false);f.readonly.value=false;
 f.select.props.modelValue='new-canvas';assert.equal((await validate()).ok,false);f.select.props.modelValue=canvasId;
 f.account.value.id='other-account';assert.equal((await validate()).ok,false);
 f.script.src=origin+'/static/updated.js';assert.equal((await f.run('inspect')).value.ready,false);
 f.location.pathname='/all-projects';
 assert.match((await f.run('inspect')).value.error,/列表/);
 assert.equal(f.requests.length,0);
});
test('UStori checks the actual outgoing node and parameters and only recovers an original node',async()=>{
 const f=fixture(),command=await f.command();
 const prepared=await f.run('prepareNode',command,[]);
 assert.equal(prepared.value,'original-node');
 const detail={nodeId:prepared.value};
 assert.equal((await f.run('validateNode',command,detail)).ok,true);
 const click=await f.run('click',command,detail);
 assert.equal(click.value.providerTaskId,'original-task');
 assert.equal(f.requests.length,1);
 assert.equal(f.requests[0][1].params.duration,13);
 const wrong=await f.run('recover',{...command,nodeId:'unrelated-node'});
 assert.equal(wrong.value.status,'reconciliation-required');
 const result=await f.run('recover',{...command,nodeId:detail.nodeId,providerTaskId:'original-task'});
 assert.equal(result.value.status,'succeeded');
 assert.equal(f.requests.length,1);
});
test('UStori blocks mutated wire packets before dispatch',async()=>{
 const f=fixture(),command=await f.command();
 const prepared=await f.run('prepareNode',command,[]);
 assert.equal(prepared.ok,true);
 f.badWire();
 assert.equal((await f.run('click',command,{nodeId:prepared.value})).ok,false);
 assert.equal(f.requests.length,0);
});
