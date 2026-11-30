const fs=require('node:fs/promises');
const path=require('node:path');
const {promisify}=require('node:util');
const {execFile}=require('node:child_process');
const {revisionOf}=require('./editing-workspace.cjs');
const {attachEditingMedia,readOptional}=require('./editing-project-store.cjs');
const {filmCues,ffmpegOf,runOptions}=require('./editing-caption.cjs');
const {verifiedDataFile}=require('./workspace-file.cjs');

const run=promisify(execFile);
const numbered=(value,min,max)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;
async function applyEditingProposal({entry,parser,studio,proposal,library,getFile,probe,guard}){
 const html=await readOptional(entry.film);
 if(!html||revisionOf(html)!==proposal.base)throw Error('剪辑已改变，本次建议需重新核对');
 const {doc,problems}=parser.readFilmFile(html);
 if(problems.length)throw Error('当前工程的时间轴需核对');
 const pending=[];
 for(const row of proposal.edits){
  if(row?.kind==='insert'){
   const media=library.materials.find(asset=>asset.identity===row.materialId);
   if(!media||!numbered(row.at,0,86400)||!numbered(row.from,0,86400)||!numbered(row.to,row.from+.04,86400))throw Error('建议引用的素材或入出点无效');
   const item=await attachEditingMedia(entry,media,getFile);
   const duration=media.kind==='image'?86400:await probe(item.file,media.kind);
   if(row.to>duration+.001)throw Error('建议超出素材时长，请核对入出点');
   const clip={id:'assistant-'+revisionOf(proposal.id+':'+pending.length).slice(0,16),src:item.relative,at:row.at,
    time:[row.from,row.to],attrs:{title:media.label||'剪辑素材'},...(media.kind==='audio'&&numbered(row.volume,0,2)?{volume:row.volume}:{})};
   pending.push({op:'insert',newTrack:0,newTrackAttrs:{title:media.kind==='audio'?'音频建议':'剪辑建议'},clip});
   continue;
  }
  const track=doc.tracks.find(item=>item.clips.some(clip=>clip.id===row?.clipId));
  const clip=track?.clips.find(item=>item.id===row.clipId);
  if(!clip||track.locked)throw Error('建议涉及不存在或已锁定的片段');
  if(row.kind==='volume'&&numbered(row.volume,0,4))pending.push({op:'set',clip:clip.id,field:'volume',value:row.volume});
  else if(row.kind==='trim'&&Array.isArray(clip.time)&&numbered(row.from,clip.time[0],clip.time[1])&&
   numbered(row.to,row.from+.04,clip.time[1]))pending.push({op:'set',clip:clip.id,field:'time',value:[row.from,row.to]});
  else throw Error('建议包含未经支持的编辑操作或越界剪点');
 }
 if(!pending.length)throw Error('没有可应用的剪辑操作');
 guard();
 await studio.projectRequest('edit',{method:'POST',body:{base:proposal.base.slice(0,16),ops:pending}});
 return {applied:pending.length};
}

async function reviewFilm({film,entry,installation,signal,isCurrent}){
 const signals=await filmCues(entry,film),issues=[],seen=new Set();
 let previous=null;
 for(const line of signals){
  if(previous&&line.start<previous.end)issues.push({at:line.start,issue:'字幕时间重叠'});
  if(/([，。！？])\1/.test(line.text))issues.push({at:line.start,issue:'重复标点，建议核对字幕'});
  previous=line;
 }
 for(const clip of film.tracks.filter(row=>!row.hidden).flatMap(row=>row.clips)){
  if(!/\.(?:mp4|mov|webm)$/i.test(clip.src)||!Array.isArray(clip.time))continue;
  isCurrent();
  const id=JSON.stringify([clip.src,clip.time]);
  if(seen.has(id))issues.push({at:clip.at||0,issue:'同一片源区间重复使用，请核对'});
  seen.add(id);
  const file=await verifiedDataFile(path.resolve(entry.dir,clip.src),entry.dir);
  const {stderr}=await run(ffmpegOf(installation),['-hide_banner','-nostdin','-ss',String(clip.time[0]),'-i',file,
   '-t',String(clip.time[1]-clip.time[0]),'-an','-vf','blackdetect=d=0.09:pix_th=0.10','-f','null','-'],
  {...runOptions(signal),timeout:90000});
  for(const match of stderr.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)/g))
   issues.push({at:(clip.at||0)+Number(match[1])/(clip.speed||1),issue:'检测到黑画面，请区分转场与闪黑'});
 }
 return {issues:issues.sort((a,b)=>a.at-b.at).slice(0,100)};
}
module.exports={applyEditingProposal,reviewFilm};
