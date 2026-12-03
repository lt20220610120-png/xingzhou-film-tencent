import {storyboardVideoMatcher,storyboardMediaShotId,storyboardVideoLabel,isStoryboardVideoJob,isStoryboardVideoMedia,originalStoryboardVersion} from './storyboardWorkspaces.js';
import {inferDirectorEpisodeNumber} from './scriptImport.js';
export const videoLabelCompare=(a,b)=>String(a||'').localeCompare(String(b||''),'zh-CN',{numeric:true});
export function projectVideoRows(project,tasks=[],media=[]){
 const shots=new Map(),aliases=new Map(),labels=new Map(),matchesVersion=storyboardVideoMatcher(project);
 (project.episodes||[]).filter(e=>e.kind!=='setting'&&e.title!=='设定和小传').forEach((ep,i)=>{
  for(const shot of ep.storyboardPrompts||ep.prompts||[]){
   const row={shotId:shot.id,label:shot.label,episode:Number(String(shot.label||'').match(/^(\d+)-/)?.[1])||inferDirectorEpisodeNumber(ep,i+1),scene:String(shot.label||'').split('-').slice(0,2).join('-')};
   shots.set(shot.id,row);
   if(shot.sourcePromptId)aliases.set(shot.sourcePromptId,row);
   labels.set(shot.label,labels.has(shot.label)?null:row);
  }
 });
 const allowLabelFallback=!project.storyboardVersionId||project.storyboardVersionId===originalStoryboardVersion;
 const exact=id=>shots.get(id)||aliases.get(id);
 const recorded=tasks.filter(t=>t.projectId===project.id&&isStoryboardVideoJob(t)&&matchesVersion(t)).map(t=>{
  const shot=exact(t.shotId)||(!t.shotId&&allowLabelFallback?labels.get(storyboardVideoLabel(t)):null);
  return {...t,localResult:true,...shot,label:shot?.label||t.shotLabel||t.promptLabel||t.scene||'未标号'};
 });
 const local=recorded.filter(t=>!t.projectVideoDeleted);
 const seen=new Set(recorded.map(t=>t.mediaId).filter(Boolean));
 const cloud=media.filter(m=>isStoryboardVideoMedia(m)&&matchesVersion(m)&&(!m.projectId||m.projectId===project.id)&&(!m.project_id||m.project_id===project.id)&&!seen.has(m.id)).flatMap(m=>{
  const id=storyboardMediaShotId(m),label=storyboardVideoLabel(m),legacy=allowLabelFallback?labels.get(label):null;
  const shot=exact(id)||(!id&&legacy?.episode===Number(m.episode)&&legacy?.scene===m.scene?legacy:null);
  if(!shot&&!id&&!label)return [];
  return [{...m,...shot,shotId:shot?.shotId||id,label:shot?.label||label||m.note||m.scene,status:'success',mediaId:m.id}];
 });
 const results=[...local,...cloud];
 for(const shot of shots.values())if(!results.some(r=>r.shotId===shot.shotId))results.push({...shot,id:'waiting:'+shot.shotId,status:'not-started',projectId:project.id,kind:'video'});
 return results.sort((a,b)=>videoLabelCompare(a.label,b.label)||String(a.createdAt||a.created_at||'').localeCompare(String(b.createdAt||b.created_at||'')));
}
export function filterProjectVideos(rows,{episode='',episodes,scene=''}={}){
 const selected=episodes==null&&!episode?null:new Set((episodes??[episode]).map(Number));
 return rows.filter(row=>(!selected||selected.has(Number(row.episode)))&&(!scene||row.scene===scene));
}

export const videoResultKey=row=>row.localResult?'job:'+row.id:'media:'+(row.mediaId||row.id);
export const videoExportId=row=>row.localResult?{jobId:row.id}:{mediaId:row.mediaId||row.id};
const resultTime=row=>Date.parse(row.createdAt||row.created_at||row.submittedAt||row.completedAt||'')||0;
export function groupProjectVideos(rows){
 const groups=new Map();
 for(const row of rows){const episode=Number(row.episode)||Number(String(row.label).split('-')[0])||0,scene=/^\d+-\d+-\d+$/.test(row.label)?row.label.split('-').slice(0,2).join('-'):String(row.scene||''),key=JSON.stringify([episode,scene,row.label]),group=groups.get(key)||{...row,episode,scene,id:key,results:[]};
  if(row.status!=='not-started'&&!group.results.some(r=>videoResultKey(r)===videoResultKey(row)))group.results.push(row);
  groups.set(key,group);
 }
 return [...groups.values()].map(group=>{
  group.results.sort((a,b)=>resultTime(b)-resultTime(a)||String(b.id).localeCompare(String(a.id)));
  const successful=group.results.filter(r=>r.status==='success'),latest=successful[0];
  return {...group,successful,latest,status:latest?'success':group.results[0]?.status||'not-started'};
 }).sort((a,b)=>videoLabelCompare(a.label,b.label));
}
export function selectedProjectVideos(groups,overrides=new Map()){
 return groups.flatMap(group=>overrides.has(group.id)
  ?group.successful.filter(row=>overrides.get(group.id).includes(videoResultKey(row)))
  :group.successful);
}
export function isFullVideoDownload(groups,selected,{episodes,scene}){
 return episodes===null&&!scene&&selected.length===groups.reduce((count,group)=>count+group.successful.length,0);
}
export function shareableProjectVideos(groups,overrides){
 return selectedProjectVideos(groups,overrides).filter(row=>row.localResult&&!row.mediaId);
}
