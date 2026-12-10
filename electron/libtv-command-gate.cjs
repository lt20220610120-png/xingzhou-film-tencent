// Keep short reads and downloads available while official --run processes
// wait for their remote jobs to finish.
function createLibTVCommandGate({spacing=140, maxIO=4, maxTransfers=2, maxLaunching=2}={}){
 const waiting=[],starting=new Set();
 let io=0,transfers=0,nextStart=0,timer,preferVerification=true;
 function eligible(item){
  return item.kind==='launch'?starting.size<maxLaunching:item.kind==='upload'||io<maxIO&&(item.kind!=='transfer'||transfers<maxTransfers);
 }
 function pump(){
  clearTimeout(timer);timer=undefined;
  // Alternate startup checks and ordinary commands when both are waiting.
  let index=waiting.findIndex(item=>(item.kind==='verify')===preferVerification&&eligible(item));
  if(index<0)index=waiting.findIndex(eligible);
  if(index<0)return;
  const pause=nextStart-Date.now();
  if(pause>0){timer=setTimeout(pump,pause);return;}
  const [item]=waiting.splice(index,1);
  item.signal?.removeEventListener('abort',item.abort);
  if(item.signal?.aborted){item.reject(item.signal.reason);pump();return;}
  nextStart=Date.now()+spacing;
  preferVerification=item.kind!=='verify';
  if(item.kind==='launch')starting.add(item);
  else if(item.kind!=='upload'){io++;if(item.kind==='transfer')transfers++;}
  item.resolve(()=>{
   if(item.kind==='launch')starting.delete(item);
   else if(item.kind!=='upload'){io--;if(item.kind==='transfer')transfers--;}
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
   for(const item of starting)if(item.key===key){
    starting.delete(item);
    pump();
    break;
   }
  }
 };
}
module.exports={createLibTVCommandGate};
