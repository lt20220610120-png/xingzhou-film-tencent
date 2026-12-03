const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {writeJsonAtomic}=require('./atomic-json.cjs');

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const diskKey=file=>process.platform==='win32'?path.normalize(file).toLowerCase():path.normalize(file);
async function directoryId(file){
 const stat=await fs.stat(file,{bigint:true});
 if(!stat.isDirectory())throw Error('请选择有效的保存目录');
 return stat.dev.toString()+':'+stat.ino.toString();
}
async function read(file){
 try{return JSON.parse(await fs.readFile(file,'utf8'));}
 catch(error){if(error.code==='ENOENT'||error instanceof SyntaxError)return null;throw error;}
}
async function clear(file){await fs.unlink(file).catch(error=>{if(error.code!=='ENOENT')throw error;});}

function createVideoDownloadStore(root){
 const active=new Set();
 const directory=scope=>path.join(root,digest(scope));
 const stateFile=scope=>path.join(directory(scope),'unfinished.json');
 const summary=state=>state?{
  completed:state.downloaded+state.skipped,downloaded:state.downloaded,skipped:state.skipped,
  failures:state.failures.map(({id,label,reason})=>({id,label,reason})),
  ...(state.failures.length?{retryToken:state.token}:{}),
  ...(state.watermarkNotice?{watermarkNotice:state.watermarkNotice}:{}),
 }:null;
 return {
  async pending(scope){
   const state=await read(stateFile(scope));
   return {...summary(state),running:active.has(digest(scope))};
  },
  async clear(scope,token,guard){
   return this.run(scope,async record=>{
    const state=await record.read();
    guard?.();
    if(state?.token===token)await record.clear();
   });
  },
  async run(scope,action){
   const key=digest(scope);
   if(active.has(key))throw Error('当前项目已有下载进行中');
   active.add(key);
   try{return await action({
    read:()=>read(stateFile(scope)),save:value=>writeJsonAtomic(stateFile(scope),value),
    clear:()=>clear(stateFile(scope)),summary,
   });}
   finally{active.delete(key);}
  },
  receipts(scope,folder){
   const base=path.join(directory(scope),'files',digest(diskKey(folder)));
   const file=(id,output)=>path.join(base,digest([id,diskKey(path.relative(folder,output))])+'.json');
   return {read:(id,output)=>read(file(id,output)),write:(id,output,receipt)=>writeJsonAtomic(file(id,output),receipt)};
  },
 };
}

async function runProjectVideoDownload({store,scope,retryToken,options,exportVideos}){
 return store.run(scope,async record=>{
  const previous=await record.read();
  if(retryToken&&(!previous||retryToken!==previous.token))throw Error('原下载记录已更新，请重新打开视频池');
  let state=retryToken?previous:null;
  if(!retryToken){
   const selected=await options();
   if(!selected)return null;
   const {folder,ids,labels,...layout}=selected;
   let root;
   try{root=await fs.realpath(folder);}
   catch(error){if(error.code!=='ENOENT')throw error;throw Error('保存目录已移动或删除，请重新选择');}
   const failures=[...new Map(ids.map(id=>[JSON.stringify(id),id])).values()]
     .map(id=>({id,label:labels?.[JSON.stringify(id)]||'',reason:'下载尚未完成'}));
   state={token:randomUUID(),folder:root,folderId:await directoryId(root),...layout,failures,downloaded:0,skipped:0};
   await record.save(state);
  }
  let folder;
  try{folder=await fs.realpath(state.folder);}
  catch(error){if(error.code!=='ENOENT')throw error;throw Error('原保存目录已移动或删除。恢复原目录后可继续，或重新选择下载目录');}
  if(diskKey(folder)!==diskKey(state.folder)||await directoryId(folder)!==state.folderId)throw Error('原保存目录已变化，请重新选择下载目录');
  const remaining=new Map(state.failures.map(row=>[JSON.stringify(row.id),row]));
  const result=await exportVideos({
   folder,layout:state.layout,wrapProject:state.wrapProject,projectFolder:state.projectFolder,
   ids:state.failures.map(row=>row.id),receipts:store.receipts(scope,folder),
   async onOutcome(id,outcome){
    const key=JSON.stringify(id),old=remaining.get(key);
    if(outcome.failure)remaining.set(key,{...outcome.failure,label:outcome.failure.label||old?.label||''});
    else{
     remaining.delete(key);
     if(outcome.skipped)state.skipped++;
     else state.downloaded++;
    }
    state.failures=[...remaining.values()];
    await record.save(state);
   },
  });
  if(result.watermarkNotice)state.watermarkNotice=result.watermarkNotice;
  if(!state.failures.length)await record.clear();
  else await record.save(state);
  return {...record.summary(state),errors:result.errors};
 });
}

module.exports={createVideoDownloadStore,runProjectVideoDownload};
