const {pathToFileURL}=require('node:url');
const {randomUUID}=require('node:crypto');

const active=new Map();
function askAgent(text,signal,model,images,onText){
 return new Promise((resolve,reject)=>{
  const id=randomUUID();
  function finish(error,answer){
   active.delete(id);signal?.removeEventListener('abort',cancel);
   if(error)reject(error);else{onText?.(answer);resolve(answer);}
  }
  const cancel=()=>{process.send?.({type:'cancel-model',id});finish(signal.reason||Error('请求已取消'));};
  if(signal?.aborted){reject(signal.reason);return;}
  if(!process.connected){reject(Error('行舟剪辑连接已关闭'));return;}
  active.set(id,finish);signal?.addEventListener('abort',cancel,{once:true});
  process.send({type:'model',id,text,images,model},error=>{if(error)finish(error);});
 });
}

const ready=(async()=>{
 const entry=pathToFileURL(process.argv[2]);
 const {startStudio,VERSION}=await import(entry.href);
 const studio=await startStudio({port:0,advertise:false,stays:true,indexMedia:false,askAgent,openBrowser:()=>{},openPath:()=>{}});
 process.send?.({type:'ready',version:VERSION,origin:studio.origin,filmOrigin:studio.filmOrigin||studio.pagesOrigin,
  pluginOrigin:studio.pluginOrigin,key:studio.key});
 return {studio,entry};
})();
let stopping;
function stop(){
 stopping??=(async()=>{
  for(const finish of active.values())finish(Error('剪辑工作区已关闭'));
  const session=await ready.catch(()=>null);
  await session?.studio.close();
  if(session){
   const host=await import(new URL('../../src/host.mjs',session.entry)).catch(()=>null);
   await host?.closeBrowsers?.();
  }
 })().then(()=>process.exit(0),()=>process.exit(1));
}
process.on('message',message=>{
 if(message?.type==='close')stop();
 if(message?.type==='model-response')active.get(message.id)?.(message.error?Object.assign(Error(message.error),{code:'no-agent'}):null,message.text);
});
process.once('disconnect',stop);
ready.catch(error=>{
 if(process.connected)process.send({type:'failed',message:String(error.message).slice(0,200)},()=>process.exit(1));
 else process.exit(1);
});
