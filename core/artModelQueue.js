import {taskPriority} from './taskPriority.js';
// All stages in this renderer share one request budget, including manual retries.
// Five background slots leave room for one deliberate human request (six total).
const queues=new WeakMap();
export function getArtModelQueue(api){
 if(queues.has(api))return queues.get(api);
 let active=0,automatic=0,timer;const pending=[],listeners=new Set(),lanes=new Map();
 const emit=()=>listeners.forEach(fn=>fn());
 const pump=()=>{
  clearTimeout(timer);
  for(let index=pending.length-1;index>=0;index--)if(pending[index].stopped()){
   pending.splice(index,1)[0].reject(Error('任务已停止'));
  }
  while(active<6){
   const now=Date.now();
   let index=pending.findIndex(row=>row.manual&&row.readyAt()<=now);
   if(index<0&&automatic<5){
    let best=-Infinity;
    for(let n=0;n<pending.length;n++)if(!pending[n].manual&&pending[n].readyAt()<=now){const score=taskPriority(pending[n].priority,pending[n].queuedAt);if(score>best){best=score;index=n;}}
   }
   if(index<0)break;
   const row=pending.splice(index,1)[0];row.onDispatch?.();active++;if(!row.manual)automatic++;
   Promise.resolve().then(()=>{if(row.stopped())throw Error('任务已停止');return row.call();}).then(row.resolve,row.reject).finally(()=>{active--;if(!row.manual)automatic--;pump();emit();});
  }
  if(active<6){
   const next=pending.reduce((due,row)=>row.manual||automatic<5?Math.min(due,row.readyAt()):due,Infinity);
   if(Number.isFinite(next))timer=setTimeout(pump,Math.min(2147483647,Math.max(0,next-Date.now())));
  }
  emit();
 };
 const queue={status:()=>({active,queued:pending.length,limit:6}),subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)},run(call,{manual=false,job,isStopped,priority=job?.priority||0,readyAt=()=>0,onDispatch}={}){
  return new Promise((resolve,reject)=>{pending.push({call,manual,resolve,reject,priority,readyAt,onDispatch,queuedAt:Date.now(),stopped:()=>Boolean(job?.cancelled||isStopped?.())});pump();});
 },notify:pump,lane(key){
  if(!lanes.has(key))lanes.set(key,{cooldownUntil:0,nextRetryAt:0});
  return lanes.get(key);
 }};queues.set(api,queue);return queue;
}
// Transport recovery is per request. Format correction remains with the stage
// that can validate and explain the returned content.
const retryDelays=[2000,4000,8000,16000];
const retryableStatus=new Set([408,429,500,502,503,504]);
const retryableTransport=new Set(['ECONNRESET','EPIPE','ETIMEDOUT','EAI_AGAIN','ENETDOWN','ENETUNREACH','EHOSTUNREACH','ECONNABORTED',
 'UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','NETWORK_CHANGED',
 'STREAM_INCOMPLETE','REQUEST_TIMEOUT','ART_BACKGROUND_TIMEOUT','ART_ANALYSIS_TIMEOUT','WEB_TIMEOUT','TimeoutError']);
const incompleteCodes=new Set(['OUTPUT_TRUNCATED','STREAM_INCOMPLETE','STREAM_MALFORMED','ART_MODEL_FORMAT']);
const jobControllers=new WeakMap();
export function artModelSignal(job){
 if(!job)return undefined;
 if(!jobControllers.has(job))jobControllers.set(job,new AbortController());
 return jobControllers.get(job).signal;
}
export function cancelArtModelJob(api,job){
 job.cancelled=true;
 job.wakeRetry?.();
 artModelSignal(job);
 jobControllers.get(job).abort();
 getArtModelQueue(api).notify();
}

function retryKey(payload){
 try{return new URL(payload.endpoint).origin;}
 catch{return payload.provider||payload.profileId||'text';}
}

export async function requestArtModel(api,payload,options={}){
 const queue=getArtModelQueue(api),lane=queue.lane(retryKey(payload));
 const {job}=options,signals=[artModelSignal(job),options.signal].filter(Boolean);
 const signal=signals.length>1?AbortSignal.any(signals):signals[0];
 const stopped=()=>signal?.aborted||job?.cancelled||options.isStopped?.();
 const stoppedError=()=>Object.assign(Error('任务已停止'),{code:'STOPPED'});
 const key=Symbol(payload.taskId);
 const retryOwner=job?.retryOwner||job;
 let notified=false,ready=0;
 const cancel=()=>queue.notify();
 signal?.addEventListener('abort',cancel,{once:true});
 try{
  for(let retry=0; ; retry++){
   if(stopped())throw stoppedError();
   try{
    return await queue.run(async()=>{
     options.onStart?.();
     let timer,finished=false;
     if((options.onProgress||retryOwner?.onModelRetry)&&api.aiTaskStatus){
      let reading=false,lastNativeRetry=0;
      timer=setInterval(async()=>{
       if(reading)return;reading=true;
       try{
        const status=await api.aiTaskStatus({taskId:payload.taskId});
        if(finished||!status)return;
        options.onProgress?.(status);
        if(status.phase==='rate-wait'&&status.retryAttempt>lastNativeRetry){
         lastNativeRetry=status.retryAttempt;notified=true;
         retryOwner?.onModelRetry?.({attempt:retry+lastNativeRetry,maxAttempts:retryDelays.length,httpStatus:429},key);
        }
       }catch{/* Progress is advisory. */}finally{reading=false;}
      },1200);
     }
     const cancelRequest=()=>{if(payload.taskId)Promise.resolve().then(()=>api.cancelAiTask?.({taskId:payload.taskId})).catch(()=>{});};
     signal?.addEventListener('abort',cancelRequest,{once:true});
     try{
      if(stopped())throw stoppedError();
      const reply=await api.aiChat({...payload,artAnalysis:true,artAdmissionRetryBudget:retryDelays.length-retry});
      if(stopped())throw stoppedError();
      if(reply?.ok===false){
       const error=artModelFailure(reply,payload);
       if(error.retryable)throw error;
      }
      return reply;
     }finally{finished=true;clearInterval(timer);signal?.removeEventListener('abort',cancelRequest);}
    },{...options,isStopped:stopped,readyAt:()=>Math.max(ready,lane.cooldownUntil,retry?lane.nextRetryAt:0),
     onDispatch:retry?()=>{lane.nextRetryAt=Date.now()+600;}:undefined});
   }catch(cause){
    if(stopped())throw stoppedError();
    const error=artModelFailure(cause,payload);
    if(!error.retryable)throw error;
    retry+=error.artAdmissionRetries;
    lane.cooldownUntil=Math.max(lane.cooldownUntil,Date.now()+error.retryAfterMs);
    if(retry>=retryDelays.length)throw Object.assign(error,{temporary:false,message:`${error.message}（${retryDelays.length} 次自动重试后仍失败）`});
    const now=Date.now();
    ready=now+retryDelays[retry]+Math.floor(Math.random()*450);
    notified=true;
    retryOwner?.onModelRetry?.({attempt:retry+1,maxAttempts:retryDelays.length,httpStatus:error.httpStatus},key);
   }
  }
 }finally{signal?.removeEventListener('abort',cancel);if(notified)retryOwner?.onModelRetry?.(null,key);}
}

export function artModelFailure(cause,profile){
 if(cause?.modelFailure)return cause;
 const httpStatus=Number(cause?.httpStatus||cause?.status);
 const code=cause?.code;
 const transportCode=cause?.transportCode||cause?.cause?.code||code||cause?.name;
 let detail=String(cause?.error||cause?.message||cause||'模型请求失败').replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/,'');
 if(profile?.apiKey)detail=detail.replaceAll(profile.apiKey,'[已隐藏]');
 if(cause?.transportCode&&/^[A-Z_0-9]+$/.test(transportCode)&&!detail.includes(transportCode))detail+=`（${transportCode}）`;
 const stopped=code==='STOPPED'||cause?.name==='AbortError';
 const retryable=!stopped&&transportCode!=='ECONNREFUSED'&&(httpStatus?retryableStatus.has(httpStatus):retryableTransport.has(transportCode)||retryableTransport.has(code)||
  (!code||code==='FAILED')&&(!transportCode||['FAILED','TypeError','Error'].includes(transportCode))&&/^(?:fetch failed|network error|(?:模型)?连接暂时失败|网络连接中断|模型响应超时)$/i.test(detail));
 const temporary=!httpStatus&&!stopped&&(incompleteCodes.has(code)||!code&&/截断|回包中断/.test(detail));
 const retryAfterMs=Number(cause?.retryAfterMs),admission=Number(cause?.artAdmissionRetries);
 return Object.assign(Error((httpStatus?'HTTP '+httpStatus+' · ':'')+detail),{code,httpStatus:httpStatus||undefined,modelFailure:true,temporary,
  retryable,artAdmissionRetries:Number.isInteger(admission)&&admission>0&&admission<=2?admission:0,retryAfterMs:Number.isFinite(retryAfterMs)&&retryAfterMs>0?retryAfterMs:0,partialText:cause?.partialText||''});
}
export function readArtModelOutput(reply,profile){
 if(reply?.ok===false)throw artModelFailure(reply,profile);
 return typeof reply==='string'?reply:typeof reply?.output==='string'?reply.output:'';
}
