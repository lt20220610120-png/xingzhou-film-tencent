const {videoDownloadExtension}=require('./local-media.cjs');
const {containedDirectory,verifiedDataFile}=require('./workspace-file.cjs');
const fs=require('node:fs/promises'),{constants}=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {sha256File}=require('./file-digest.cjs');
const safe=s=>String(s||'未命名').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'').slice(0,90)||'未命名';
const missing=error=>{if(error.code==='ENOENT')return null;throw error;};
async function compareExisting(destination,input,existing){
 if(!existing.isFile())throw Error('已有不同内容的同名文件，已保留');
 const [saved,incoming]=await Promise.all([sha256File(destination),sha256File(input)]);
 if(saved!==incoming)throw Error('已有不同内容的同名文件，已保留');
}
async function publishFile(temporary,destination){
 try{await fs.link(temporary,destination);}
 catch(error){
  if(process.platform!=='win32'||!['EPERM','ENOTSUP','EOPNOTSUPP','ENOSYS','EACCES'].includes(error.code))throw error;
  // Windows volumes such as exFAT cannot hard-link. File.Move on the same
  // volume publishes the staged file without replacing a concurrent export.
  const {promisify}=require('node:util'),{execFile}=require('node:child_process');
  const powershell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  await promisify(execFile)(powershell,['-NoProfile','-NonInteractive','-Command','[System.IO.File]::Move($env:XZ_EXPORT_TEMPORARY, $env:XZ_EXPORT_DESTINATION)'],{
   windowsHide:true,timeout:20000,env:{...process.env,XZ_EXPORT_TEMPORARY:temporary,XZ_EXPORT_DESTINATION:destination},
  });
 }
}
async function copyExport(input,destination,guard,{repair,signal}={}){
 const backup=repair?path.join(path.dirname(destination),'.xz-damaged-'+crypto.randomUUID()+'.partial'):null;
 const existing=await fs.lstat(destination).catch(missing);
 if(existing&&!repair){await compareExisting(destination,input,existing);return true;}
 const temporary=path.join(path.dirname(destination),'.xz-export-'+crypto.randomUUID()+'.partial');
 try{
  await fs.copyFile(input,temporary,constants.COPYFILE_EXCL);
  const proof=await fileProof(temporary,signal);
  await guard();
  try{
   if(repair&&await fs.lstat(destination).catch(missing)){
    await fs.rename(destination,backup);
    const moved=await fs.lstat(backup);
    if(!moved.isFile()||moved.size!==repair.size||await sha256File(backup,{signal})!==repair.hash)throw collision();
   }
   await publishFile(temporary,destination);
   if(backup)await fs.unlink(backup).catch(missing);
   return proof;
  }
  catch(error){
   const concurrent=await fs.lstat(destination).catch(missing);
   if(backup&&await fs.lstat(backup).catch(missing)){
    try{await publishFile(backup,destination);await fs.unlink(backup);}catch{}
   }
   if(!concurrent)throw error;
   await compareExisting(destination,temporary,concurrent);
   return true;
  }
 }finally{await fs.unlink(temporary).catch(missing);}
}

const sampleBytes=8192;
const videoExtensions=['.mp4','.mov','.webm','.m4v'];
async function headDigest(file,size){
 const handle=await fs.open(file,'r');
 try{
  const bytes=Buffer.alloc(size);
  const {bytesRead}=size?await handle.read(bytes,0,size,0):{bytesRead:0};
  return crypto.createHash('sha256').update(bytes.subarray(0,bytesRead)).digest('hex');
 }finally{await handle.close();}
}
async function fileProof(file,signal){
 const stat=await fs.stat(file,{bigint:true}),size=Number(stat.size);
 return {size,device:String(stat.dev),inode:String(stat.ino),hash:await sha256File(file,{signal}),head:await headDigest(file,Math.min(sampleBytes,size))};
}
const validFile=(file,root)=>file?verifiedDataFile(file,root).catch(missing):null;
async function completeVideoContainer(file){
 if(!/\.(?:mp4|mov|m4v)$/i.test(file))return true;
 const handle=await fs.open(file,'r');
 try{
  const {size}=await handle.stat(),header=Buffer.alloc(16);
  let offset=0,metadata=false,media=false;
  while(offset<size){
   const {bytesRead}=await handle.read(header,0,16,offset);
   if(bytesRead<8)return false;
   const type=header.toString('ascii',4,8);
   const shortLength=header.readUInt32BE(0);
   if(shortLength===1&&bytesRead<16)return false;
   const length=shortLength===1?Number(header.readBigUInt64BE(8)):shortLength||size-offset;
   if(length<(shortLength===1?16:8)||offset+length>size)return false;
   if(type==='moov')metadata=true;
   if(type==='mdat')media=true;
   offset+=length;
  }
  return metadata&&media;
 }finally{await handle.close();}
}
const collision=()=>Error('已有不同内容的同名文件，已保留');
function clipFilename(source,label){
 const safeId=safe(source.id);
 const uniqueId=safeId===source.id?safeId:safeId.slice(0,60)+'-'+crypto.createHash('sha256').update(String(source.id)).digest('hex').slice(0,12);
 return safe(label||source.id)+'-'+uniqueId;
}
async function existingClip({output,stem,source,base,id,receipts,signal,validateVideo}){
 const extensions=new Set([path.extname(source.filePath||''),'.'+videoDownloadExtension(source),...videoExtensions]);
 let repair;
 for(const ext of extensions){
  if(!videoExtensions.includes(ext.toLowerCase()))continue;
  const destination=path.join(output,stem+ext);
  const stat=await fs.lstat(destination).catch(missing);
  if(!stat)continue;
  if(!stat.isFile())throw collision();
  const receipt=await receipts?.read(id,destination);
  const proof=await fileProof(destination,signal);
  if(proof.size&&receipt?.size===proof.size&&receipt.hash===proof.hash)return {destination,skipped:true};
  if(!proof.size){
   repair={destination,proof};
   continue;
  }
  // Older installations did not record destination checksums. Derive the
  // matching proof from the original local bytes when they are available.
  const original=await validFile(source.filePath,base);
  const originalSize=original?(await fs.stat(original)).size:0;
  if(originalSize===proof.size&&await sha256File(original,{signal})===proof.hash&&
    (!validateVideo||await validateVideo(destination,output))){
   await receipts?.write(id,destination,proof);
   return {destination,skipped:true};
  }
  const originalFileDamaged=receipt?.size>=proof.size&&receipt.device===proof.device&&receipt.inode===proof.inode&&
    proof.size>=sampleBytes&&receipt.head===proof.head;
  const knownTruncation=originalFileDamaged||
    (originalSize>proof.size&&proof.hash===await sha256File(original,{signal,end:proof.size-1}));
  if(knownTruncation&&validateVideo&&!await validateVideo(destination,output)){
   repair={destination,proof};
   continue;
  }
  // A valid but different file, or an unverifiable legacy collision, belongs
  // to the destination. No provider call or replacement is necessary.
  throw collision();
 }
 return repair;
}
function exportItemId(item){
 const keys=['jobId','mediaId'].filter(key=>typeof item?.[key]==='string'&&item[key].length&&item[key].length<=128);
 if(keys.length!==1)throw Error('视频选择无效');
 return {[keys[0]]:item[keys[0]]};
}
function exportFailureReason(error){
 const prefix=error.code;
 if(prefix==='LIBTV_ORIGINAL_SPACE')return '请切回原 LibTV 空间';
 if(prefix==='LIBTV_ORIGINAL_ACCOUNT')return '请在「连接 LibTV 账号 → 新增账号」连接原账号，并切回原空间';
 if(prefix==='LIBTV_NETWORK')return 'LibTV 网络暂不可用'+(error.networkCode?'（'+error.networkCode+'）':'');
 return error.message||'视频暂未下载';
}
async function exportProjectVideos({project,ids,jobs,media,folder,mediaRoot,download,localizeLibTV,validateLocalVideo,layout='episodes',wrapProject=true,projectFolder,guard=async()=>{},guardLocal=()=>{},onProgress,onOutcome,receipts,signal,validateVideo}){
 if(!['episodes','flat'].includes(layout))throw Error('请选择有效的视频下载方式');
 if(!Array.isArray(ids)||ids.length>20000)throw Error('请选择有效的视频范围');
 const items=[...new Map(ids.map(exportItemId).map(item=>[JSON.stringify(item),item])).values()];
 const [base,root]=await Promise.all([fs.realpath(mediaRoot),fs.realpath(folder)]);
 const completeJobs=new Map(jobs.filter(job=>job.projectId===project.id&&job.kind==='video'&&job.status==='success'&&!job.projectVideoDeleted).map(job=>[job.id,job]));
 const videos=new Map(media.filter(row=>row.kind==='video').map(row=>[row.id,row]));
 const shots=new Map();
 for(const episode of project.episodes||[])for(const shot of episode.storyboardPrompts||episode.prompts||[]){
  shots.set(shot.id,shot);
  if(shot.sourcePromptId&&!shots.has(shot.sourcePromptId))shots.set(shot.sourcePromptId,shot);
 }
 const failures=[],notices=new Set();
 let completed=0,skipped=0;
 const progress=label=>onProgress?.({total:items.length,completed,skipped,failed:failures.length,label});
 for(const id of items){
  guardLocal();
  const job=completeJobs.get(id.jobId);
  const source=id.mediaId?videos.get(id.mediaId):job;
  const shotId=source?.shotId||String(source?.note||'').match(/\[shot:([^\]]+)\]/)?.[1];
  const label=shots.get(shotId)?.label||source?.shotLabel||source?.promptLabel||String(source?.note||'').match(/^\d+-\d+-\d+/)?.[0]||source?.scene||'';
  progress(label);
  let outcome;
  try{
   if(!source)throw Error('视频不存在或尚未完成');
   const episode=Number(label.match(/^(\d+)-/)?.[1]||source.episode);
   if(!Number.isInteger(episode)||episode<1)throw Error('视频缺少有效集数');
   const segments=[...(wrapProject?[safe(projectFolder??project.name)]:[]),...(layout==='episodes'?[`第${episode}集`]:[])];
   const output=await containedDirectory(root,segments);
   const stem=clipFilename(source,label);
   const existing=await existingClip({output,stem,source,base,id,receipts,signal,validateVideo});
   if(existing?.skipped){
    guardLocal();
    outcome={skipped:true};
   }else{
    await guard();
    let input=await validFile(source.filePath,base),validated=false;
    if(job?.provider==='libtv'){
     if(input&&(validateVideo||validateLocalVideo)){
      validated=validateVideo?await validateVideo(input,base):await validateLocalVideo(input);
      if(!validated)input=null;
     }
     if(!input){
      const local=await localizeLibTV(job,job.filePath?{invalidFilePath:job.filePath}:undefined);
      input=local.filePath;
      if(local.watermarkNotice)notices.add(local.watermarkNotice);
      if(!input)throw Error('LibTV 原视频尚未下载');
     }else if(job.watermarkNotice)notices.add(job.watermarkNotice);
    }else if(!input||(validateVideo&&!(validated=await validateVideo(input,base)))){
     if(!/^https?:\/\//i.test(source.url||''))throw Error('视频下载地址不可用');
     input=await download(source.url,base,videoDownloadExtension(source));
    }
    input=await verifiedDataFile(input,base);
    if(!(await fs.stat(input)).size)throw Error('视频文件为空');
    if(validateVideo&&!validated&&!await validateVideo(input,base))throw Error('视频损坏或无法完整播放');
    await guard();
    const destination=existing?.destination||path.join(output,stem+(path.extname(input)||'.mp4'));
    if(existing&&path.extname(destination).toLowerCase()!==path.extname(input).toLowerCase())throw collision();
    const published=await copyExport(input,destination,guard,{repair:existing?.proof,signal});
    await receipts?.write(id,destination,published===true?await fileProof(input,signal):published);
    outcome={skipped:published===true};
   }
   completed++;
   if(outcome.skipped)skipped++;
  }catch(error){
   guardLocal();
   const failure={id,label,reason:exportFailureReason(error),message:error.message||'视频暂未下载'};
   failures.push(failure);
   outcome={failure};
  }
  await onOutcome?.(id,outcome);
 }
 progress('');
 return {completed,downloaded:completed-skipped,skipped,errors:failures.map(row=>row.message),failures,...(notices.size?{watermarkNotice:[...notices].join(' · ')}:{})};
}
module.exports={exportProjectVideos,exportItemId,completeVideoContainer};
