import {createInitialState} from '../../core/projectStore.js';


const params=new URLSearchParams(location.search);
const account={id:params.get('account')||'nav240-isolated',username:'隔离用户',roles:['creator','director'],isAdmin:true,activeRole:'director'};
const directory='nav240-isolated-directory';
const projectId='nav240-project';
const alternate='nav240-short',original='original:nav240-director';
const qa=window.nav240={paid:[],calls:{},sharedWrites:[],holdProject:params.has('hold')};
let releaseProject;
const projectGate=new Promise(resolve=>{releaseProject=resolve;});
qa.releaseProject=()=>{qa.holdProject=false;releaseProject();};
const preserved={
 'xz-shot-draft:nav240-sample':JSON.stringify({dirty:true,value:{prompt:'未保存分镜样本'}}),
 'xz-asset-drafts:nav240-sample':JSON.stringify({description:'未保存资产样本'}),
 'xz-art-analysis:nav240-sample':JSON.stringify({checkpoint:'隔离付费分析检查点'}),
 'xz-asset-image-recovery:nav240-sample':JSON.stringify({taskId:'待原任务恢复'}),
 'xz-libtv-slot:nav240-sample':JSON.stringify({sealed:'隔离凭据样本'}),
};
const storage=localStorage;
const originalSet=Storage.prototype.setItem;
const raw=Object.fromEntries(['setItem','getItem','removeItem','key'].map(name=>[name,Storage.prototype[name].bind(storage)]));
const snapshotPrefix='xz-cloud-snapshot:';
const cacheKey=suffix=>snapshotPrefix+encodeURIComponent(account.id)+':'+directory+':'+suffix;
let quota=Infinity,refuse=false;
const storageWrites=[];
const storageCost=()=>Array.from({length:storage.length},(_,index)=>raw.key(index)).reduce((sum,key)=>sum+key.length+raw.getItem(key).length,0);
Storage.prototype.setItem=function(key,value){
 if(this===storage&&Number.isFinite(quota)){
  const prior=raw.getItem(key),added=value.length+(prior===null?key.length:-prior.length);
  if(refuse||storageCost()+added>quota){
   storageWrites.push(['blocked',key]);
   throw new DOMException('隔离模拟配额耗尽','QuotaExceededError');
  }
  storageWrites.push(['saved',key]);
 }
 return originalSet.call(this,key,value);
};
qa.storageState=()=>Object.fromEntries(Array.from({length:storage.length},(_,i)=>raw.key(i)).map(key=>[key,raw.getItem(key)]));
qa.populateQuota=(hard=false)=>{
 quota=Infinity;
 for(const [key,value] of Object.entries(preserved))raw.setItem(key,value);
 const first=cacheKey('project-quota-oldest'),second=cacheKey('assets-quota-old'),fresh=cacheKey('project-quota-fresh');
 for(const [key,age] of [[fresh,5],[second,500],[first,2000]])raw.setItem(key,JSON.stringify({savedAt:Date.now()-age,value:{body:'X'.repeat(1450)}}));
 storageWrites.length=0;quota=storageCost();refuse=hard;
 return {first,second,fresh,preserved};
};
qa.removeSnapshots=()=>{for(const key of Object.keys(qa.storageState()))if(key.startsWith(snapshotPrefix))raw.removeItem(key);};
qa.storageWrites=()=>storageWrites.slice();
qa.releaseQuota=()=>{quota=Infinity;refuse=false;};
qa.tryCritical=key=>{try{storage.setItem(key,'Y'.repeat(8000));return 'saved';}catch(error){return error.name;}};

const videoModel={
 id:'nav240-video',name:'隔离视频模型',kind:'video',ratios:['16:9'],durations:[5,10],resolutions:['720p'],
 maxImages:8,maxAudios:2,maxVideos:2,schema:{properties:{modeType:{items:{text2video:[0,0],mixed2video:[1,10]}},
 ratio:{enum:['16:9'],default:'16:9'},duration:{min:5,max:10,default:5},resolution:{enum:['720p'],default:'720p'}},
 config:{settings:['ratio','duration','resolution']}},
};
const imageModel={id:'nav240-image',name:'隔离 LibTV 图片',kind:'image',schema:{properties:{}}};
const slot=id=>({libtvOwnerKey:'nav240-owner',libtvSlotId:'slot-'+id,libtvIdentity:'space-'+id,libtvSpaceName:'隔离空间 '+id});
const mediaProfiles=[
 {id:'nav240-libtv-video',name:'隔离 LibTV 视频',kind:'video',provider:'libtv',model:videoModel.id,modelCatalog:[videoModel],...slot('a')},
 {id:'nav240-plain-image',name:'隔离默认生图',kind:'image',model:'nav240-plain-image',endpoint:'https://fixture.invalid',apiKey:'mock'},
 {id:'nav240-libtv-image',name:'隔离 LibTV 生图',kind:'image',provider:'libtv',model:imageModel.id,modelCatalog:[imageModel],...slot('a')},
];
const full=Array.from({length:25},(_,index)=>{
 const number=index+1;
 const content=number+'-1 客厅 日 内\n甲：这里是一号场。\n'+number+'-2 门口 夜 外\n乙：这里是二号场。';
 const items=(short=false)=>[1,2].flatMap(scene=>Array.from({length:scene===2?4:1},(_,shotIndex)=>{
  const id=[number,scene,shotIndex+1].join('-');
  const text=(short?'短版正文 ':'原版正文 ')+id;
  return {id:(short?'short-':'long-')+id,sourcePromptId:'source-'+id,label:id,content:text,sourceContent:text,
   storyboardPublicationId:short?'nav240-short-publication':'nav240-original-publication',
   generationConfig:{profileId:'nav240-libtv-video',model:videoModel.id,ratio:'16:9',resolution:'720p',duration:5,durationMode:'uniform',references:[]}};
 }));
 const long=items(),short=items(true),prompts=rows=>rows.map(row=>({id:row.sourcePromptId,label:row.label,content:row.content}));
 return {id:'episode-'+number,title:'第'+number+'集',episodeNumber:number,content,prompts:prompts(short),promptEditionId:alternate,
  promptEditions:[{id:original,name:'原版分镜',work:{prompts:prompts(long)}},{id:alternate,name:'替换版分镜'}],
  storyboardPrompts:long,storyboardWorkspacePolicy:'published',
  storyboardEditions:{['edition:'+alternate]:{storyboardPrompts:short,storyboardWorkspacePolicy:'published'}}};
});
const other={id:'nav240-other',name:'第二个隔离项目',owner_name:'qa',myRole:'producer',storageMode:'local',episodes:full};
const episodes=full.flatMap(ep=>{
 if(ep.episodeNumber!==12)return [ep];
 if(params.has('deleted'))return [];
 if(params.has('changed-episode-id'))return [{...ep,id:'replacement-episode-12'}];
 if(!params.has('deleted-scene'))return [ep];
 const retain=rows=>rows.filter(row=>row.label.startsWith('12-1-'));
 const edited={...ep,content:ep.content.split('\n12-2')[0],storyboardPrompts:retain(ep.storyboardPrompts)};
 const short=ep.storyboardEditions['edition:'+alternate];
 return [{...edited,storyboardEditions:{['edition:'+alternate]:{...short,storyboardPrompts:retain(short.storyboardPrompts)}}}];
});
const project={...other,id:projectId,name:'25集隔离本机项目',episodes};
const asset={id:'fixture-asset',name:'【隔离人物-便服】',category:'character',first_episode:1,episodes:[1,12],sceneIds:['1-1','12-2'],description:'隔离人物资产'};
const director={id:'nav240-director',name:'隔离导演项目',episodes:full.slice(0,1),masterScript:full[0].content};
const state={...createInitialState(),directorProjects:[director],mediaProfiles,activeVideoApiId:mediaProfiles[0].id,activeImageApiId:mediaProfiles[1].id};
const currentProject=id=>id===other.id?other:project;
if(params.has('empty-cache')){
 const episodes=params.has('partial-cache')?full.filter(ep=>ep.episodeNumber===5):[];
 raw.setItem(cacheKey('project-'+project.id),JSON.stringify({savedAt:Date.now(),value:{...project,episodes}}));
}
if(!raw.getItem('xz-role'))raw.setItem('xz-role','director');
const answers={
 authSession:account,licenseCheck:{status:'active',allowed:true,authenticated:true},checkUpdate:null,appVersion:'2.8.240',
 storageInfo:{dataDir:directory,dataFile:'isolated',engine:'fixture'},loadState:state,loadDirectorProjects:[director],
 directorCollabListProjects:[],directorQuickListRuns:[],collabListProjects:[project,other],collabIsProducer:true,
 collabGetProject:async({projectId:id})=>{if(qa.holdProject)await projectGate;return currentProject(id);},
 collabListAssets:[asset],collabListMedia:[],collabListTasks:[],collabListMembers:[],collabListMessages:[],
 collabGetPromptBinding:{versions:[],assets:[],episodes:[]},promptArtStatus:{enabled:false},promptArtLoad:null,
 artReviewLoadLocal:{episodes:{}},artReviewSaveLocal:null,analysisLoad:null,generationList:[],storyboardBatchList:[],
 libtvPin:value=>value,libtvStatus:{ownerKey:'nav240-owner',defaultSlotId:'slot-a',slots:['a','b','c'].map(slot)},
 libtvModels:{videoModels:[videoModel],imageModels:[imageModel]},libtvModelSchema:({kind})=>kind==='image'?imageModel:videoModel,
 libtvProjects:({libtvSlotId})=>({projects:[{id:'project-'+libtvSlotId,name:'隔离画布 '+libtvSlotId}],selectedId:'project-'+libtvSlotId}),
 'localProjectHas':false,
 saveState:null,saveDirectorProjects:null,licenseRoute:null,licenseHeartbeat:null,
 collabPatchStoryboard:async payload=>{
  if(/(?:libtvSlotId|libtvIdentity|slot-[abc])/.test(JSON.stringify(payload)))throw Error('Unexpected billing data in shared patch');
  qa.sharedWrites.push(payload);
  const target=currentProject(payload.projectId);
  target.episodes=await window.nav240Bridge.patch(target.episodes,payload);
  return target;
 },
};
const paid=['aiChat','audioGenerate','generationSubmit','imageGenerate','videoGenerate','mediaGenerateImage','storyboardBatchStart','storyboardBatchResume','productionConnect'];
const enumerable=Object.fromEntries([...Object.keys(answers),...paid].map(key=>[key,true]));
window.xingzhou=new Proxy(enumerable,{get(_,key){
 if(typeof key!=='string'||key==='then')return undefined;
 if(key.startsWith('on'))return ()=>()=>{};
 return async (...args)=>{
  qa.calls[key]=(qa.calls[key]||0)+1;
  if(paid.includes(key)){qa.paid.push(key);throw Error('隔离禁止实际生成');}
  const value=answers[key];
  return structuredClone(await(typeof value==='function'?value(...args):value===undefined?[]:value));
 };
}});
if(params.has('workbench-only')){
 await import('../../src/preferenceProtection.js');
 const [{default:React},{createRoot},{StoryboardWorkbench}]=await Promise.all([
  import('react'),import('react-dom/client'),import('../../src/v06/StoryboardWorkbench.jsx'),
 ]);
 const target=createRoot(document.getElementById('root'));
 const stageRef=React.createRef();
 const render=episodes=>target.render(React.createElement('main',{ref:stageRef},React.createElement(StoryboardWorkbench,{
  api:window.xingzhou,project:{...project,storyboardVersionId:'legacy',episodes},assets:[],state,accountId:account.id,
  canEdit:true,isProducer:true,stageRef,onProjectChange:()=>{},refresh:async()=>{},
 })));
 render(params.has('partial-cache')?full.filter(ep=>ep.episodeNumber===5):[]);
 qa.releaseWorkbench=()=>render(project.episodes);
}else await import('../../src/main.jsx');
