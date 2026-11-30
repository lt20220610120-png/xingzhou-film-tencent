const fs=require('node:fs/promises');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {tmpdir}=require('node:os');
const {randomUUID}=require('node:crypto');
const {verifiedDataFile,containedDirectory}=require('./workspace-file.cjs');
const {revisionOf}=require('./editing-workspace.cjs');
const run=promisify(execFile);
const missing=error=>{if(error.code==='ENOENT')return null;throw error;};

const timestamp=seconds=>{
 const ms=Math.max(0,Math.round(seconds*1000));
 const pair=value=>String(value).padStart(2,'0');
 return pair(Math.floor(ms/3600000))+':'+pair(Math.floor(ms/60000)%60)+':'+pair(Math.floor(ms/1000)%60)+'.'+String(ms%1000).padStart(3,'0');
};
function vtt(cues){
 return 'WEBVTT\n\nNOTE Each cue is one subtitle, as cut by hand in OpenFilm Studio.\n\n'+cues.map(row=>
  timestamp(row.start)+' --> '+timestamp(row.end)+'\n'+row.text.replace(/[\r\n]/g,' ').replace(/-->/g,'→')).join('\n\n')+'\n';
}
function subtitleLimit(skill){return skill==='overseas'?38:skill==='company'?11:8;}
function wordCues(words,{skill,from,to,at=0,speed=1}){
 const limit=subtitleLimit(skill);
 const result=[];
 let current=null;
 const flush=()=>{if(current?.text.trim())result.push({...current,text:current.text.trim()});current=null;};
 for(const row of words){
  const start=Math.max(from,row.start),end=Math.min(to,row.end);
  const text=String(row.word||'').replace(skill==='company'?/[，。；！？、：、“”‘’]/g:/$^/,'');
  if(!text.trim()||!Number.isFinite(start)||!Number.isFinite(end)||end<=start)continue;
  const placement=at+(start-from)/speed,out=at+(end-from)/speed;
  if(current&&([...current.text,...text].length>limit||placement-current.end>.45))flush();
  if(!current)current={start:placement,end:out,text};
  else{current.end=Math.max(current.end,out);current.text+=text;}
 }
 flush();
 return result;
}
const ffmpegOf=installation=>installation.resources?path.join(installation.resources,'runtime','ffmpeg',process.platform==='win32'?'ffmpeg.exe':'ffmpeg'):'ffmpeg';
const ffprobeOf=installation=>installation.resources?path.join(installation.resources,'runtime','ffmpeg',process.platform==='win32'?'ffprobe.exe':'ffprobe'):'ffprobe';
const runOptions=signal=>({windowsHide:true,signal,maxBuffer:12*1024*1024,timeout:600000,encoding:'utf8'});

async function offlineTranscriber(){
 const base=process.env.LOCALAPPDATA||'';
 const choices=[process.env.XINGZHOU_EDITING_ASR_PYTHON,path.join(base,'xingzhou-harness','asr','Scripts','python.exe')];
 for(const candidate of choices.filter(Boolean))if((await fs.stat(candidate).catch(missing))?.isFile())return candidate;
 throw Error('未找到本机语音识别环境。请配置 faster-whisper 和本地模型。');
}

async function transcribeFilm({film,entry,installation,skill,signal}){
 const python=await offlineTranscriber();
 const work=await fs.mkdtemp(path.join(tmpdir(),'xz-edit-captions-'));
 try{
  const script=path.join(work,'offline-caption.py');
  await fs.copyFile(path.join(__dirname,'editing-skills','offline-caption.py'),script);
  const cache=new Map(),cues=[];
  const dialogue=film.tracks.filter(track=>!track.muted&&!track.hidden).flatMap(track=>track.clips)
   .filter(clip=>clip.volume!==0&&/\.(?:mp4|mov|webm|m4v)$/i.test(clip.src)&&Array.isArray(clip.time));
  for(const clip of dialogue){
   signal.throwIfAborted();
   if(!cache.has(clip.src)){
    const source=await verifiedDataFile(path.resolve(entry.dir,clip.src),entry.dir);
    const file=path.join(work,randomUUID()+'.wav');
    const audio=await run(ffprobeOf(installation),['-v','error','-select_streams','a:0','-show_entries','stream=codec_type','-of','csv=p=0',source],runOptions(signal));
    if(!audio.stdout.trim()){cache.set(clip.src,[]);continue;}
    await run(ffmpegOf(installation),['-hide_banner','-loglevel','error','-nostdin','-i',source,'-map','0:a:0','-ar','16000','-ac','1','-c:a','pcm_s16le',file],runOptions(signal));
    const model=process.env.XINGZHOU_EDITING_ASR_MODEL||'small';
    let value;
    try{value=JSON.parse((await run(python,['-X','utf8',script,file,model,skill==='overseas'?'auto':'zh'],runOptions(signal))).stdout);}
    catch(error){if(signal.aborted)throw error;throw Error('本机语音转写未完成，请核对 faster-whisper 与离线模型。');}
    if(!Array.isArray(value.words))throw Error('本机语音转写结果不完整');
    await fs.writeFile(path.join(work,revisionOf(clip.src).slice(0,16)+'.json'),JSON.stringify(value));
    cache.set(clip.src,value.words);
   }
   cues.push(...wordCues(cache.get(clip.src),{skill,from:clip.time[0],to:clip.time[1],at:clip.at||0,speed:clip.speed||1}));
  }
  return cues.sort((a,b)=>a.start-b.start).filter((row,i,all)=>!i||all[i-1].end<=row.start);
 }finally{await fs.rm(work,{recursive:true,force:true,maxRetries:2}).catch(()=>{});}
}

async function writeVtt(entry,cues){
 if(!cues.length)throw Error('所选镜头未识别到带时间戳的对白');
 const folder=await containedDirectory(entry.dir,['captions']);
 const text=vtt(cues),name='xz-'+revisionOf(text).slice(0,20)+'.vtt';
 await fs.writeFile(path.join(folder,name),text,{flag:'wx'}).catch(error=>{if(error.code!=='EEXIST')throw error;});
 return 'captions/'+name;
}

const fromTime=input=>input.split(':').reverse().reduce((sum,part,index)=>sum+Number(part)*60**index,0);
function readVtt(value){
 const cue=/^(\d{2}:\d{2}:\d{2}\.\d{3}) --> (\d{2}:\d{2}:\d{2}\.\d{3})[^\n]*\n([^\n]+(?:\n(?!\n)[^\n]+)*)/gm;
 return [...String(value).replace(/\r/g,'').matchAll(cue)].map(match=>({start:fromTime(match[1]),end:fromTime(match[2]),text:match[3]}));
}

async function filmCues(entry,film){
 const rows=[];
 for(const track of film.tracks){
  if(!track.captions?.src||track.hidden)continue;
  const file=await verifiedDataFile(path.resolve(entry.dir,track.captions.src),entry.dir);
  rows.push(...readVtt(await fs.readFile(file,'utf8')));
 }
 return rows;
}
module.exports={wordCues,vtt,readVtt,transcribeFilm,writeVtt,filmCues,ffmpegOf,runOptions};
