const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {atomicWriteSync}=require('./atomic-json.cjs');
const {isMediaNetworkError}=require('./media-network.cjs');

const COS_RETRYABLE=new Set([408,429,500,502,503,504]);
const SIGNATURE_EXPIRY_CODES=new Set(['ExpiredToken','RequestExpired']);
const RETRY_DELAYS=[3_000,10_000];
const MAX_ERROR_BODY=8192;
const waitForRetry=(ms,signal)=>delay(ms,undefined,{signal});

function expiry(grant){
 const signedTimes=new URLSearchParams(grant.authorization);
 const limits=[grant.expiresAt];
 for(const field of ['q-sign-time','q-key-time']){
  const signingWindow=signedTimes.get(field);
  if(/^\d{10,};\d{10,}$/.test(signingWindow||''))limits.push(Number(signingWindow.split(';')[1])*1000);
 }
 const valid=limits.filter(value=>Number.isFinite(value)&&value>0);
 return valid.length?Math.min(...valid):null;
}

function failure(code,status){
 const message=code==='COS_UPLOAD_RESULT_UNKNOWN'?'云端上传结果待核对，本地文件已保留。':
  code==='COS_UPLOAD_SIGNATURE_EXPIRED'?'上传签名余量不足，本地文件已保留。':
  code==='COS_UPLOAD_SIGNATURE_INVALID'?'云端返回的上传签名无效，本地文件已保留。':
  code==='COS_UPLOAD_FORBIDDEN'?'云端拒绝了上传权限（403），本地文件已保留。':
  '图片或素材保存到云端失败'+(status?'（'+status+'）':'')+'，本地文件已保留。';
 return Object.assign(new Error(message),{code,...(status?{status}:{})});
}

async function releaseBody(body){
 try{await body?.cancel();}catch{/* Closing a response cannot change its HTTP status. */}
}

async function reportsExpiredSignature(response,signal){
 const type=response.headers?.get('content-type')||'';
 if(!/^(?:text|application)\/(?:xml|[\w.+-]+\+xml)(?:\s*;|$)/i.test(type)){
  await releaseBody(response.body);
  return false;
 }
 const reader=response.body?.getReader();
 if(!reader)return false;
 const readSignal=AbortSignal.any([signal,AbortSignal.timeout(5000)]);
 const close=()=>{void releaseBody(reader);};
 readSignal.addEventListener('abort',close,{once:true});
 if(readSignal.aborted)close();
 try{
  const chunks=[];
  let size=0;
  while(!readSignal.aborted){
   const {value,done}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>MAX_ERROR_BODY)return false;
   chunks.push(value);
  }
  if(readSignal.aborted)return false;
  const xml=Buffer.concat(chunks,size).toString('utf8').trim();
  if(!/^(?:<\?xml [^?]*\?>\s*)?<Error(?:\s[^>]*)?>[\s\S]*<\/Error>$/.test(xml))return false;
  const code=/<Code>\s*([A-Za-z]+)\s*<\/Code>/.exec(xml)?.[1];
  const message=/<Message>([^<]{0,96})<\/Message>/.exec(xml)?.[1].trim();
  return SIGNATURE_EXPIRY_CODES.has(code)||code==='AccessDenied'&&/^Request has expired\.?$/.test(message||'');
 }catch{return false;}
 finally{
  readSignal.removeEventListener('abort',close);
  void releaseBody(reader);
 }
}

function retryDelay(response,attempt){
 const seconds=Number(response?.headers?.get('retry-after'));
 return Math.max(RETRY_DELAYS[attempt],seconds>0?Math.min(30_000,seconds*1000):0);
}

async function sendCosUpload({getSignature,putObject,body,mime,signal,clock=Date.now,wait=waitForRetry,timeoutSignal=AbortSignal.timeout,previous,beforePut}){
 const bytes=body.length??body.size;
 const timeoutMs=Math.min(30*60_000,120_000+Math.ceil(bytes/(128*1024))*1000);
 const reserve=Math.min(60_000,Math.floor(timeoutMs/8));
 const issue=async()=>{
  signal?.throwIfAborted();
  const signed=await getSignature();
  signal?.throwIfAborted();
  const url=typeof signed?.url==='string'&&URL.canParse(signed.url)?new URL(signed.url):null;
  const transport=url?.protocol==='https:'||url?.protocol==='http:'&&url.hostname==='127.0.0.1';
  if(!transport||url.username||url.password||url.hash||typeof signed.objectKey!=='string'||!signed.objectKey||
     typeof signed.authorization!=='string'||!signed.authorization)throw failure('COS_UPLOAD_SIGNATURE_INVALID');
  return {signed,expiresAt:expiry(signed)};
 };
 const hasTime=(expiresAt,backoff=0)=>expiresAt===null||expiresAt-clock()>=reserve+backoff;
 let grant=previous?{signed:previous,expiresAt:expiry(previous)}:await issue();
 if(!previous&&!hasTime(grant.expiresAt))grant=await issue();
 if(!hasTime(grant.expiresAt)||previous&&grant.expiresAt===null)throw failure(previous?'COS_UPLOAD_RESULT_UNKNOWN':'COS_UPLOAD_SIGNATURE_EXPIRED');
 const {signed,expiresAt}=grant;
 let uncertain=Boolean(previous);
 for(let attempt=0;attempt<=RETRY_DELAYS.length;attempt++){
  signal?.throwIfAborted();
  if(!hasTime(expiresAt))throw failure(uncertain?'COS_UPLOAD_RESULT_UNKNOWN':'COS_UPLOAD_SIGNATURE_EXPIRED');
  const timeout=timeoutSignal(timeoutMs);
  const attemptSignal=signal?AbortSignal.any([signal,timeout]):timeout;
  beforePut?.(signed);
  let response;
  try{
   // Signature validity gates starting a request. A stream already accepted by
   // COS can keep sending until its transfer timeout.
   response=await putObject(signed.url,{
    method:'PUT',headers:{Authorization:signed.authorization,'Content-Type':signed.contentType||mime,'Content-Length':String(bytes)},
    body,redirect:'error',signal:attemptSignal,
   });
  }catch(error){
   signal?.throwIfAborted();
   if(!isMediaNetworkError(error)&&!timeout.aborted)throw failure('COS_UPLOAD_RESULT_UNKNOWN');
   uncertain=true;
  }
  signal?.throwIfAborted();
  const status=response?.status;
  if(response?.ok){
   void releaseBody(response.body);
   return signed;
  }
  if(response){
   const expired=status===403&&await reportsExpiredSignature(response,attemptSignal);
   if(status!==403)void releaseBody(response.body);
   signal?.throwIfAborted();
   if(expired)throw failure('COS_UPLOAD_RESULT_UNKNOWN',status);
   if(!COS_RETRYABLE.has(status))throw failure(uncertain?'COS_UPLOAD_RESULT_UNKNOWN':status===403?'COS_UPLOAD_FORBIDDEN':'COS_UPLOAD_FAILED',status);
   uncertain ||= status!==429;
  }
  const code=uncertain?'COS_UPLOAD_RESULT_UNKNOWN':'COS_UPLOAD_FAILED';
  if(attempt===RETRY_DELAYS.length||expiresAt===null)throw failure(code,status);
  const backoff=retryDelay(response,attempt);
  if(!hasTime(expiresAt,backoff))throw failure(code,status);
  try{await wait(backoff,signal);}catch{signal?.throwIfAborted();throw failure(code,status);}
 }
}


function createCosUploadSafety({directory,accountForToken}){
 const file=path.join(directory,'cos-unconfirmed-uploads.json');
 const limit=4096;
 let saved;
 const grants=new Map(),active=new Set();
 const ledgerFailure=()=>Object.assign(new Error('暂时无法保存上传核对记录，本地文件已保留。'),{code:'COS_UPLOAD_LEDGER_UNAVAILABLE'});
 const load=()=>{
  if(saved)return saved;
  try{
   if(fs.statSync(file).size>limit*67+8)throw ledgerFailure();
   const rows=JSON.parse(fs.readFileSync(file,'utf8'));
   if(!Array.isArray(rows)||rows.length>limit||rows.some(row=>typeof row!=='string'||!/^[a-f0-9]{64}$/.test(row)))throw ledgerFailure();
   saved=new Set(rows);
  }catch(error){
   if(error.code!=='ENOENT')throw ledgerFailure();
   saved=new Set();
  }
  return saved;
 };
 const replace=next=>{
  try{atomicWriteSync(file,JSON.stringify([...next]));}catch{throw ledgerFailure();}
  saved=next;
 };
 const clear=key=>{
  const next=new Set(load());
  next.delete(key);
  try{replace(next);grants.delete(key);}catch{/* Keep the marker if clearing it fails. */}
 };
 return async ({token,identity,signal},send)=>{
  const account=accountForToken(token);
  const assertAccount=()=>{
   if(!account||accountForToken(token)!==account){
    throw Object.assign(new Error('账号已切换，素材上传已停止。'),{code:'ACCOUNT_CHANGED',status:401});
   }
  };
  assertAccount();
  const key=createHash('sha256').update(JSON.stringify([account,identity])).digest('hex');
  const previous=grants.get(key);
  if(active.has(key)||load().has(key)&&!previous)throw failure('COS_UPLOAD_RESULT_UNKNOWN');
  active.add(key);
  let started=Boolean(previous);
  try{
   const signed=await send({previous,beforePut:grant=>{
    assertAccount();
    if(started)return;
    const next=new Set(load());
    if(next.size>=limit)throw ledgerFailure();
    next.add(key);
    replace(next);
    grants.set(key,grant);
    started=true;
   }});
   assertAccount();
   if(started)clear(key);
   return signed;
  }catch(error){
   if(started&&!signal?.aborted&&!['COS_UPLOAD_RESULT_UNKNOWN','ACCOUNT_CHANGED'].includes(error.code))clear(key);
   throw error;
  }finally{active.delete(key);}
 };
}

module.exports={sendCosUpload,createCosUploadSafety};
