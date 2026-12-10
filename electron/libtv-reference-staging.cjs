const fs=require('node:fs');
const path=require('node:path');
const {pipeline}=require('node:stream/promises');
const {Transform}=require('node:stream');
const {untilAbort}=require('./libtv-network.cjs');
const {sha256File}=require('./file-digest.cjs');
const {UPLOAD_MAX_FILE_BYTES}=require('./libtv-upload-scheduler.cjs');

const MAX_STAGED_BYTES=1024*1024*1024;
const sizeError=bytes=>Object.assign(Error('本次待传 '+(bytes/1048576).toFixed(1)+' MiB，超过 LibTV 单素材上传预算 '+(UPLOAD_MAX_FILE_BYTES/1048576).toFixed(1)+' MiB'),{code:'UPLOAD_FILE_TOO_LARGE',uploadBytes:bytes});
const unreadable=()=>Object.assign(Error('当前电脑没有可读取的素材。请在原电脑同步后重试，或重新选择原文件'),{code:'REFERENCE_UNREADABLE'});

function createReferenceStaging({readReference,prepareReferenceImage,audioExtension}){
 let reserved=0;
 function reserve(bytes){
  if(bytes>UPLOAD_MAX_FILE_BYTES)throw sizeError(bytes);
  if(reserved+bytes>MAX_STAGED_BYTES)throw Object.assign(Error('LibTV 临时素材达到容量上限，请等待其他分镜准备完成后重试'),{code:'LIBTV_UPLOAD_LIMIT'});
  reserved+=bytes;
  let released=false;
  return ()=>{if(!released){released=true;reserved-=bytes;}};
 }
 return async function stage(ref,directory,signal,alwaysOriginal){
  await fs.promises.mkdir(directory,{recursive:true});
  const files=new Map();
  function record(file,bytes){const release=reserve(bytes);files.set(file,release);return release;}
  async function dispose(){
   try{await fs.promises.rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:30});}
   finally{for(const release of files.values())release();files.clear();}
  }
  try{
   signal.throwIfAborted();
   const local=ref.filePath?await fs.promises.stat(ref.filePath).catch(()=>null):null;
   let source,originalBytes;
   if(local?.isFile()&&local.size>0){
    originalBytes=local.size;
    const extension=path.extname(ref.filePath).match(/^\.[a-z0-9]{1,9}$/i)?.[0]||'.bin';
    source=path.join(directory,'source'+extension);
    record(source,originalBytes);
    let copied=0;
    const verifySize=new Transform({transform(chunk,encoding,done){
     copied+=chunk.length;
     if(copied>originalBytes)return done(unreadable());
     done(null,chunk);
    }});
    await pipeline(fs.createReadStream(ref.filePath),verifySize,fs.createWriteStream(source,{flags:'wx'}),{signal});
    if(copied!==originalBytes)throw unreadable();
   }else{
    if(!/^https?:\/\//i.test(ref.url||''))throw unreadable();
    const data=readReference
     ? {bytes:Buffer.from(await untilAbort(readReference(ref,signal),signal))}
     : await require('./media-network.cjs').readMediaBytes(ref.url,{label:'LibTV 参考素材',signal,maxBytes:UPLOAD_MAX_FILE_BYTES});
    originalBytes=data.bytes?.length||0;
    if(!originalBytes)throw unreadable();
    const ext=ref.kind==='image'?'img':ref.kind==='audio'?audioExtension(data.bytes,ref,data.mime):'mp4';
    if(!ext)throw unreadable();
    source=path.join(directory,'source.'+ext);
    record(source,originalBytes);
    await fs.promises.writeFile(source,data.bytes,{signal});
   }
   const image=ref.kind==='image'&&prepareReferenceImage;
   const result=image?await prepareReferenceImage({filePath:source,dir:directory,alwaysOriginal,signal,reserveOutput:record}):null;
   const filePath=result?.filePath||source,bytes=result?.bytes??originalBytes;
   if(!files.has(filePath))record(filePath,bytes);
   if(!Number.isSafeInteger(bytes)||bytes<=0)throw unreadable();
   const digest=await sha256File(filePath,{signal});
   return {
    filePath,bytes,originalBytes,digest,strategy:result?.strategy||(ref.kind==='image'&&!alwaysOriginal?'auto-original-v1':'original-v1'),
    slimmed:bytes<originalBytes,
    move(){const release=files.get(filePath);files.delete(filePath);return release;},
    dispose,
   };
  }catch(error){
   await dispose().catch(()=>{});
   if(error?.code==='LIBTV_REFERENCE_IMAGE_INVALID')error.code='REFERENCE_INVALID_IMAGE';
   throw error;
  }
 };
}
module.exports={createReferenceStaging};
