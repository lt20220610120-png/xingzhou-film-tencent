const fs=require('node:fs/promises');
const {constants}=require('node:fs');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {containedDirectory,isChildPath}=require('./workspace-file.cjs');
const {storyboardWorkspaceProject}=require('../cloud-backend/shared/storyboard-workspaces.cjs');

const extensions=['mp4','mov','webm'];
const folder='project-video-results';
const digest=value=>createHash('sha256').update(value).digest('hex');

function managedOwner(dataDir,file){
 const [media,kind,owner]=path.relative(dataDir,file).split(path.sep);
 return media==='画布素材'&&kind?.toLowerCase()===folder?(owner||''):null;
}
const isManagedStoryboardVideo=(dataDir,file)=>managedOwner(dataDir,file)!==null;
const ownsManagedStoryboardVideo=(dataDir,file,accountId)=>Boolean(accountId)&&managedOwner(dataDir,file)===digest(String(accountId));

function storyboardVideoImportTarget(raw,request){
 if(!['producer','artist','collaborator','artist_collaborator'].includes(raw?.myRole)||raw.locked||raw.is_locked||raw.deleted_at)throw Error('项目已锁定或没有导入权限');
 const project=storyboardWorkspaceProject(raw,request.storyboardVersionId);
 const shot=project.episodes.flatMap(episode=>episode.storyboardPrompts||episode.prompts||[]).find(row=>row.id===request.shotId);
 if(!shot||!/^\d+-\d+-\d+$/.test(shot.label))throw Error('分镜不存在，请刷新项目');
 return {project,shot};
}

async function importStoryboardVideos({dataDir,mediaRoot,owner,project,shot,pick,probe,guard,record}){
 await guard();
 const selected=await pick();
 if(!selected.length)return {imported:[],errors:[]};
 await guard();
 const root=await fs.realpath(mediaRoot);
 if(!isChildPath(await fs.realpath(dataDir),root))throw Error('视频资料目录指向本机资料目录之外');
 const group=digest(JSON.stringify([project.id,project.storyboardVersionId,shot.id]));
 const target=await containedDirectory(root,[folder,digest(owner),group]);
 const [episode,scene]=shot.label.split('-');
 const staged=[],errors=[];
 let recorded=false;
 try{
  for(const source of new Set(selected)){
   await guard();
   const name=path.basename(source),extension=path.extname(name).slice(1).toLowerCase();
   const id=randomUUID(),filePath=path.join(target,id+'.'+extension);
   let copied=false;
   try{
    if(!extensions.includes(extension))throw Error('支持 MP4、MOV 和 WebM 视频');
    const stat=await fs.stat(source);
    if(!stat.isFile()||!stat.size)throw Error('视频文件为空或不可读');
    try{await fs.copyFile(source,filePath,constants.COPYFILE_EXCL);copied=true;}
    catch(error){if(error.code!=='EEXIST')await fs.unlink(filePath).catch(()=>{});throw Error('无法复制视频文件');}
    if((await fs.stat(filePath)).size!==stat.size)throw Error('复制期间原片大小有变化，请重新导入');
    const metadata=await probe(filePath);
    if(!Number.isFinite(metadata?.duration)||metadata.duration<=0||!metadata.width||!metadata.height)throw Error('无法读取视频画面或时长');
    staged.push({id,kind:'video',status:'success',storage:'local',resultDomain:'storyboard',source:'imported',importedFilename:name,
     filePath,duration:metadata.duration/1000000,createdAt:new Date().toISOString(),referenceAccountId:owner,
     projectId:project.id,storyboardVersionId:project.storyboardVersionId,storyboardPublicationId:shot.storyboardPublicationId||'',
     episode:Number(episode),scene:episode+'-'+scene,shotId:shot.id,shotLabel:shot.label});
   }catch(error){
    if(copied)await fs.unlink(filePath).catch(()=>{});
    errors.push({name,message:error.code?'无法读取视频文件':error.message});
   }
  }
  await guard();
  if(staged.length)await record(staged);
  recorded=true;
  return {imported:staged,errors};
 }finally{
  if(!recorded)await Promise.allSettled(staged.map(row=>fs.unlink(row.filePath)));
 }
}
module.exports={extensions,storyboardVideoImportTarget,importStoryboardVideos,isManagedStoryboardVideo,ownsManagedStoryboardVideo};
