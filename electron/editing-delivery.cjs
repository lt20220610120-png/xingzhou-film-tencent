const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {readJson}=require('./editing-project-store.cjs');
const {readVtt,vtt}=require('./editing-caption.cjs');
const {containedDirectory,verifiedDataFile}=require('./workspace-file.cjs');

const formats=Object.freeze(['mp4','wav','jianying','capcut','premiere','fcp','srt','vtt']);
const nle={jianying:'jianying',capcut:'capcut',premiere:'xml',fcp:'fcpxml'};
function exportRequests(selection,skill){
 if(!Array.isArray(selection)||!selection.length||selection.some(value=>!formats.includes(value)))throw Error('请选择有效的导出格式');
 return [...new Set(selection)].map(format=>{
  if(format==='mp4')return {kind:'video',name:'film',codec:'h264',burnSubtitles:true,hardware:false,workers:1,
   ...(skill==='company'?{loudness:-14}:{})};
  if(format==='wav')return {kind:'audio',name:'audio',format:'wav',mix:false,stems:true};
  if(nle[format])return {kind:'nle',name:format,format:nle[format],audio:'clips',media:'copy',subtitles:true};
  return {kind:'subtitles',name:'captions',format};
 });
}

async function deliverEditing({runtime,entry,selection,skill,signal,onProgress=()=>{}}){
 const folder=await containedDirectory(entry.dir,['deliveries',randomUUID()]);
 const meta=await readJson(entry.manifest||path.join(entry.dir,'bindings.json'));
 const overlays=meta?.derived&&meta.subtitle?await verifiedDataFile(path.resolve(entry.dir,meta.subtitle),entry.dir):null;
 const files=[];
 if(overlays){
  const cues=readVtt(await fs.readFile(overlays,'utf8'));
  for(const format of selection.filter(value=>['srt','vtt'].includes(value))){
   const out=path.join(folder,'captions.'+format);
   let body=vtt(cues);
   if(format==='srt')body=body.split('\n\n').slice(2).filter(chunk=>chunk.trim()).map((chunk,i)=>(i+1)+'\n'+chunk.replace(
    /(\d{2}:\d{2}:\d{2})\.(\d{3})/g,'$1,$2')).join('\n\n')+'\n';
   await fs.writeFile(out,body,{flag:'wx'});files.push({kind:'subtitles',file:out});
  }
 }
 const requests=exportRequests(selection,skill).filter(row=>!overlays||row.kind!=='subtitles');
 if(!requests.length)return {folder,outputs:files,errors:[]};
 let rows=[];
 try{
  const {exports}=await runtime.projectRequest('exports',{method:'POST',body:{jobs:requests,folder},requestSignal:signal});
  if(!Array.isArray(exports)||!exports.length)throw Error('OpenFilm 未接受导出请求');
  rows=exports;
  const deadline=Date.now()+60*60*1000;
  while(Date.now()<deadline){
   signal?.throwIfAborted();
   const receipt=await runtime.projectRequest('exports?view=queue',{requestSignal:signal});
   const byId=new Map(receipt.exports.map(row=>[row.id,row]));
   rows=rows.map(row=>byId.get(row.id)||row);
   const finished=rows.filter(row=>['done','failed','cancelled'].includes(row.status));
   onProgress({finished:finished.length,total:rows.length});
   if(finished.length===rows.length){
    const outputs=[...files],errors=[];
    for(const row of rows){
     if(row.status!=='done'){errors.push(String(row.error||row.status).slice(0,250));continue;}
     for(const output of row.outputs||[]){
      const source=typeof output==='string'?output:output.path;
      if(!source)continue;
      let files=[];
      const inside=await fs.realpath(source),rel=path.relative(folder,inside);
      if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('OpenFilm 导出结果未保存到当前批次目录');
      const stat=await fs.stat(inside);
      if(stat.isDirectory())files=[inside];else if(stat.isFile())files=[await verifiedDataFile(inside,folder)];
      for(const file of files)outputs.push({kind:row.kind,file});
     }
    }
    return {folder,outputs,errors};
   }
   await delay(350,undefined,{signal});
  }
  throw Error('等待 OpenFilm 导出超时');
 }finally{
  if(!signal?.aborted)await Promise.allSettled(rows.filter(row=>!['done','failed','cancelled'].includes(row.status)).map(row=>
   runtime.projectRequest('exports/'+encodeURIComponent(row.id),{method:'DELETE',timeout:1800})));
 }
}

module.exports={formats,exportRequests,deliverEditing};
