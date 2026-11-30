const originalStoryboardVersion='legacy';
const storyboardWorkspaceFields=[
 'storyboardPrompts','storyboardDeletedPromptIds','storyboardShotCounters','storyboardDefaultSettings','storyboardWorkspacePolicy',
];

function storyboardVersionKey(versionId){
 if(!versionId||versionId===originalStoryboardVersion||String(versionId).startsWith('edition:original:'))return originalStoryboardVersion;
 if(typeof versionId!=='string'||!/^(?:edition:[A-Za-z0-9:_-]{1,180}|v-[A-Za-z0-9_-]{1,180})$/.test(versionId)){
  throw Object.assign(new Error('提示词工作区版本无效'),{status:400});
 }
 return versionId;
}

const shotVersion=shot=>{
 const version=shot.storyboardVersionId||shot.generationConfig?.bindingVersionId;
 return /^edition:[A-Za-z0-9:_-]{1,180}$/.test(version||'')?storyboardVersionKey(version):originalStoryboardVersion;
};

function migrateStoryboardWorkspaces(episode){
 const legacy=episode.storyboardPrompts;
 if(!Array.isArray(legacy)||!legacy.some(shot=>shotVersion(shot)!==originalStoryboardVersion))return episode;
 const editions={...episode.storyboardEditions},original=[];
 for(const shot of legacy){
  const key=shotVersion(shot);
  if(key===originalStoryboardVersion){original.push(shot);continue;}
  const work=editions[key]||{storyboardPrompts:[],storyboardWorkspacePolicy:'published'};
  if(!(work.storyboardPrompts||[]).some(row=>row.id===shot.id))editions[key]={...work,storyboardPrompts:[...(work.storyboardPrompts||[]),shot]};
 }
 return {...episode,storyboardPrompts:original,storyboardEditions:editions};
}

function preserveStoryboardWorkspaces(current,incoming){
 const existing=new Map((current||[]).map(episode=>[episode.id,migrateStoryboardWorkspaces(episode)]));
 return (incoming||[]).map(episode=>{
  const {storyboardEditions,...fields}=episode;
  const stored=existing.get(episode.id);
  return stored?.storyboardEditions?{...fields,storyboardEditions:stored.storyboardEditions}:fields;
 });
}

function originalStoryboardSources(episode){
 const selected=episode.promptEditionId;
 if(!selected||selected.startsWith('original:')||selected==='legacy')return episode.prompts||[];
 const original=(episode.promptEditions||[]).find(row=>row.id.startsWith('original:'))||(episode.collaborationEditions||[]).find(row=>row.id==='legacy');
 return original?.work?.prompts||(episode.collaborationEditions||[]).find(row=>row.id===original?.id)?.work?.prompts||[];
}

function storyboardWorkspaceEpisode(episode,versionId){
 const key=storyboardVersionKey(versionId),next=migrateStoryboardWorkspaces(episode);
 if(key===originalStoryboardVersion){
  const prompts=originalStoryboardSources(next);
  return prompts===next.prompts?next:{...next,prompts,storyboardPrompts:next.storyboardPrompts||prompts};
 }
 const {storyboardEditions,...base}=next;
 for(const field of storyboardWorkspaceFields)delete base[field];
 const editionId=key.startsWith('edition:')?key.slice(8):null;
 const source=editionId?(next.promptEditionId===editionId?next.prompts:
  next.promptEditions?.find(row=>row.id===editionId)?.work?.prompts||next.collaborationEditions?.find(row=>row.id===editionId)?.work?.prompts):null;
 return {...base,prompts:source||[],deletedPromptIds:[],shotCounters:{},storyboardPrompts:[],
  storyboardWorkspacePolicy:'published',...storyboardEditions?.[key]};
}

function storyboardWorkspaceProject(project,versionId){
 const key=storyboardVersionKey(versionId);
 if(project.storyboardVersionId===key)return project;
 const episodes=(project.episodes||[]).map(migrateStoryboardWorkspaces),publicationVersions=new Map();
 for(const ep of episodes)for(const [version,workspace] of [[originalStoryboardVersion,ep],...Object.entries(ep.storyboardEditions||{})]){
  for(const shot of workspace.storyboardPrompts||[]){
   const id=shot.storyboardPublicationId;
   if(id)publicationVersions.set(id,publicationVersions.has(id)&&publicationVersions.get(id)!==version?null:version);
  }
 }
 return {...project,storyboardVersionId:key,storyboardPublicationVersions:publicationVersions,episodes:episodes.map(ep=>storyboardWorkspaceEpisode(ep,key))};
}

const storyboardMediaShotId=row=>row.shotId||String(row.note||'').match(/\[shot:([^\]]+)\]/)?.[1];
function storyboardVideoMatcher(project){
 const scope=project.storyboardVersionId;
 if(!scope)return ()=>true;
 const shots=new Set((project.episodes||[]).flatMap(ep=>(ep.storyboardPrompts||ep.prompts||[]).flatMap(row=>[row.id,...(row.sourcePromptId?[row.sourcePromptId]:[])])));
 return row=>{
  const explicit=row.storyboardVersionId||String(row.note||'').match(/\[prompt-version:([^\]]+)\]/)?.[1];
  if(explicit)return explicit===scope;
  const saved=project.storyboardPublicationVersions?.get(row.storyboardPublicationId);
  if(saved)return saved===scope;
  if(scope!==originalStoryboardVersion)return shots.has(storyboardMediaShotId(row))&&String(storyboardMediaShotId(row)).startsWith('sbv:');
  return !String(storyboardMediaShotId(row)||'').startsWith('sbv:');
 };
}

// Legacy storyboard jobs carried the project identity, while linked prompt
// books normally recorded bindingProjectId. Respect an explicit result domain.
function isStoryboardVideoJob(job){
 if(job?.kind!=='video'||!job.projectId)return false;
 if(job.resultDomain)return job.resultDomain==='storyboard';
 return !job.promptBookId||Boolean(job.storyboardEdit||job.storyboardVersionId||job.storyboardPublicationId||job.storyboardBatchRunId);
}
function isGenerationWorkspaceJob(job){
 return job?.resultDomain?job.resultDomain==='generation':!job?.projectId||Boolean(job.promptBookId&&!isStoryboardVideoJob(job));
}
const storyboardVideoLabel=row=>String(row.shotLabel||row.note||'').match(/^(\d+-\d+-\d+)(?:$|\s+\[generation:|\s+\[shot:)/)?.[1];
const isStoryboardVideoMedia=row=>row?.kind==='video'&&Boolean(storyboardMediaShotId(row)||storyboardVideoLabel(row));

module.exports={originalStoryboardVersion,storyboardWorkspaceFields,storyboardVersionKey,migrateStoryboardWorkspaces,preserveStoryboardWorkspaces,originalStoryboardSources,storyboardWorkspaceEpisode,storyboardWorkspaceProject,storyboardMediaShotId,storyboardVideoMatcher,isStoryboardVideoJob,isGenerationWorkspaceJob,storyboardVideoLabel,isStoryboardVideoMedia};
