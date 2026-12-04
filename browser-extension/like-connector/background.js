importScripts('main.js');

const BASE='http://127.0.0.1:18764';
const SITE='https://www.ustori.com';
const activeTabs=new Set();
let polling=false;

void chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});

function officialPage(value){
 try{
  const url=new URL(value);
  return url.origin===SITE&&(/^\/projects\/[a-f0-9]{24}\/?$/.test(url.pathname)||/^\/all-projects\/?$/.test(url.pathname));
 }catch{return false;}
}
async function call(path,body,token){
 const response=await fetch(BASE+path,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',
  ...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 const result=await response.json();
 if(!response.ok)throw Error(result.error||'UStori 本机连接失败');
 return result;
}
const paired=async()=>(await chrome.storage.local.get('token')).token;
async function evaluate(tab,document,action,command,detail){
 const [result]=await chrome.scripting.executeScript({target:{tabId:tab,...(document?{documentIds:[document]}:{frameIds:[0]})},
  world:'MAIN',func:ustoriWorkbench,args:[action,command??null,detail??null]});
 if(!result?.documentId||(document&&result.documentId!==document)||!result.result?.ok)
  throw Error(result?.result?.error||'UStori 网页未通过'+({validate:'账号与型号',assetChunk:'素材读取',upload:'素材上传',prepareNode:'原节点保存',validateNode:'原节点与报价',click:'提交',recover:'原任务读取'}[action]||'画布')+'校验。');
 return {value:result.result.value,document:result.documentId};
}
async function inspect(tab){
 try{
  const {value,document}=await evaluate(tab.id,null,'inspect');
  return {...value,id:tab.id+':'+document,tab:tab.id,document};
 }catch{return null;}
}
async function upload(page,c,ref,token){
 let offset=0;
 do{
  const params=new URLSearchParams({id:c.id,jobId:c.jobId,index:ref.index,offset});
  const response=await fetch(BASE+'/asset?'+params,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(25000)});
  if(!response.ok)throw Error('当前参考素材读取授权已失效');
  const bytes=new Uint8Array(await response.arrayBuffer());
  let binary='';
  for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  const total=Number(response.headers.get('X-Total-Length'));
  const {value}=await evaluate(page.tab,page.document,'assetChunk',c,{reference:ref,offset,total,data:btoa(binary),mime:response.headers.get('Content-Type')});
  if(value.offset<=offset||value.offset>total)throw Error('参考素材读取中断');
  offset=value.offset;
  if(offset===total)break;
 }while(Date.now()<c.deadline);
 return (await evaluate(page.tab,page.document,'upload',c,ref)).value;
}
function resultPacket(result){
 const status={succeeded:'success',queued:'submitted','reconciliation-required':'uncertain'}[result.status]||result.status;
 return {status,nodeId:result.nodeId,taskId:result.providerTaskId,url:result.resultUrl};
}
async function dispatch(page,packet,token){
 if(activeTabs.has(page.tab))return;
 const command={...packet,commandId:packet.id,marker:packet.jobId,modelId:packet.model,seconds:packet.params?.duration,
  resolution:packet.params?.resolution,aspectRatio:packet.params?.aspect_ratio,providerTaskId:packet.taskId};
 const report=(value)=>call('/reply',{id:command.id,...value},token);
 const act=(action,detail)=>evaluate(page.tab,page.document,action,command,detail).then(next=>next.value);
 activeTabs.add(page.tab);
 let nodeId,authorized=false;
 try{
  const latch='ustori-paid:'+command.jobId;
  const receipt=(await chrome.storage.local.get(latch))[latch];
  if(command.op==='taskStatus'||receipt){
   await report({ok:true,result:resultPacket(await act('recover',{
    nodeId:command.nodeId||receipt?.nodeId,providerTaskId:command.providerTaskId||receipt?.providerTaskId,
   }))});
   return;
  }
  await act('validate');
  const attached=[];
  for(const ref of command.references)attached.push(await upload(page,command,ref,token));
  nodeId=await act('prepareNode',attached);
  await call('/node',{id:command.id,jobId:command.jobId,nodeId},token);
  await act('validateNode',{nodeId});
  const approval=await call('/authorize',{id:command.id,jobId:command.jobId,nodeId},token);
  if(!approval.ok)throw Error('UStori 本次未获提交授权');
  authorized=true;
  await chrome.storage.local.set({[latch]:true});
  const click=await act('click',{nodeId});
  if(!click.sent){
   await report({ok:false,uncertain:false,error:'UStori 未发出生成请求，请核对原节点的参数或官网报价。'});
   return;
  }
  // Save the receipt immediately; snapshot/task queries happen independently.
  if(click.providerTaskId)await chrome.storage.local.set({[latch]:{nodeId,providerTaskId:click.providerTaskId}}).catch(()=>{});
  await report({ok:true,result:click.providerTaskId?
   {status:'submitted',nodeId,taskId:click.providerTaskId}:{status:'uncertain',nodeId}});
 }catch(error){
  await report({ok:false,uncertain:authorized||command.op==='taskStatus',error:String(error.message).slice(0,250)}).catch(()=>{});
 }finally{activeTabs.delete(page.tab);}
}
async function poll(){
 if(polling)return;
 polling=true;
 try{
  const token=await paired();
  if(!token)return;
  const tabs=await chrome.tabs.query({url:SITE+'/*'});
  const pages=(await Promise.all(tabs.filter(tab=>officialPage(tab.url)).slice(0,30).map(inspect))).filter(Boolean);
  const response=await call('/poll',{version:3,pages},token);
  await chrome.storage.local.set({lastConnected:Date.now(),lastError:''});
  for(const command of response.commands||[]){
   const page=pages.find(p=>p.id===command.pageId);
   if(page)void dispatch(page,command,token);
  }
 }catch(error){await chrome.storage.local.set({lastError:String(error.message).slice(0,200)});}
 finally{polling=false;}
}
chrome.alarms.create('ustori-reconnect',{periodInMinutes:0.5});
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name==='ustori-reconnect')void poll();});
chrome.tabs.onUpdated.addListener((_id,change)=>{if(change.url||change.status==='complete')void poll();});
chrome.tabs.onRemoved.addListener(()=>void poll());
chrome.runtime.onStartup.addListener(()=>void poll());
chrome.runtime.onInstalled.addListener(()=>void poll());
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
 if(sender.id!==chrome.runtime.id)return;
 if(message.kind==='wake'&&sender.tab&&sender.frameId===0&&officialPage(sender.url)){void poll();return;}
 if(sender.url!==chrome.runtime.getURL('popup.html'))return;
 (async()=>{
  if(message.kind==='pair'){
   const result=await call('/pair',{code:String(message.code||'').trim()});
   await chrome.storage.local.set({token:result.token,lastError:''});
   void poll();
   return {ok:true};
  }
  if(message.kind==='status'){
   const state=await chrome.storage.local.get(['token','lastConnected','lastError']);
   return {paired:!!state.token,lastConnected:state.lastConnected,error:state.lastError};
  }
  throw Error('不支持的连接操作');
 })().then(respond,error=>respond({ok:false,error:String(error.message)}));
 return true;
});
