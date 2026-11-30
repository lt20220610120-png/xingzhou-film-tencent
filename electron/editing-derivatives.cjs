const fs=require('node:fs/promises');
const path=require('node:path');
const {partitionEpisodes,filmDocument,revisionOf}=require('./editing-workspace.cjs');
const {writeFilmAtomic,readJson}=require('./editing-project-store.cjs');
const {writeJsonAtomic}=require('./atomic-json.cjs');
const {verifiedDataFile,containedDirectory}=require('./workspace-file.cjs');
const {writeVtt}=require('./editing-caption.cjs');

const asMs=seconds=>Math.round(seconds*1000);
const audioType=/\.(?:wav|mp3|m4a|aac|ogg|flac)$/i;
const videoType=/\.(?:mp4|mov|webm|m4v)$/i;
async function linkFile(source,dest){
 try{await fs.link(source,dest);}
 catch(error){
  if(error.code==='EEXIST')return;
  try{await fs.copyFile(source,dest,require('node:fs').constants.COPYFILE_EXCL);}
  catch(copy){if(copy.code!=='EEXIST')throw copy;}
 }
}
async function sourceSoundTracks(source,part,entry,ordinal){
 const tracks=[];
 for(const [index,track] of (source.film?.tracks||[]).entries()){
  if(track.hidden||track.muted)continue;
  const role=/音效|sfx/i.test(track.attrs?.title||'')?'sfx':/背景音乐|配乐|music/i.test(track.attrs?.title||'')?'music':'voice';
  const clips=[];
  for(const clip of track.clips){
   if(clip.volume===0||!Array.isArray(clip.time)||!audioType.test(clip.src)&&!videoType.test(clip.src))continue;
   const at=source.start+asMs(clip.at||0),rate=clip.speed||1;
   const from=Math.max(at,part.start),to=Math.min(at+asMs((clip.time[1]-clip.time[0])/rate),part.end);
   if(to-from<35)continue;
   const input=await verifiedDataFile(path.resolve(source.directory,clip.src),source.directory);
   const type=videoType.test(clip.src)?'footage':role;
   const folder=await containedDirectory(entry.dir,['assets','audio',type]);
   const name=revisionOf(input).slice(0,26)+path.extname(input).toLowerCase();
   await linkFile(input,path.join(folder,name));
   clips.push({id:'stem-'+ordinal+'-'+revisionOf(clip.id+':'+index).slice(0,18),src:'assets/audio/'+type+'/'+name,
    at:(from-part.start)/1000,time:[clip.time[0]+(from-at)*rate/1000,clip.time[0]+(to-at)*rate/1000],
    ...(type==='footage'?{sound:true}:{}),...(clip.volume!==undefined?{volume:clip.volume}:{}),
    ...(rate!==1?{speed:rate}:{}),...(clip.overrides?{overrides:clip.overrides}:{}),attrs:clip.attrs});
  }
  if(clips.length)tracks.push({attrs:{title:track.attrs?.title||'原片声音'},clips});
 }
 return tracks;
}
async function derivePlatformVersion({sources,edition,store,resolveSource,guard,aspect,parser}){
 const resolved=[];
 let duration=0;
 const boundaries=[],speech=[];
 for(const row of sources){
  guard();
  if(row.mode==='missing')throw Error('第'+row.episode+'集尚缺分镜视频，补齐后可重新分集');
  const rendered=await resolveSource(row);
  if(!Number.isFinite(rendered.duration)||rendered.duration<=0)throw Error('第'+row.episode+'集的成片时长无效');
  const end=duration+asMs(rendered.duration);
  for(const point of rendered.cuts||[])if(point>0&&point<rendered.duration)boundaries.push(duration+asMs(point));
  for(const line of rendered.cues||[])speech.push({start:duration+asMs(line.start),end:duration+asMs(line.end),text:line.text});
  resolved.push({...rendered,episode:row.episode,start:duration,end});
  duration=end;boundaries.push(end);
 }
 if(!resolved.length)throw Error('还没有可用于重切分集的剧集');
 const plan=partitionEpisodes(duration,edition.seconds,boundaries,speech);
 const index=await store.read();
 const previous=index.entries[edition.id]||[];
 for(const [i,part] of plan.entries()){
  const id='part:'+(i+1),entry=await store.entry(id,edition.id),meta=await readJson(entry.manifest);
  const prior=await store.entryStatus(entry);
  if(prior.manual||prior.accepted)continue;
  const clips=[],sound=[],assets=await containedDirectory(entry.dir,['assets']);
  for(const source of resolved){
   const start=Math.max(part.start,source.start),end=Math.min(part.end,source.end);
   if(start>=end)continue;
   const basename='edited-'+source.episode+'-'+revisionOf(source.file).slice(0,16)+'.mp4';
   const dest=path.join(assets,basename);
   await verifiedDataFile(source.file,store.root);
   await linkFile(source.file,dest);
   sound.push(...await sourceSoundTracks(source,part,entry,source.episode));
   clips.push({id:'episode-'+source.episode,src:'assets/'+basename,inPoint:(start-source.start)/1000,duration:(end-start)/1000});
  }
  const title='第'+(i+1)+'段';let html=filmDocument({title,width:aspect==='16:9'?1920:1080,height:aspect==='16:9'?1080:1920,clips});
  if(sound.length){
   const {doc}=parser.readFilmFile(html);
   for(const clip of doc.tracks[0].clips)clip.volume=0;
   doc.tracks.push(...sound);
   html=parser.filmHtml(doc,html);
   if(parser.readFilmFile(html).problems.length)throw Error(title+'的分轨时间轴没有通过 OpenFilm 校验');
  }
  guard();
  await writeFilmAtomic(entry.film,html);
  const lines=speech.filter(row=>row.start<part.end&&row.end>part.start).map(row=>({
   start:(Math.max(row.start,part.start)-part.start)/1000,end:(Math.min(row.end,part.end)-part.start)/1000,text:row.text,
  }));
  const subtitle=lines.length?await writeVtt(entry,lines):null;
  await writeJsonAtomic(entry.manifest,{...meta,baseline:revisionOf(html),derived:true,subtitle});

 }
 index.entries[edition.id]=[...plan.map((_,i)=>({id:'part:'+(i+1),title:'第'+(i+1)+'段'})),...previous.slice(plan.length)];
 index.derivations={...index.derivations,[edition.id]:sources.map(({episode,mode})=>({episode,mode}))};
 await store.save(index);
 return {reused:sources.filter(row=>row.mode==='reuse').map(row=>row.episode),
  assembled:sources.filter(row=>row.mode==='assemble').map(row=>row.episode),count:plan.length};
}

module.exports={derivePlatformVersion};
