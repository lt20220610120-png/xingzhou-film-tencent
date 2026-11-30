const {revisionOf}=require('./editing-workspace.cjs');
const {attachEditingMedia,readOptional,readJson}=require('./editing-project-store.cjs');
const {writeJsonAtomic}=require('./atomic-json.cjs');
const {transcribeFilm,writeVtt}=require('./editing-caption.cjs');

const effects=[['手机|短信|通知|信息提示','手机|短信|通知'],['敲门|门被推开|开门|关门','开门|敲门|关门'],['雷声|落雷','打雷|雷声'],['车门|刹车|急刹','车门|刹车']];
const moods=[['对峙|争吵|质问|威胁|悬疑','紧张|悬疑|对峙'],['拥抱|团聚|温柔|鼓励','温暖|温馨|治愈'],['落泪|悲伤|哭泣|告别','伤感|悲伤|克制'],['庆祝|笑声|欢乐','欢乐|轻松'],['追赶|搏斗|决战|激烈','追逐|热血|紧张']];
const chooseSound=(items,match,previous='')=>items.find(row=>row.identity!==previous&&new RegExp(match,'u').test(String(row.label)));
const bounds=clip=>({start:clip.at||0,end:(clip.at||0)+(clip.time[1]-clip.time[0])/(clip.speed||1)});

async function prepareEditingPreset({ctx,entry,studio,parser,installation,skill,library,getFile,probe,guard}){
 const html=await readOptional(entry.film),film=parser.readFilmFile(html).doc;
 if(!film)throw Error('OpenFilm 工程无法解析');
 const meta=await readJson(entry.manifest)||{};
 if(meta.preset?.revision===revisionOf(html)&&meta.preset.id===skill)return meta.preset.result;
 const sounds=library.materials.filter(row=>row.kind==='audio'&&['配乐','音效'].includes(row.category));
 const clips=film.tracks.filter(track=>!track.hidden).flatMap(track=>track.clips)
  .filter(clip=>Array.isArray(clip.time)&&/\.(?:mp4|mov|webm)$/i.test(clip.src)&&clip.attrs?.['data-xz-shot']);
 const edit=Number(entry.id.split(':')[1]),episode=(library.project.episodes||[]).find(item=>
  (item.episodeNumber||item.number||item.episode)===edit);
 const snapshots=new Map((episode?.storyboardPrompts||episode?.prompts||[]).map(row=>[row.id,row]));
 const music=sounds.filter(row=>row.category==='配乐'),sfx=sounds.filter(row=>row.category==='音效'),notes=[],ops=[];
 if(!film.tracks.some(track=>track.captions)){
  try{
   const cues=await transcribeFilm({film,entry,installation,skill,signal:ctx.signal});
   if(cues.length){
    const src=await writeVtt(entry,cues);
    ops.push({op:'captions',captions:{src,label:'原声字幕',kind:'subtitles',srclang:skill==='overseas'?undefined:'zh'}});
   }else notes.push('片源未识别到对白');
  }catch(error){if(ctx.signal.aborted)throw error;notes.push(error.message);}
 }
 const hasAudio=film.tracks.some(track=>track.clips.some(clip=>/\.(?:wav|mp3|m4a|aac|ogg|flac)$/i.test(clip.src)));
 if(!hasAudio&&music.length){
  const groups=new Map();
  for(const clip of clips){
   const shot=snapshots.get(clip.attrs['data-xz-shot']);
   const scene=String(shot?.label||clip.attrs.title||'').split('-').slice(0,2).join('-');
   const list=groups.get(scene)||[];list.push({clip,shot});groups.set(scene,list);
  }
  let previous='',musicIndex=null;
  for(const list of groups.values()){
   const start=Math.min(...list.map(row=>bounds(row.clip).start)),end=Math.max(...list.map(row=>bounds(row.clip).end));
   const evidence=list.map(({shot})=>shot?.content||shot?.prompt||'').join('\n');
   const match=moods.find(([source])=>new RegExp(source,'u').test(evidence));
   const row=match?chooseSound(music,match[1],previous):null;
   const sound=row||music.find(item=>item.identity!==previous)||music[0];
   if(!sound||end-start<.5)continue;
   guard();
   const asset=await attachEditingMedia(entry,sound,getFile),length=Math.min(end-start,120,await probe(asset.file,'audio'));
   if(length<=.1)continue;
   const audio={id:'bgm-'+revisionOf(sound.identity+':'+start).slice(0,16),src:asset.relative,at:start,time:[0,length],
    volume:skill==='company'?.08:.12,attrs:{title:sound.label},overrides:[{fade:[Math.min(.65,length/4),Math.min(.8,length/4)]}]};
   ops.push({op:'insert',clip:audio,...(musicIndex===null?{newTrack:0,newTrackAttrs:{title:'背景音乐'}}:{track:0})});
   musicIndex=0;previous=sound.identity;
  }
 }
 if(!hasAudio&&sfx.length){
  let tail=0;
  for(const clip of clips){
   const shot=snapshots.get(clip.attrs['data-xz-shot']),evidence=String(shot?.content||shot?.prompt||'');
   const match=effects.find(([source])=>new RegExp(source,'u').test(evidence));
   const sound=match?chooseSound(sfx,match[1]):null;
   if(!sound)continue;
   const {start,end}=bounds(clip),at=start+.15;
   if(at<tail)continue;
   const asset=await attachEditingMedia(entry,sound,getFile),length=Math.min(end-at,1.8,await probe(asset.file,'audio'));
   if(length<=.1)continue;
   ops.push({op:'insert',clip:{id:'sfx-'+revisionOf(sound.identity+':'+at).slice(0,16),src:asset.relative,at,time:[0,length],volume:.18,attrs:{title:sound.label}},
    ...(tail?{track:0}:{newTrack:0,newTrackAttrs:{title:'音效'}})});
   tail=at+length;
  }
 }
 if(!sounds.length&&!hasAudio)notes.push('当前素材库没有配乐或音效');
 if(ops.length){
  guard();
  await studio.projectRequest('edit',{method:'POST',body:{base:revisionOf(html).slice(0,16),ops}});
 }
 const final=await readOptional(entry.film);
 const result={applied:ops.length,notes};
 await writeJsonAtomic(entry.manifest,{...meta,baseline:meta.baseline===revisionOf(html)?revisionOf(final):meta.baseline,
  preset:{id:skill,revision:revisionOf(final),result}});
 return result;
}
module.exports={prepareEditingPreset};
