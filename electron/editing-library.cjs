const path=require('node:path');
const {verifiedDataFile}=require('./workspace-file.cjs');
const {videoDownloadExtension}=require('./local-media.cjs');

const {EDITING_ROLES,editingMediaTag,editingMediaIdentity}=require('../cloud-backend/shared/editing-media.cjs');
function assertEditingAccess(project,account,{write=false}={}){
 const error=(status,message)=>Object.assign(Error(message),{status});
 if(!project||!(String(project.owner_id||'')===account&&account||EDITING_ROLES.includes(project.myRole)))throw error(403,'项目不存在或无权访问');
 if(project.deleted_at||String(project.genre||'').includes('[RECYCLE_UNTIL:'))throw error(410,'项目已删除，请先在回收站恢复');
 if(write&&(project.locked||project.is_locked))throw error(423,'项目已锁定，暂不可编辑');
 return project;
}

async function editingLibrary(project,jobs,media,assets,ledger){
 const {projectVideoRows,groupProjectVideos}=await import('../core/projectVideoPool.js');
 const {inferDirectorEpisodeNumber}=await import('../core/scriptImport.js');
 const {projectVoiceCards}=await import('../core/characterVoices.js');
 const {adoptedAssetImage}=await import('../core/adoptedAssetImage.js');
 const groups=groupProjectVideos(projectVideoRows(project,jobs,media));
 const video=groups.flatMap(group=>group.successful.map(row=>({...row,identity:(row.localResult?'job:':'media:')+row.id,
  label:group.label,episode:group.episode,shotId:group.shotId,kind:'video'})));
 const voices=projectVoiceCards(project,ledger||{}).filter(row=>row.reference?.filePath||row.reference?.url)
  .map(row=>({...row.reference,identity:'voice:'+row.uid,label:row.name||row.characterName,kind:'audio'}));
 const art=assets.flatMap(asset=>{
  const rows=asset.images||asset.generatedImages||[];
  const adopted=adoptedAssetImage?.(asset)||rows.find(row=>row.id===(asset.adoptedImageId||asset.adopted_image_id));
  const image=adopted||asset;
  if(!image.filePath&&!image.url&&!image.imageUrl&&!image.image_url)return [];
  return [{...image,url:image.url||image.imageUrl||image.image_url,identity:'asset:'+asset.id+':'+(image.id||'image'),
   label:asset.name,category:asset.category,kind:'image'}];
 });
 const references=media.filter(row=>['image','audio'].includes(row.kind)&&!row.assetId&&!row.adoptedVoice)
  .map(row=>({...row,identity:'media:'+row.id,label:row.note||row.filename}));
 const script=String(project.full_script||project.fullScript||project.script||project.script_content||'');
 const episodes=(project.episodes||[]).filter(ep=>ep.kind!=='setting'&&ep.title!=='设定和小传').map((ep,index)=>{
  const number=Number(ep.episodeNumber||ep.episode||ep.number)||inferDirectorEpisodeNumber(ep,index+1);
  const shots=groups.filter(group=>group.episode===number&&group.shotId);
  return {number,title:ep.title||'第'+number+'集',total:shots.length,finished:shots.filter(group=>group.latest).length,
   text:String(ep.content||ep.script||ep.source||ep.text||'')};
 });
 return {groups,episodes,script,materials:[...video,...art,...voices,...references]};
}
const viewOfMaterial=row=>({id:row.identity,label:row.label,kind:row.kind,category:row.category,episode:row.episode,shotId:row.shotId,
 ...(row.url?{url:row.url}:{}),...(row.filePath?{filePath:row.filePath}:{})});

async function materializeEditingAsset(row,{dataDir,mediaDir,download}){
 if(row.filePath){
  try{return await verifiedDataFile(row.filePath,dataDir);}catch(error){if(!row.url)throw error;}
 }
 if(!/^https?:\/\//i.test(row.url||''))throw Error('素材尚无可用下载地址');
 const ext=row.kind==='video'?videoDownloadExtension(row):path.extname(row.filename||'')|| (row.kind==='audio'?'.wav':'.png');
 const local=await download(row.url,mediaDir,ext);
 return verifiedDataFile(local,dataDir);
}

function editingContext(library,{pages,duration,playhead}={}){
 const selected=Array.isArray(pages)&&pages.every(Number.isInteger)?new Set(pages):null;
 // Metadata is always sent for the full project, and the script can be read in numbered segments.
 const combined=library.script||library.episodes.map(row=>row.title+'\n'+row.text).join('\n\n');
 const scripts=combined.match(/[\s\S]{1,18000}/gu)||[];
 const text=scripts.flatMap((body,index)=>selected?selected.has(index+1)?[{page:index+1,body}]:[]:index===0?[{page:1,body}]:[]);
 return {playheadMs:playhead??null,duration,scriptPages:scripts.length,script:text,episodes:library.episodes.map(({text,...row})=>row),
  materials:library.materials.map(row=>({id:row.identity,label:row.label,episode:row.episode,kind:row.kind,category:row.category,shotId:row.shotId}))};
}

module.exports={editingMediaTag,editingMediaIdentity,assertEditingAccess,editingLibrary,viewOfMaterial,materializeEditingAsset,editingContext};
