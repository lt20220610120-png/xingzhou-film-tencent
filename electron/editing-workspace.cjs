const {createHash}=require('node:crypto');

const revisionOf=text=>createHash('sha256').update(text).digest('hex');
const originals=Object.freeze([{id:'episodes',title:'剧集',kind:'episodes'},{id:'highlights',title:'高光',kind:'highlights'}]);
const workspaceKey=({owner,projectId,storyboardVersionId})=>{
 if(!owner||!projectId)throw Error('请先打开有剪辑权限的项目');
 return revisionOf(JSON.stringify([owner,projectId,storyboardVersionId||'original']));
};

function editVersions(custom=[]){
 return [...originals,...custom.filter(row=>row&&['custom','platform'].includes(row.kind))];
}

function episodeSources(episodes,edits){
 return episodes.map(({number,ready})=>{
  const state=edits['episode:'+number];
  if(state?.render)return {episode:number,mode:'reuse',render:state.render};
  return {episode:number,mode:state?.manual?'reuse':ready?'assemble':'missing'};
 });
}

function partitionEpisodes(duration,seconds,boundaries=[],speech=[]){
 if(![30,45].includes(seconds)||!Number.isSafeInteger(duration)||duration<1)throw Error('分集时长不正确');
 const size=seconds*1000, voice=speech.filter(row=>row.end>row.start);
 const picture=new Set(boundaries);
 const points=[...new Set([...boundaries,...voice.flatMap(row=>[row.start,row.end])])]
  .filter(point=>Number.isSafeInteger(point)&&point>0&&point<duration&&!voice.some(row=>row.start<point&&point<row.end));
 const result=[];
 for(let start=0;start<duration;){
  const target=start+size;
  let end=duration;
  if(target<duration){
   const nearby=points.filter(point=>point>start+size*.75&&point<=target+size*.15)
    .sort((a,b)=>Number(picture.has(b))-Number(picture.has(a))||Math.abs(a-target)-Math.abs(b-target)||a-b);
   end=nearby[0]??target;
   if(!nearby.length){
    const speaking=voice.filter(row=>row.start<target&&target<row.end);
    if(speaking.length)end=Math.min(duration,Math.max(...speaking.map(row=>row.end)));
   }
  }
  result.push({start,end});start=end;
 }
 return result;
}

function replaceSources(doc,previous,next){
 const document=structuredClone(doc),replaced=new Set(),skipped=new Set();
 const wanted=new Set(Object.keys(next).filter(id=>previous[id]&&previous[id].source!==next[id].source));
 const eligible=new Map();
 for(const track of document.tracks)for(const clip of track.clips){
  const id=clip.attrs?.['data-xz-shot'];
  if(!wanted.has(id)||clip.src!==previous[id].source)continue;
  if(track.locked||!Array.isArray(clip.time)||clip.time[1]>next[id].duration+.001){skipped.add(id);continue;}
  if(!eligible.has(id))eligible.set(id,[]);
  eligible.get(id).push(clip);
 }
 for(const id of wanted){
  if(skipped.has(id)||!eligible.has(id)){skipped.add(id);continue;}
  for(const clip of eligible.get(id))clip.src=next[id].source;
  replaced.add(id);
 }
 return {document,replaced:[...replaced],skipped:[...skipped]};
}

const escape=value=>String(value??'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[s]);
const second=value=>Math.round(value*1000000)/1000000;
function filmDocument({title,width,height,clips=[]}){
 let offset=0;
 const segments=clips.map(clip=>{
  const at=clip.at??offset,inPoint=clip.inPoint??0;
  offset=at+clip.duration;
  const tag=clip.kind==='audio'?'audio':clip.kind==='image'?'img':'video';
  const data=clip.shotId?' data-xz-shot="'+escape(clip.shotId)+'"':'';
  const markup='<'+tag+' id="'+escape(clip.id)+'" title="'+escape(clip.title||clip.shotId||clip.id)+'"'+data+
   ' at="'+second(at)+'" src="'+escape(clip.src)+'#t='+second(inPoint)+','+second(inPoint+clip.duration)+'">';
  return tag==='img'?markup:markup+'</'+tag+'>';
 }).join('\n');
 return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width='+width+', height='+height+
  '"><title>'+escape(title)+'</title><style>body{background:#000}</style></head><body>\n<section id="picture" title="画面">\n'+segments+'\n</section>\n</body></html>\n';
}

module.exports={workspaceKey,editVersions,episodeSources,partitionEpisodes,replaceSources,revisionOf,filmDocument};
