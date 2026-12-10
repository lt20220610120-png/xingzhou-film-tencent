const {boundedInteger,uploadErrorCode}=require('./libtv-upload-diagnostics.cjs');

const operationPattern=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const stages=new Set(['checking','uploading','creating','waiting-send','submitting']);

function libtvPreparationProgress(value){
 if(!stages.has(value?.stage))return null;
 const message={stage:value.stage};
 if(value.stage!=='uploading')return message;
 const {completed,total,reused,pendingBytes,attempt,elapsedMs,waitingReuse}=value;
 if(boundedInteger(total,256)&&boundedInteger(completed,total)){
  Object.assign(message,{completed,total});
  if(boundedInteger(reused,completed))message.reused=reused;
 }
 if(boundedInteger(pendingBytes,64*1024**3))message.pendingBytes=pendingBytes;
 if([1,2,3].includes(attempt))message.attempt=attempt;
 if(boundedInteger(elapsedMs,60*60_000))message.elapsedMs=elapsedMs;
 if(typeof waitingReuse==='boolean')message.waitingReuse=waitingReuse;
 const errorCode=uploadErrorCode(value.errorCode);
 if(errorCode)message.errorCode=errorCode;
 return message;
}

function createLibTVProgressOperations(){
 const active=new Map();
 return {
  start(operationId,sender,identitySignal){
   if(typeof operationId!=='string'||!operationPattern.test(operationId)||active.has(operationId))throw Error('LibTV 准备编号无效，请重新操作');
   const controller=new AbortController();
   const signal=identitySignal?AbortSignal.any([controller.signal,identitySignal]):controller.signal;
   const entry={sender,controller,signal,cancellable:true};
   const report=value=>{
    if(signal.aborted||sender.isDestroyed()||active.get(operationId)!==entry)return;
    const progress=libtvPreparationProgress(value);
    if(!progress)return;
    const message={operationId,cancellable:entry.cancellable,...progress};
    try{sender.send('libtv-preparation-progress',message);}catch{/* Sender closed between check and send. */}
   };
   active.set(operationId,entry);
   return {
    signal,report,
    commit(){entry.cancellable=false;report({stage:'submitting'});},
    finish(){if(active.get(operationId)===entry)active.delete(operationId);},
   };
  },
  cancel(operationId,sender){
   const entry=active.get(operationId);
   if(!entry?.cancellable||entry.sender!==sender||entry.signal.aborted)return false;
   entry.controller.abort(Error('已取消 LibTV 生成准备，未提交生成'));
   return true;
  },
 };
}
module.exports={createLibTVProgressOperations,libtvPreparationProgress};
