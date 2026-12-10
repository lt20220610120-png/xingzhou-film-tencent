const {failure}=require('./libtv-network-error.cjs');

const UPLOAD_MATERIAL_MS=30*60_000;
const UPLOAD_PREPARATION_MAX_MS=60*60_000;
const UPLOAD_STARTUP_MS=30_000;
const UPLOAD_BYTES_PER_SECOND=64*1024;
const UPLOAD_MAX_FILE_BYTES=(UPLOAD_MATERIAL_MS-UPLOAD_STARTUP_MS)/1_000*UPLOAD_BYTES_PER_SECOND;
const DEFAULT_RETRY_DELAYS=[3_000,10_000];
const UPLOAD_RECOVERY_MS=45_000;
const minimumAttempt=90_000;
const congestionCodes=new Set([
 'FETCH_FAILED','ECONNRESET','ECONNABORTED','EPIPE','ETIMEDOUT','CONNECT_TIMEOUT',
 'UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_SOCKET',
 'HTTP_408','HTTP_500','HTTP_502','HTTP_503','HTTP_504','PROXY_HTTP_502','PROXY_HTTP_503','PROXY_HTTP_504',
]);

function uploadAttemptBudget(bytes){
 return Math.max(minimumAttempt,UPLOAD_STARTUP_MS+Math.ceil(bytes/UPLOAD_BYTES_PER_SECOND*1_000));
}

function uploadPreparationBudget(uniqueBytes){
 const attempts=uniqueBytes.reduce((sum,bytes)=>sum+Math.min(UPLOAD_MATERIAL_MS,3*uploadAttemptBudget(bytes)+13_000),0);
 // Reserve time for transfer queueing, account and node verification.
 return Math.min(UPLOAD_PREPARATION_MAX_MS,Math.max(240_000,90_000+attempts));
}

function createLibTVUploadDeadline(milliseconds,{setTimer=setTimeout,clearTimer=clearTimeout}={}){
 const controller=new AbortController();
 const timer=setTimer(()=>controller.abort(failure('ETIMEDOUT')),Math.max(0,milliseconds));
 return {signal:controller.signal,dispose:()=>clearTimer(timer)};
}

function waitForUploadRetry(milliseconds,signal,{setTimer,clearTimer}){
 signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
  const done=()=>{signal.removeEventListener('abort',abort);resolve();};
  const abort=()=>{clearTimer(timer);reject(signal.reason);};
  const timer=setTimer(done,Math.max(0,milliseconds));
  signal.addEventListener('abort',abort,{once:true});
 });
}

function notify(callback,event){
 try{callback?.(event);}catch{/* Feedback cannot change the upload result. */}
}

function createLibTVUploadScheduler({
 now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout,random=Math.random,
 retryDelays=DEFAULT_RETRY_DELAYS,spacingMs=140,recoveryMs=UPLOAD_RECOVERY_MS,
}={}){
 const clock={setTimer,clearTimer};
 const queue=[];
 const rateLimits=new Map();
 let active=0,nextStart=0,degradedUntil=0,recoverySuccesses=0,wakeup;

 function recover(time){
  if(time<degradedUntil)return;
  degradedUntil=0;
  recoverySuccesses=0;
 }

 function pump(){
  if(wakeup!==undefined)clearTimer(wakeup);
  wakeup=undefined;
  const time=now();
  recover(time);
  for(const [scope,until] of rateLimits)if(until<=time)rateLimits.delete(scope);
  if(!queue.length)return;
  const capacity=degradedUntil?1:2;
  const index=queue.findIndex(entry=>!rateLimits.has(entry.scope));
  if(index!==-1&&active<capacity&&time>=nextStart){
   const [entry]=queue.splice(index,1);
   entry.signal.removeEventListener('abort',entry.cancel);
   active++;
   nextStart=time+spacingMs;
   entry.resolve(()=>{
    active--;
    pump();
   });
   pump();
   return;
  }
  const opportunities=[];
  if(active<capacity){
   for(const entry of queue)opportunities.push(Math.max(nextStart,rateLimits.get(entry.scope)||0));
  }else if(degradedUntil&&active<2)opportunities.push(degradedUntil);
  const next=Math.min(...opportunities);
  if(Number.isFinite(next))wakeup=setTimer(pump,Math.max(1,next-time));
 }

 function acquire(scope,signal){
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
   const entry={scope,signal,resolve,cancel(){
    const index=queue.indexOf(entry);
    if(index!==-1)queue.splice(index,1);
    reject(signal.reason);
    pump();
   }};
   queue.push(entry);
   signal.addEventListener('abort',entry.cancel,{once:true});
   pump();
  });
 }

 function handleFailure(scope,error){
  const code=error?.networkCode;
  if(code==='HTTP_429'||code==='PROXY_HTTP_429'||error?.status===429){
   const requested=Number(error?.retryAfterMs)||0;
   const until=now()+Math.min(5*60_000,Math.max(10_000,requested));
   rateLimits.set(scope,Math.max(rateLimits.get(scope)||0,until));
   return;
  }
  if(error?.retryable===true&&congestionCodes.has(code)){
   degradedUntil=now()+recoveryMs;
   recoverySuccesses=0;
  }
 }

 function handleSuccess(){
  recover(now());
  if(degradedUntil&&++recoverySuccesses>=2){
   degradedUntil=0;
   recoverySuccesses=0;
  }
 }

 return {
  async run({scope,bytes,signal,onAttempt,onResult,onRetry,upload,maxAttempts=3}){
   if(!Number.isSafeInteger(bytes)||bytes<0||bytes>UPLOAD_MAX_FILE_BYTES){
    const limit=Number((UPLOAD_MAX_FILE_BYTES/(1024*1024)).toFixed(1));
    const volume=Number.isSafeInteger(bytes)&&bytes>=0?Number((bytes/(1024*1024)).toFixed(1)):null;
    throw Object.assign(Error(volume===null?'无法确认 LibTV 参考素材待传体积':('本次待传 '+volume+' MiB，超过 LibTV 单素材上传预算 '+limit+' MiB')),{
     code:'UPLOAD_FILE_TOO_LARGE',uploadBytes:bytes,
    });
   }
   const started=now(),ends=started+UPLOAD_MATERIAL_MS,material=createLibTVUploadDeadline(UPLOAD_MATERIAL_MS,clock);
   const budget=signal?AbortSignal.any([signal,material.signal]):material.signal;
   let retryRoute,attempt=0;
   try{
    const limit=Math.min(3,maxAttempts,retryDelays.length+1);
    for(attempt=1;attempt<=limit;attempt++){
     const queuedAt=now();
     const release=await acquire(scope,budget);
     let attemptTimer,error,routeMode;
     const began=now(),queuedMs=began-queuedAt;
     try{
      budget.throwIfAborted();
      const remainingMs=ends-began;
      const timeoutMs=Math.min(uploadAttemptBudget(bytes),remainingMs);
      attemptTimer=createLibTVUploadDeadline(timeoutMs,clock);
      const attemptSignal=AbortSignal.any([budget,attemptTimer.signal]);
      notify(onAttempt,{attempt,queuedMs,elapsedMs:began-started});
      const result=await upload({
       attempt,signal:attemptSignal,timeoutMs,remainingMs,timeoutSignal:attemptTimer.signal,queuedMs,retryRoute,
       onRoute:value=>{routeMode=value?.source;},
      });
      attemptSignal.throwIfAborted();
      handleSuccess();
      return result;
     }catch(reason){
      error=budget.aborted?budget.reason:attemptTimer?.signal.aborted&&reason?.networkCode!=='ETIMEDOUT'?attemptTimer.signal.reason:reason;
      if(!budget.aborted)handleFailure(scope,error);
     }finally{
      attemptTimer?.dispose();
      notify(onResult,{attempt,queuedMs,elapsedMs:now()-started,executionMs:now()-began,routeMode,
       ...(error?{errorCode:error.networkCode||error.code}:{}),
      });
      release();
     }
     budget.throwIfAborted();
     if(error?.retryable!==true||attempt===limit)throw error;
     retryRoute=error.routeHint;
     const backoffMs=Math.round(retryDelays[attempt-1]*(0.9+0.2*random()));
     notify(onRetry,{attempt:attempt+1,elapsedMs:now()-started,backoffMs,errorCode:error.networkCode});
     await waitForUploadRetry(Math.min(backoffMs,ends-now()),budget,clock);
    }
   }catch(reason){
    const error=signal?.aborted?signal.reason:material.signal.aborted?material.signal.reason:reason;
    if(error instanceof Error){
     error.uploadBytes=bytes;
     error.uploadElapsedMs=now()-started;
     error.uploadAttempt=attempt;
    }
    throw error;
   }finally{
    material.dispose();
   }
  },
 };
}

module.exports={createLibTVUploadScheduler,createLibTVUploadDeadline,uploadAttemptBudget,uploadPreparationBudget,UPLOAD_MAX_FILE_BYTES,UPLOAD_MATERIAL_MS,UPLOAD_PREPARATION_MAX_MS};
