// Keep short reads and downloads available while official --run processes
// wait for their remote jobs to finish.
function createLibTVCommandGate({spacing=140, maxIO=4, maxTransfers=2, maxLaunching=2, maxRunning=6}={}){
 const waiting=[],running=new Set();
 let io=0,transfers=0,launching=0,nextStart=0,timer;
 function pump(){
  clearTimeout(timer);timer=undefined;
  const index=waiting.findIndex(item=>item.kind==='launch'
   ? launching<maxLaunching&&running.size<maxRunning
   : io<maxIO&&(item.kind!=='transfer'||transfers<maxTransfers));
  if(index<0)return;
  const pause=nextStart-Date.now();
  if(pause>0){timer=setTimeout(pump,pause);return;}
  const [item]=waiting.splice(index,1);
  item.signal?.removeEventListener('abort',item.abort);
  if(item.signal?.aborted){item.reject(item.signal.reason);pump();return;}
  nextStart=Date.now()+spacing;
  if(item.kind==='launch'){launching++;running.add(item);}
  else{io++;if(item.kind==='transfer')transfers++;}
  item.resolve(()=>{
   if(item.kind==='launch'){if(!item.accepted)launching--;running.delete(item);}
   else{io--;if(item.kind==='transfer')transfers--;}
   pump();
  });
  pump();
 }
 return {
  async run(kind,key,signal,work){
   signal?.throwIfAborted();
   const release=await new Promise((resolve,reject)=>{
    const item={kind,key,signal,resolve,reject,abort:()=>{
     const index=waiting.indexOf(item);
     if(index!==-1)waiting.splice(index,1);
     reject(signal.reason);pump();
    }};
    waiting.push(item);
    signal?.addEventListener('abort',item.abort,{once:true});pump();
   });
   try{signal?.throwIfAborted();return await work();}finally{release();}
  },
  acknowledge(key){
   for(const item of running)if(!item.accepted&&item.key===key){item.accepted=true;launching--;}
   pump();
  }
 };
}
module.exports={createLibTVCommandGate};
