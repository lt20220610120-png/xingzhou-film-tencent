const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {writeJsonAtomic,renameWithRetry}=require('./atomic-json.cjs');
const {containedDirectory,verifiedDataFile}=require('./workspace-file.cjs');
const {workspaceKey,editVersions,filmDocument,replaceSources,revisionOf}=require('./editing-workspace.cjs');

const missing=error=>{if(error.code==='ENOENT')return null;throw error;};
const readOptional=file=>fs.readFile(file,'utf8').catch(missing);
const readJson=async file=>{const value=await readOptional(file);return value===null?null:JSON.parse(value);};
const entryId=/^(?:episode:[1-9]\d{0,4}|entry:[a-f0-9-]{36}|part:[1-9]\d{0,5})$/;

async function editingProjectStore(identity,dataDir){
 const root=await containedDirectory(await fs.realpath(dataDir),['剪辑工程',workspaceKey(identity)]);
 const indexPath=path.join(root,'workspace.json');
 const read=async()=>await readJson(indexPath)||{versions:[],entries:{},skills:[]};
 const save=index=>writeJsonAtomic(indexPath,index);
 const entry=async(id,versionId='episodes')=>{
  if(!entryId.test(id)||!/^(?:episodes|highlights|platform:(?:30|45)|custom:[a-f0-9-]{36})$/.test(versionId)||
   (versionId==='episodes'?!id.startsWith('episode:'):id.startsWith('episode:')))throw Error('无效的剪辑条目');
  const dir=await containedDirectory(root,[revisionOf(JSON.stringify([versionId,id]))]);
  return {id,versionId,dir,film:path.join(dir,'film.html'),manifest:path.join(dir,'bindings.json')};
 };
 async function changeVersion({kind,title,seconds}){
  const data=await read();
  if(!['custom','platform'].includes(kind)||kind==='platform'&&![30,45].includes(seconds))throw Error('请选择剪辑版本类型');
  const id=kind==='platform'?'platform:'+seconds:'custom:'+randomUUID();
  if(editVersions(data.versions).some(row=>row.id===id))return id;
  const name=kind==='platform'?seconds+' 秒分集':String(title||'').trim().slice(0,40);
  if(!name)throw Error('请填写剪辑版本名称');
  data.versions.push({id,title:name,kind,...(kind==='platform'?{seconds}:{})});
  await save(data);return id;
 }
 async function createEntry({versionId,title}){
  const data=await read(),version=editVersions(data.versions).find(row=>row.id===versionId);
  const name=String(title||'').trim().slice(0,64);
  if(!name||!version||!['highlights','custom'].includes(version.kind))throw Error('请填写剪辑名称');
  const id='entry:'+randomUUID();
  data.entries[versionId]=[...(data.entries[versionId]||[]),{id,title:name}];
  await save(data);return id;
 }
 async function importSkill(name,content){
  const title=String(name||'').trim().slice(0,64);
  if(!title||typeof content!=='string'||!content.trim()||content.length>100000)throw Error('请选择有效的剪辑 Skill 文档');
  const index=await read(),id='skill:'+randomUUID();
  index.skills.push({id,title,content});
  await save(index);return id;
 }
 async function entryStatus(row){
  const [html,meta]=await Promise.all([readOptional(row.film),readJson(row.manifest)]);
  if(!html)return {ready:false};
  const revision=revisionOf(html);
  return {ready:true,manual:!!meta?.baseline&&revision!==meta.baseline,accepted:meta?.accepted===revision,
   render:meta?.render||null,revision,renderCurrent:meta?.renderRevision===revision};
 }
 return {root,read,save,entry,entryStatus,changeVersion,createEntry,importSkill};
}

async function assembleEntry({entry,clips,title,aspect,parser,guard}){
 const previous=await readOptional(entry.film);
 if(previous!==null)return false;
 const html=filmDocument({title,width:aspect==='16:9'?1920:1080,height:aspect==='16:9'?1080:1920,
  clips:clips.map(row=>({id:'take-'+revisionOf(row.shotId).slice(0,20),title:row.label,shotId:row.shotId,src:row.source,duration:row.duration})),
 });
 if(parser.readFilmFile(html).problems.length)throw Error('镜头装配后未通过 OpenFilm 工程校验');
 guard();
 await fs.writeFile(entry.film,html,{flag:'wx'});
 await writeJsonAtomic(entry.manifest,{baseline:revisionOf(html),sources:Object.fromEntries(clips.map(row=>[row.shotId,row]))});
 return true;
}

async function replaceEntrySources({entry,next,parser,guard,studio}){
 const [html,meta]=await Promise.all([readOptional(entry.film),readJson(entry.manifest)]);
 if(!html||!meta)throw Error('请先装配剪辑工程');
 const read=parser.readFilmFile(html);
 if(read.problems.length)throw Error('现有 OpenFilm 工程需要核对');
 const result=replaceSources(read.doc,meta.sources||{},next);
 const previousClips=new Map(read.doc.tracks.flatMap(track=>track.clips.map(clip=>[clip.id,clip])));
 const ops=result.document.tracks.flatMap(track=>track.clips.flatMap(clip=>
  previousClips.get(clip.id)?.src!==clip.src?[{op:'set',clip:clip.id,field:'src',value:clip.src}]:[]));
 const added=[];
 let end=Math.max(0,...read.doc.tracks.flatMap(track=>track.clips.map(clip=>
  (clip.at||0)+(Array.isArray(clip.time)?(clip.time[1]-clip.time[0])/(clip.speed||1):0))));
 for(const [id,source] of Object.entries(next)){
  if(meta.sources?.[id])continue;
  const clip={id:'take-'+revisionOf(id).slice(0,20),src:source.source,at:end,time:[0,source.duration],attrs:{'data-xz-shot':id,title:source.label}};
  ops.push({op:'insert',newTrack:0,newTrackAttrs:{title:'补充镜头'},clip});
  end+=source.duration;added.push(id);
 }
 if(!ops.length)return {replaced:result.replaced,skipped:result.skipped,added};
 if(!studio)throw Error('请先打开本集 OpenFilm，再同步新片');
 guard();
 await studio.projectRequest('edit',{method:'POST',body:{base:revisionOf(html).slice(0,16),ops}});
 const revised=await readOptional(entry.film);
 for(const id of [...result.replaced,...added])meta.sources[id]=next[id];
 if(meta.baseline===revisionOf(html))meta.baseline=revisionOf(revised);
 if(meta.accepted===revisionOf(html))meta.accepted='';
 await writeJsonAtomic(entry.manifest,meta);
 return {replaced:result.replaced,skipped:result.skipped,added};
}

async function attachEditingMedia(entry,source,materialize){
 const segments=['assets'];
 if(source.kind==='audio'&&['配乐','音效'].includes(source.category))segments.push('audio',source.category==='配乐'?'music':'sfx');
 const folder=await containedDirectory(entry.dir,segments);
 const supported=/^\.(?:mp4|mov|webm|m4v|png|jpe?g|webp|wav|mp3|m4a|aac|ogg|flac)$/i;
 const supplied=path.extname(source.filePath||source.filename||'').toLowerCase();
 const ext=supported.test(supplied)?supplied:source.kind==='image'?'.png':source.kind==='audio'?'.wav':'.mp4';
 const name=revisionOf(source.identity).slice(0,32)+ext;
 const dest=path.join(folder,name);
 const previous=await fs.lstat(dest).catch(missing);
 if(previous){
  if(!previous.isFile()||!previous.size)throw Error('已缓存的剪辑素材不可读取');
 }else{
  const verified=await materialize(source);
  const staging=dest+'.'+randomUUID()+'.partial';
  try{
   await fs.copyFile(verified,staging);
   if(!(await fs.stat(staging)).size)throw Error('素材为空');
   await fs.rename(staging,dest);
  }finally{await fs.unlink(staging).catch(missing);}
 }
 return {file:await verifiedDataFile(dest,entry.dir),relative:[...segments,name].join('/')};
}

async function writeFilmAtomic(file,html){
 const staging=file+'.'+randomUUID()+'.partial';
 try{await fs.writeFile(staging,html,{flag:'wx'});await renameWithRetry(staging,file);}
 finally{await fs.unlink(staging).catch(missing);}
}

module.exports={writeFilmAtomic,editingProjectStore,assembleEntry,replaceEntrySources,attachEditingMedia,readOptional,readJson};
