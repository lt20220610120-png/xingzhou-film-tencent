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
async function copyExport(input,destination,guard){
 const existing=await fs.lstat(destination).catch(missing);
 if(existing)return compareExisting(destination,input,existing);
 const temporary=path.join(path.dirname(destination),'.xz-export-'+crypto.randomUUID()+'.partial');
 try{
  await fs.copyFile(input,temporary,constants.COPYFILE_EXCL);
  await guard();
  try{await publishFile(temporary,destination);}
  catch(error){
   const concurrent=await fs.lstat(destination).catch(missing);
   if(!concurrent)throw error;
   await compareExisting(destination,temporary,concurrent);
  }
 }finally{await fs.unlink(temporary).catch(missing);}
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
async function exportProjectVideos({project,ids,jobs,media,folder,mediaRoot,download,localizeLibTV,validateLocalVideo,layout='episodes',wrapProject=true,guard=async()=>{},onProgress}){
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
 let completed=0;
 const progress=label=>onProgress?.({total:items.length,completed,failed:failures.length,label});
 for(const id of items){
  await guard();
  const job=completeJobs.get(id.jobId);
  const source=id.mediaId?videos.get(id.mediaId):job;
  const shotId=source?.shotId||String(source?.note||'').match(/\[shot:([^\]]+)\]/)?.[1];
  const label=shots.get(shotId)?.label||source?.shotLabel||source?.promptLabel||String(source?.note||'').match(/^\d+-\d+-\d+/)?.[0]||source?.scene||'';
  progress(label);
  try{
   if(!source)throw Error('视频不存在或尚未完成');
   const episode=Number(label.match(/^(\d+)-/)?.[1]||source.episode);
   if(!Number.isInteger(episode)||episode<1)throw Error('视频缺少有效集数');
   let input=source.filePath;
   if(job?.provider==='libtv'){
    if(input){
     input=await verifiedDataFile(input,base).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
     if(input&&validateLocalVideo&&!await validateLocalVideo(input))input=null;
    }
    if(!input){
     const local=await localizeLibTV(job,job.filePath?{invalidFilePath:job.filePath}:undefined);
     input=local.filePath;
     if(local.watermarkNotice)notices.add(local.watermarkNotice);
     if(!input)throw Error('LibTV 原视频尚未下载');
    }else if(job.watermarkNotice)notices.add(job.watermarkNotice);
   }else if(!input||!await fs.stat(input).catch(()=>null)){
    if(!/^https?:\/\//i.test(source.url||''))throw Error('视频下载地址不可用');
    input=await download(source.url,base,videoDownloadExtension(source));
   }
   input=await verifiedDataFile(input,base);
   if(!(await fs.stat(input)).size)throw Error('视频文件为空');
   await guard();
   const segments=[...(wrapProject?[safe(project.name)]:[]),...(layout==='episodes'?[`第${episode}集`]:[])];
   const output=await containedDirectory(root,segments);
   const safeId=safe(source.id);
   const uniqueId=safeId===source.id?safeId:safeId.slice(0,60)+'-'+crypto.createHash('sha256').update(String(source.id)).digest('hex').slice(0,12);
   await copyExport(input,path.join(output,`${safe(label||source.id)}-${uniqueId}${path.extname(input)||'.mp4'}`),guard);
   completed++;
  }catch(error){
   await guard();
   failures.push({id,label,reason:exportFailureReason(error),message:error.message||'视频暂未下载'});
  }
 }
 progress('');
 return {completed,errors:failures.map(row=>row.message),failures,...(notices.size?{watermarkNotice:[...notices].join(' · ')}:{})};
}
module.exports={exportProjectVideos};
