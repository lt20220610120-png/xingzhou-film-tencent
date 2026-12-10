const fs=require('node:fs');
const path=require('node:path');
const {isKnownLibTVNetworkCode}=require('./libtv-network-error.cjs');

const types=new Set(['image','audio','video']);
const routes=new Set(['direct','custom-proxy','system-proxy']);
const uploadCodes=new Set([
 'LIBTV_AUTH','UPLOAD_FILE_TOO_LARGE','UPLOAD_RECEIPT_UNKNOWN','UPLOAD_RESULT_UNKNOWN','UPLOAD_FAILED',
 'REFERENCE_UNREADABLE','REFERENCE_INVALID_IMAGE','REFERENCE_NODE_MISSING','LIBTV_UPLOAD_LIMIT','LIBTV_REFERENCE_UPLOAD_UNKNOWN',
]);
const boundedInteger=(value,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(value)&&value>=0&&value<=max;
const uploadErrorCode=value=>typeof value==='string'&&(uploadCodes.has(value)||isKnownLibTVNetworkCode(value))?value:undefined;

function uploadDiagnosticRow(value){
 if(!types.has(value?.kind))return null;
 const row={kind:value.kind};
 for(const name of ['originalBytes','pendingBytes','queuedMs','executionMs']){
  if(boundedInteger(value[name]))row[name]=value[name];
 }
 if([1,2,3].includes(value.attempt))row.attempt=value.attempt;
 for(const name of ['reused','slimmed'])if(typeof value[name]==='boolean')row[name]=value[name];
 const errorCode=uploadErrorCode(value.errorCode);
 if(errorCode)row.errorCode=errorCode;
 if(routes.has(value.routeMode))row.routeMode=value.routeMode;
 return row;
}

function createLibTVUploadDiagnostics(directory,{maxBytes=1024*1024}={}){
 const current=path.join(directory,'libtv-upload.ndjson');
 const previous=path.join(directory,'libtv-upload.1.ndjson');
 function append(value){
  const line=JSON.stringify(value)+'\n';
  const bytes=Buffer.byteLength(line);
  if(bytes>maxBytes)return;
  try{
   fs.mkdirSync(directory,{recursive:true,mode:0o700});
   const currentSize=fs.statSync(current,{throwIfNoEntry:false})?.size||0;
   if(currentSize+bytes>maxBytes){
    fs.rmSync(previous,{force:true});
    fs.renameSync(current,previous);
   }
   fs.appendFileSync(current,line,{mode:0o600});
  }catch{/* Diagnostics never change an upload result. */}
 }
 return {
  recordAttempt(value){const row=uploadDiagnosticRow(value);if(row)append(row);},
  recordSummary(values){
   const references=Array.isArray(values)?values.slice(0,256).map(uploadDiagnosticRow).filter(Boolean):[];
   if(references.length)append({references});
  },
 };
}
module.exports={createLibTVUploadDiagnostics,uploadErrorCode,boundedInteger};
