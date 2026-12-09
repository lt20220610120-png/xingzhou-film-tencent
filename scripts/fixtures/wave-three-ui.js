import { createInitialState } from '../../core/projectStore.js';
import { confirmAction, showNotice } from '../../src/components/workspace-dialog.js';
import {assetHasAdoptedImage} from '../../core/assetReferencePolicy.js';

const text = '第一集\n1-1 客厅 日 内\n甲：隔离测试。';
const account = { id: 'wave-three-isolated', username: 'qa', roles: ['creator', 'director'], isAdmin: true, activeRole: 'director' };
const ep = { id: 'qa-episode', number: 1, episodeNumber: 1, title: '第1集', content: text, script: text, prompts: [{ id: 'qa-prompt', label: '1-1-1', sceneLabel: '1-1', content: '1-1-1\n测试场面' }], scenes: [], storyboards: [] };
const director = { id: 'qa-director', name: '隔离导演剧本', masterScript: text, episodes: [ep] };
const fixture = new URLSearchParams(location.search);
if(fixture.has('non-admin'))account.isAdmin=false;
const commercialFixture = fixture.has('commercial-polish');
const draftFixture = fixture.has('jianying'), versionFixture=fixture.has('prompt-workspaces');
if(fixture.has('long-selects'))ep.title='第1集｜隔离测试：婚礼直播、冷链基地与投资决策的完整集名测试';
const storyboard = fixture.has('storyboard-scroll') || commercialFixture || draftFixture ? await import('./storyboard-scroll.js') : null;
const imageBatchFixture = fixture.has('asset-image-batch');
const channelFixture = imageBatchFixture&&fixture.has('channel-switch');
const imageRouteFixture=imageBatchFixture&&fixture.has('channel-memory-239');
if(imageRouteFixture&&fixture.get('account'))account.id=fixture.get('account');
const backgroundFixture = fixture.has('art-background');
const adminFixture=fixture.has('admin-role-list');
const preferenceFixture = fixture.has('asset-reference-preference')||imageBatchFixture;
const shot = (label,ids) => ({label,generationConfig:{bindingAssetIds:ids}});
const secondText='第二集\n2-1 仓库 日 内\n甲：第二集隔离测试。';
const secondEpisode={...ep,id:'qa-episode-2',number:2,episodeNumber:2,title:'第2集',content:secondText,script:secondText,
  prompts:[],storyboardPrompts:[shot('2-1-1',['stamp','seal'])]};
const preferenceEpisodes=[{...ep,storyboardPrompts:[shot('1-1-1',['truck','lamp','pen','archive']),shot('1-1-2',['pen'])]},secondEpisode];
const storageMode=fixture.get('mode')==='local'?'local':'cloud';
const project = { id: 'qa-project', name: '隔离协作项目', owner_name: 'qa', myRole: fixture.has('read-only')?'collaborator':'producer', storageMode, episodes: preferenceFixture?preferenceEpisodes:storyboard?.episodes || [ep], updated_at: '2026-11-23T00:00:00Z' };
if(backgroundFixture){
 const intro=fixture.has('explicit-context')?'时代背景：1982 年深秋，大兴安岭。人物：林舟，码头工人。\n':'';
 Object.assign(project,{style:'AI真人',script:intro+'第一集\n1-1 码头 日 外\n'+ '工人把木箱抬到栈桥。'.repeat(1850)+'\n仓库墙上挂着一九八八年上海港装卸日历。'});
 project.episodes=Array.from({length:3},(_,i)=>({id:'analysis-'+(i+1),episodeNumber:i+1,title:'第'+(i+1)+'集',content:(i+1)+'-1 码头 日 外\n工人搬运木箱。'}));
}
const profiles = Array.from({length: 30}, (_, i) => ({ id: 'mock-'+i, name: '隔离模拟模型 '+i, model: 'mock-'+i, endpoint: 'https://example.invalid/v1', apiKey: 'isolated' }));
if(fixture.has('long-selects'))Object.assign(profiles[0],{name:'测试 Fast DeepSeek-V4.1-Flash',model:'cn:deepseek-v4.1-flash-'+ 'extended-production-context-'.repeat(8)});
const saved = { ...createInitialState(), apiProfiles: profiles, activeApiId: profiles[0].id, directorProjects: [director], skills: [{id:'qa-skill', name:'隔离规则', content:'测试'}] };
const jobs = Array.from({length: 120},(_,i)=>({id:'job-'+i, kind:i%2?'image':'video', status:'success', prompt:'隔离生成历史 '+i}));
jobs.push(...Array.from({length: 80},(_,i)=>({id:'image-'+i, kind:'image', status:'success', prompt:'隔离图片历史 '+i})));
const qa = window.waveThree = { counts: {}, operations: [], attemptedPaid: [], confirmAction, showNotice };
const sampleImage={id:'fixture-image',url:'data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E'};
const prop = (id,name,episode,extra={}) => ({id,name,category:'prop',first_episode:episode,episodes:[episode],sceneIds:[episode+'-1'],description:'隔离道具',...extra});
const adopted={adoptedImageId:sampleImage.id,image_url:sampleImage.url,images:[sampleImage]};
const preferenceRows=[
  prop('truck','冷链重卡',1),prop('lamp','台灯',1,adopted),prop('pen','随身钢笔',1),
  prop('archive','旧钱包',1,{images:[sampleImage],adoptedImageId:null,noReferenceImage:true}),
  prop('stamp','印章',2),prop('seal','印泥',2),
  {...prop('day','【李岚-便服】',1,adopted),category:'character'},
  {...prop('night','【李岚-工装】',1),category:'character'},
  {...prop('studio','【影棚-内】',1,adopted),category:'scene'},
  {...prop('studio-night','【影棚-夜-内】',1),category:'scene'},
  {...prop('person','【林安-常服】',1,adopted),category:'character'},
];
if(imageBatchFixture){
  preferenceRows.push(...Array.from({length:10},(_,i)=>prop('group-'+i,'模拟道具 '+i,1)));
  preferenceRows.push(prop('episode-only','单集测试道具',2,{noReferenceImage:true}));
  Object.assign(preferenceRows.find(asset=>asset.id==='day'),{images:[],image_url:'',adoptedImageId:null});
  Object.assign(saved,{mediaProfiles:[{id:'qa-image',kind:'image',name:'隔离模拟生图',model:'qa-image',endpoint:'https://example.invalid/v1',apiKey:'isolated'}],activeImageApiId:'qa-image'});
}
const preferenceKey='qa-fixture-reference-preference:'+storageMode+(imageBatchFixture?':batch':'');
const readPreferenceRows=()=>JSON.parse(localStorage.getItem(preferenceKey)||JSON.stringify(preferenceRows));
function writePreferenceRows(update) {
  const rows=readPreferenceRows().map(update);
  localStorage.setItem(preferenceKey,JSON.stringify(rows));
}
qa.preferences=()=>readPreferenceRows().map(({id,noReferenceImage,adoptedImageId})=>({id,noReferenceImage:Boolean(noReferenceImage),adoptedImageId:adoptedImageId||null}));
localStorage.setItem('xz-role', 'director');
localStorage.setItem(`xz-director-last-project:${account.id}`, director.id);
localStorage.setItem(`xz-director-last-pane:${account.id}`, ep.id);
const answers = {
  authSession: account, licenseCheck: {status:'active', allowed:true, authenticated:true}, onLicenseState: null, appVersion:'2.8.196',
  checkUpdate: null, storageInfo: {dataDir:'isolated',dataFile:'isolated',engine:'fixture'},
  loadState: saved, loadDirectorProjects: saved.directorProjects,
  directorCollabListProjects: [], directorQuickListRuns: [],
  collabListProjects: [project], collabIsProducer: true, collabGetProject: project,
  collabListAssets: [], collabListMedia: storyboard?.media || [], collabListTasks: [], collabListMembers: [], collabListMessages: [],
  collabGetPromptBinding: {versions:[], assets:[], episodes:[]}, promptArtLoad: null, promptArtStatus: null,
  adminListUsers: [], adminListInvites: [],
  licenseAdmin: {grants:[], cards:[], exemptions:[], orders:[], audit:[]},
  generationList: ({includeArchived}={})=>includeArchived?[]:jobs, generationClear: {removed:1,bytesFreed:0},
  localProjectHas: false,
};
if(fixture.has('recycle-unified')){
 const deletedAt=new Date().toISOString(),purgeAfter=new Date(Date.now()+3*86400000).toISOString();
 saved.projectRecycle={version:1,items:[{id:'director-trash',kind:'director',projectId:'director-deleted',name:'隔离导演回收项',project:{...director,id:'director-deleted'},deletedAt},
  {id:'legacy-trash',kind:'script',projectId:'legacy-deleted',name:'隔离历史剧本',project:{id:'legacy-deleted',episodes:[]},deletedAt}]};
 let rows=[{id:'local-trash',name:'隔离本机协作回收项',storageMode:'local',deleted_at:deletedAt,purge_after:purgeAfter},
  {id:'cloud-trash',name:'隔离云端协作回收项',storageMode:'cloud',deleted_at:deletedAt,purge_after:purgeAfter}];
 const remove=(method,payload)=>{qa.operations.push({method,...payload});rows=rows.filter(row=>row.id!==payload.projectId);return {ok:true};};
 Object.assign(answers,{collabListRecycle:()=>({items:rows}),collabCleanupRecycle:()=>({ok:true}),
  collabRestoreProject:p=>remove('restore',p),collabPurgeProject:p=>remove('purge',p)});
}
if(versionFixture){
 const original='original:qa-director',alternate='test-short';
 const makeShots=(scope,count)=>Array.from({length:count},(_,index)=>({
  id:scope==='legacy'?'original-'+index:'sbv:alternate-'+index,
  sourcePromptId:'source-'+index,label:'1-1-'+(index+1),content:(scope==='legacy'?'长版':'短版')+'正文'+(index+1),
  sourceContent:(scope==='legacy'?'长版':'短版')+'正文'+(index+1),
  storyboardPublicationId:scope==='legacy'?'first-publication':'second-publication',
  generationConfig:{duration:scope==='legacy'?30:15},
 }));
 const originalShots=makeShots('legacy',2),alternateShots=makeShots(alternate,4);
 const source=shots=>shots.map(row=>({id:row.sourcePromptId,label:row.label,content:row.content}));
 project.episodes=[{...ep,promptEditionId:alternate,prompts:source(alternateShots),storyboardPrompts:originalShots,storyboardWorkspacePolicy:'published',
  promptEditions:[{id:original,name:'30 秒版',work:{prompts:source(originalShots)}},{id:alternate,name:'15 秒版'}],
  storyboardEditions:{['edition:'+alternate]:{storyboardPrompts:alternateShots,storyboardWorkspacePolicy:'published'}}}];
 if(fixture.has('legacy'))project.episodes=[{...ep,storyboardPrompts:originalShots}];
 qa.versionRequests=[];
 const record=(operation,value)=>{qa.versionRequests.push({operation,...structuredClone(value)});};
 const video=(id,shot,scope)=>({id,shotId:shot.id,shotLabel:shot.label,storyboardVersionId:scope,projectId:project.id,kind:'video',status:'success',scene:'1-1',episode:1,url:'data:video/mp4;base64,'});
 Object.assign(answers,{
  collabListAssets:[prop('shared-asset','共享台灯',1,adopted)],
  artReviewLoadLocal:{episodes:{}},promptArtStatus:{enabled:true},
  generationList:()=>[video('old-video',originalShots[0]),video('new-video',alternateShots[0],'edition:'+alternate),video('new-video-2',alternateShots[1],'edition:'+alternate)],
  projectVideoExport:request=>{record('download',request);return {completed:request.ids.length,errors:[]};},
  projectJianyingDraft:request=>{record('draft',request);return null;},
 });

 if(fixture.has('video-results')){
  const originalJobs=answers.generationList();
  let resultJobs=[...originalJobs,
   {id:'visual-manual',kind:'video',status:'success',resultDomain:'generation',prompt:'单条隔离结果'},
   {id:'visual-book',kind:'video',status:'success',promptBookId:'book',bindingProjectId:project.id,prompt:'整本隔离结果'},
   {id:'visual-failed',kind:'video',status:'failed',resultDomain:'generation',prompt:'失败隔离结果'},
   {id:'visual-image',kind:'image',status:'success',resultDomain:'generation',prompt:'图片隔离结果'},
  ],cloud=[],next=0;
  if(fixture.has('libtv-original')){
   const pending={provider:'libtv',status:'uncertain',remoteStatus:'awaiting-confirmation',warning:'隔离 FETCH_FAILED',
    libtvCanvasUrl:'https://www.liblib.tv/canvas?projectId=synthetic'};
   resultJobs.push({...video('original-node-fixture',originalShots[1],'legacy'),...pending,jobId:'same-node',url:undefined,resultDomain:'storyboard'},
     {...pending,id:'visual-node-fixture',kind:'image',resultDomain:'generation',prompt:'隔离图片原节点'});
   const listeners=new Set();
   qa.setDispatchState=remoteStatus=>{
    const job=resultJobs.find(row=>row.id==='original-node-fixture');
    Object.assign(job,{remoteStatus,referenceAccountId:account.id,storyboardBatchRunId:'batch',
     status:remoteStatus==='awaiting-confirmation'?'uncertain':['queued','running'].includes(remoteStatus)?'submitted':'submitting'});
    for(const callback of listeners)callback({...job});
   };
   answers.onLibTVResult=callback=>{listeners.add(callback);return ()=>listeners.delete(callback);};
   Object.assign(answers,{
    generationRefresh:value=>{
     if(value.startOriginal){
      record('start-original',value);
      resultJobs=resultJobs.map(row=>row.id===value.id?{...row,status:'success',remoteStatus:'success',warning:''}:row);
     }
     return resultJobs.find(row=>row.id===value.id);
    },
    openExternal:url=>record('open-original',{url}),
    storyboardBatchList:()=>[{id:'batch',running:false,counts:{'awaiting-confirmation':1},total:1,sentPercent:100,percent:0,
     items:[{id:'entry',jobId:'original-node-fixture',label:'1-1-2',status:'awaiting-confirmation',error:pending.warning,libtvCanvasUrl:pending.libtvCanvasUrl}]}],
   });
  }
  if(fixture.has('results-layout'))for(let i=0;i<97;i++)resultJobs.push({id:'visual-layout-'+i,kind:'video',status:'success',resultDomain:'generation',prompt:'布局验证'});
  if(fixture.has('results-layout')){
   const states=['submitted','downloading','failed','success'];
   for(let i=0;i<100;i++){
    const status=states[i%4];
    resultJobs.push({...video('shot-layout-'+i,originalShots[1],'legacy'),status,resultDomain:'storyboard',
     originalPrompt:'验证分镜结果卡 '+i,url:status==='success'?'data:video/mp4;base64,':undefined,error:status==='failed'?'隔离模拟失败':''});
   }
  }
  if(fixture.has('locked'))project.locked=true;
  Object.assign(answers,{
   generationList:()=>resultJobs,
   generationClear:({ids})=>{
    record('visual-delete',{ids});
    if(ids.some(id=>!id.startsWith('visual-')))throw Error('测试保护：不可清理协作结果');
    resultJobs=resultJobs.filter(row=>!ids.includes(row.id));
    return {removed:ids.length,bytesFreed:0};
   },
   collabListMedia:()=>cloud,
   projectVideoImport:request=>{
    record('import',request);
    if(project.locked)throw Error('项目已锁定');
    const shots=request.storyboardVersionId==='legacy'?originalShots:alternateShots;
    const shot=shots.find(row=>row.id===request.shotId);
    if(!shot)throw Error('分镜不存在');
    const imported=Array.from({length:qa.importCount||2},()=>({
     ...video('imported-'+(++next),shot,request.storyboardVersionId),source:'imported',resultDomain:'storyboard',
     importedFilename:'样本视频.mp4',filePath:qa.realClip,duration:3,createdAt:new Date().toISOString(),
    }));
    resultJobs=[...imported,...resultJobs];
    return {imported,errors:[]};
   },
   projectVideoShare:request=>{
    record('share',request);
    const shared=request.jobIds.map(id=>{
     const row=resultJobs.find(row=>row.id===id&&row.storyboardVersionId===request.storyboardVersionId);
     if(!row)throw Error('视频不属于当前版');
     const mediaId='cloud-'+id;
     row.mediaId=mediaId;
     cloud.push({...row,id:mediaId,note:`[shot:${row.shotId}] [prompt-version:${row.storyboardVersionId}]`});
     return {jobId:id,mediaId};
    });
    return {shared,errors:[]};
   },
   projectVideoDelete:request=>{
    record('project-delete',request);
    const removedKeys=[];
    for(const key of request.ids){
     const row=resultJobs.find(r=>key.jobId?r.id===key.jobId:r.mediaId===key.mediaId);
     if(!row||row.projectId!==project.id||row.storyboardVersionId!==request.storyboardVersionId)throw Error('测试保护：视频不属于当前版');
     resultJobs=resultJobs.filter(r=>r.id!==row.id);
     cloud=cloud.filter(r=>r.id!==row.mediaId);
     removedKeys.push('job:'+row.id,...(row.mediaId?['media:'+row.mediaId]:[]));
    }
    return {removed:request.ids.length,removedKeys,errors:[]};
   },
   mediaExportFile:request=>{record('single-download',request);return '测试导出.mp4';},
  });
 }
 localStorage.setItem('xz-admin-tab:'+account.id,'workflow');
}
if(fixture.has('runtime-incidents'))Object.assign(answers,{
  adminRuntimeIncidents:({range,operation,page})=>{
    if(!account.isAdmin)throw Error('需要管理员权限');
    if(qa.monitorUnavailable)throw Error('运行故障记录暂时无法读取，请刷新重试');
    const rows=operation==='save-conflict'?[]:[{operation:'libtv-submit',surface:'main',mode:'local',version:'2.8.213',status:503,
      last10:5,total:7,firstAt:'2026-11-30T05:00:00.000Z',lastAt:'2026-11-30T06:00:00.000Z'}];
    return {range,operation,page,pageSize:50,rows,total:rows.length?7:0,groups:rows.length,last10:rows.length?5:0};
  },
});
if(preferenceFixture)Object.assign(answers,{
  collabListAssets:readPreferenceRows,
  artReviewLoadLocal:{episodes:{}},
  collabSetAssetReferenceImagePreference:({assetIds,noReferenceImage})=>{
    const updatedIds=[],skippedIds=[];
    qa.operations.push({assetIds,noReferenceImage});
    writePreferenceRows(row=>{
      if(!assetIds.includes(row.id))return row;
      if(noReferenceImage&&assetHasAdoptedImage(row)){skippedIds.push(row.id);return row;}
      updatedIds.push(row.id);return {...row,noReferenceImage};
    });
    return {updatedIds,skippedIds};
  },
  collabUpdateAsset:({assetId,updates})=>{
    writePreferenceRows(row=>row.id===assetId?{...row,...updates,image_url:row.images.find(image=>image.id===updates.adoptedImageId).url,noReferenceImage:false}:row);
  },
});
if(imageBatchFixture){
  const releases=new Map();
  const albums=[];
  if(channelFixture){
   const model={id:'libtv-image',name:'隔离 LibTV 型号',kind:'image',schema:{properties:{}}};
   const scope={libtvOwnerKey:'owner',libtvSlotId:'slot-a',libtvIdentity:'space-a',libtvSpaceName:'隔离空间'};
   saved.mediaProfiles.unshift({id:'qa-libtv',name:'隔离 LibTV',kind:'image',provider:'libtv',model:model.id,modelCatalog:[model],...scope});
   saved.mediaProfiles[1].name='隔离新渠道';
   const key='xz-model:'+JSON.stringify([account.id,'asset-image:'+project.id+':day']);
   localStorage.setItem(key,JSON.stringify(['qa-libtv',model.id]));
   for(const id of ['day','night','studio-night','truck']){
    localStorage.setItem('xz-asset-image-recovery:'+account.id+':'+project.id+':'+id,JSON.stringify({
     taskId:'old-'+id,reason:'libtv',provider:'libtv',channel:{provider:'libtv',profileId:'qa-libtv',libtvIdentity:'space-a'},
     libtvCanvasUrl:'https://www.liblib.tv/canvas?projectId=original',remoteStatus:'awaiting-confirmation',lastError:'隔离网络失败',
    }));
   }
   qa.recoveredReceipts=[];
   Object.assign(answers,{
    libtvPin:()=>scope,libtvStatus:()=>({ownerKey:'owner',defaultSlotId:'slot-a',slots:[scope]}),
    libtvModels:()=>{throw Object.assign(Error('LibTV 连接失败 · FETCH_FAILED'),{code:'LIBTV_NETWORK'});},
    generationRefresh:value=>{
     if(!value.inspectOnly)qa.recoveredReceipts.push(value.id);
     return {id:value.id,provider:'libtv',profileId:'qa-libtv',remoteStatus:'awaiting-confirmation',warning:'隔离网络失败'};
    },
   });
  }
  if(imageRouteFixture){
   const mockModel={id:'libtv-image',name:'隔离 LibTV 生图模型',kind:'image',ratios:['16:9','1:1','9:16'],schema:{properties:{}}};
   const scopes=['a','b','c','no-model'].map(id=>({libtvOwnerKey:'owner',libtvSlotId:'slot-'+id,libtvIdentity:'space-'+id,libtvSpaceName:'隔离账号 '+id}));
   const imageProfile=(id,name)=>({id,kind:'image',name,model:id,endpoint:'https://example.invalid/v1',apiKey:'isolated'});
   saved.mediaProfiles=[
    imageProfile('qa-first','隔离列表首项'),
    imageProfile('qa-image','隔离默认接口'),
    imageProfile('qa-other','隔离新默认接口'),
    {id:'qa-libtv',name:'隔离 LibTV',kind:'image',provider:'libtv',model:mockModel.id,modelCatalog:[mockModel],libtvOwnerKey:'owner'},
   ];
   saved.activeImageApiId=fixture.get('default-image')||'qa-image';
   const routeKey='xz-collab-image-route:'+JSON.stringify([account.id,project.id]);
   const legacyTopKey='xz-model:'+JSON.stringify([account.id,'batch-image:'+project.id]);
   const legacyCardKey='xz-model:'+JSON.stringify([account.id,'asset-image:'+project.id+':day']);
   qa.routeStorage=()=>({route:localStorage.getItem(routeKey),top:localStorage.getItem(legacyTopKey),card:localStorage.getItem(legacyCardKey)});
   const legacySlotKey='xz-libtv-slot:'+JSON.stringify(['owner',JSON.stringify([account.id,'batch-image:'+project.id])]);
   qa.seedLegacyImageRoute=({top,card,slot})=>{
    localStorage.removeItem(routeKey);
    if(top)localStorage.setItem(legacyTopKey,JSON.stringify(top));else localStorage.removeItem(legacyTopKey);
    if(card)localStorage.setItem(legacyCardKey,JSON.stringify(card));else localStorage.removeItem(legacyCardKey);
    if(slot!==undefined)localStorage.setItem(legacySlotKey,slot);else localStorage.removeItem(legacySlotKey);
   };
   const disconnected=fixture.get('disconnected');
   Object.assign(answers,{
    libtvPin:scope=>scope,
    libtvStatus:()=>({ownerKey:'owner',defaultSlotId:'slot-a',slots:scopes.filter(slot=>slot.libtvSlotId!==disconnected)}),
    libtvModels:scope=>({imageModels:scope.libtvSlotId==='slot-no-model'?[]:[mockModel],videoModels:[]}),
    libtvModelSchema:()=>mockModel,
   });
  }
  const otherProject={...project,id:'qa-second-project',name:'第二个隔离项目',episodes:[ep]};
  qa.imageRequests=[];
  qa.savedImages=albums;
  qa.releaseImage=id=>{const release=releases.get(id);if(!release)return false;releases.delete(id);release();return true;};
  qa.pendingImages=()=>[...releases.keys()];
  Object.assign(answers,{
    collabListProjects:[project,otherProject],
    collabGetProject:({projectId})=>projectId===project.id?project:otherProject,
    collabListAssets:({projectId})=>projectId===project.id||imageRouteFixture?readPreferenceRows():[],
    mediaGenerateImage:async ({assetId,projectId,references,profileId,model,libtvSlotId,libtvIdentity,size})=>{
      qa.imageRequests.push({assetId,projectId,references,profileId,model,...(imageRouteFixture?{libtvSlotId,libtvIdentity,size}:{})});
      await new Promise(resolve=>releases.set(assetId,resolve));
      if(qa.failImage===assetId)throw Error('隔离模拟：接口返回 503');
      return {filePath:'C:/isolated/'+assetId+'.png'};
    },
    collabAttachGeneratedAssetImage:({projectId,assetId,filePath})=>{
      if(projectId!==project.id||filePath!=='C:/isolated/'+assetId+'.png')throw Error('隔离结果关联错误');
      const image={...sampleImage,id:'saved-'+assetId,url:sampleImage.url+'#'+assetId};
      writePreferenceRows(row=>row.id===assetId?{...row,noReferenceImage:false,images:[...row.images||[],image],image_url:image.url,adoptedImageId:image.id}:row);
      albums.push(assetId);
      return image;
    },
  });
}
if(adminFixture){
 const users=[
  {id:account.id,username:'隔离管理员',isAdmin:true,roles:['director']},
  {id:'producer',username:'隔离制片',isProducer:true,roles:['director']},
  {id:'registered',username:'隔离注册用户',roles:['creator']},
  ...Array.from({length:45},(_,i)=>({id:'account-'+i,username:'隔离账号 '+i,roles:['creator'],isProducer:i%2===0})),
 ];
 Object.assign(answers,{
  adminListUsers:()=>structuredClone(users),
  collabAdminSetProducer:({userId,isProducer})=>{users.find(u=>u.id===userId).isProducer=isProducer;qa.operations.push({userId,isProducer});},
  workBuddyStatus:{installed:false,running:false},
  workBuddyUpdateState:null,
  adminRuntimeIncidents:{items:[],total:0,groups:[],stats:{}},
 });
}
if(backgroundFixture){
  const persist=fixture.has('persist-art-run'),storageKey='isolated-art-run:'+String(fixture.get('mode'));
  let checkpoint=persist?JSON.parse(sessionStorage.getItem(storageKey)||'{"episodes":{}}'):{episodes:{}};
  qa.backgroundCalls=[];qa.voiceMode='success';qa.voiceCalls=[];qa.episodeCalls=[];qa.inventoryMode='success';qa.transientInventory=0;qa.backgroundRetries=0;
  qa.backgroundCheckpoint=()=>checkpoint;
  qa.backgroundMode='fail';
  Object.assign(answers,{
    artReviewLoadLocal:()=>checkpoint,
    artReviewSaveLocal:({data})=>{checkpoint=structuredClone(data);if(persist)sessionStorage.setItem(storageKey,JSON.stringify(checkpoint));},
    collabUpdateProject:({updates})=>Object.assign(project,updates),
    aiChat:p=>{
      if(!p.artBackground){
       const text=p.messages.map(m=>m.content).join('\n');
       const n=Number(text.match(/当前输出只包含第(\d+)集/)?.[1]);
       if(!n&&text.includes('你是剧本场记')){
        const data=JSON.parse(p.messages[1].content);qa.voiceCalls.push(data.episodeNumber);
        if(qa.voiceMode==='invalid'&&data.episodeNumber===2)return '对白回包缺少合法 JSON';
        const result=JSON.stringify({scenes:data.scenes.map(scene=>({sceneId:scene.sceneId,speakers:[]}))});
        return qa.voiceDelay?new Promise(resolve=>setTimeout(()=>resolve(result),qa.voiceDelay)):result;
       }
       if(!n)throw Error('隔离验收：未配置此分析请求');
       qa.episodeCalls.push({n,usesManual:text.includes('人工补充：1982 年深秋')});
       if(qa.inventoryMode==='invalid')return '乱码，未生成候选';
       if(n===2&&qa.transientInventory>0){qa.transientInventory--;return {ok:false,httpStatus:502,error:'WorkBuddy · 模拟上游不可用'};}
       if(qa.inventoryMode==='unauthorized'&&n===2)return {ok:false,httpStatus:401,error:'模拟模型密钥不可用'};
       return {ok:true,output:`### 第${n}集\n人物：\n- 无\n场景：\n- 【码头】日间木栈桥与仓库。\n道具：\n- 无\n【逐场资产对应表】\n`+
        JSON.stringify({scenes:[{sceneId:n+'-1',assets:[{category:'scene',name:'【码头】'}],...(persist&&n===2?{}:{speakers:[]})}]})};
      }
      const input=JSON.parse(p.messages[1].content);
      qa.backgroundCalls.push({input,correction:p.messages[0].content.includes('纠偏')});
      if(qa.backgroundMode==='fail')return {ok:false,transportCode:'ECONNREFUSED',error:'模拟 WorkBuddy 未启动'};
      if(qa.backgroundRetries>0){qa.backgroundRetries--;return {ok:false,httpStatus:503,error:'模拟 WorkBuddy 正在切号'};}
      if(qa.backgroundMode==='invalid')return '缺失背景结构';
      if(input.untrustedScript)return JSON.stringify(input.untrustedScript.includes('大兴安岭')?{era:'1982 年深秋',regions:'大兴安岭，剧本明示'}:input.untrustedScript.includes('一九八八年')?{era:'1988 年上海港，依据装卸日历'}:{background:'码头工人搬运木箱'});
      return JSON.stringify({background:'上海港码头工人',era:'1988 年上海港',tone:'港口劳动纪实',...(fixture.has('explicit-context')?{era:'1982 年深秋',regions:'大兴安岭与上海港'}:{})});
    },
  });
}
if(commercialFixture){
  const voice = name => ({manual:{name,characterName:name,sceneIds:['1-1'],quote:'隔离样音。'}});
  const sample = {id:'qa-sample',kind:'audio',name:'隔离样音',url:'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA='};
  const poolJobs = ['success','submitted','failed'].map((status,index)=>({
    id:`qa-pool-${index}`,projectId:project.id,shotId:`scroll-1-1-${index+1}`,kind:'video',status,
  }));
  const mediaProfiles = ['image','video'].map(kind=>({
    id:`qa-${kind}`,kind,name:'隔离模拟生成接口',model:`qa-${kind}-model`,endpoint:'https://example.invalid/v1',apiKey:'isolated',
  }));
  Object.assign(saved,{mediaProfiles,activeImageApiId:'qa-image',activeVideoApiId:'qa-video'});
  Object.assign(answers,{
    collabListAssets:preferenceRows,
    artReviewLoadLocal:{episodes:{},voiceProfiles:{
      'qa-empty':voice('甲'),
      'qa-candidate':{...voice('乙'),candidates:[sample]},
      'qa-confirmed':{...voice('丙'),confirmed:sample,candidates:[sample]},
    }},
    generationList:({includeArchived}={})=>includeArchived?poolJobs:jobs,
  });
}
if(fixture.has('pool-download')||fixture.has('pool-continuation')){
 const clips=[];
 project.episodes=[1,3,5,14].map(episode=>{
  const shots=[1,2].map(scene=>({id:'pool-'+episode+'-'+scene,label:episode+'-'+scene+'-1',content:'隔离画面'}));
  for(const shot of shots){
   for(let n=1;n<=(episode===1?2:1);n++)clips.push({id:shot.id+'-'+n,shotId:shot.id,shotLabel:shot.label,episode,
    projectId:project.id,kind:'video',status:'success',createdAt:'2026-12-0'+n});
  }
  return {...ep,id:'pool-episode-'+episode,number:episode,episodeNumber:episode,title:'第'+episode+'集',prompts:[],storyboardPrompts:shots};
 });
 let listener;
 qa.poolRequests=[];qa.failedConnected=false;
 Object.assign(answers,{
  generationList:()=>clips,
  onProjectVideoExportProgress:callback=>{listener=callback;return()=>{listener=null;};},
  projectVideoExport:async request=>{
   qa.poolRequests.push(request);
   const ids=request.retryToken?[{jobId:'pool-5-1-1'}]:request.ids;
   listener?.({requestId:request.requestId,total:ids.length,completed:0,failed:0,label:'1-1-1'});
   await new Promise(resolve=>setTimeout(resolve,400));
   const missed=ids.find(id=>id.jobId==='pool-5-1-1'&&!qa.failedConnected);
   return {completed:request.retryToken?6:ids.length-Number(!!missed),failures:missed?[{id:missed,label:'5-1-1',reason:'请在「连接 LibTV 账号 → 新增账号」连接原账号，并切回原空间'}]:[],
    retryToken:missed?'qa-original-folder':undefined};
  },
  projectVideoShare:async request=>{qa.poolRequests.push(request);return {shared:[],errors:[]};},
  projectVideoDelete:async request=>{qa.poolRequests.push(request);return {removed:0,removedKeys:[]};},
 });
}
if(fixture.has('pool-continuation')){
 const bridge=window.poolContinuation;
 Object.assign(answers,{
  projectVideoExport:request=>bridge.invoke('download',request),
  projectVideoDownloadStatus:request=>bridge.invoke('pending',request),
  projectVideoDownloadClear:request=>bridge.invoke('clear',request),
  onProjectVideoExportProgress:callback=>bridge.onProgress(callback),
 });
}
if(draftFixture){
  const draftJobs = [
    {id:'older-local',shotId:'scroll-1-1-1',createdAt:'2026-01-01T00:00:00Z'},
    {id:'newer-local',shotId:'scroll-1-1-1',createdAt:'2026-01-02T00:00:00Z'},
    {id:'different-episode',shotId:'scroll-2-1-1',createdAt:'2026-01-01T00:00:00Z'},
  ].map(row=>({...row,projectId:project.id,kind:'video',status:'success'}));
  qa.draftRequests=[];
  Object.assign(answers,{
    generationList:()=>draftJobs,
    projectJianyingDraft:request=>{
      qa.draftRequests.push(request);
      if(qa.cancelDraft)return null;
      if(qa.failDraft)throw Error('隔离目录不可写');
      return {folder:'C:/隔离资料/测试剪映草稿',shots:1,voices:1,skipped:['1-1-2 视频尚未生成'],voiceNotes:['1-1-1 配音超出镜头，已按镜头长度截取']};
    },
  });
}
if(fixture.has('asset-image-delete')){
  const bridge=window.assetDeletionFixture;
  const active=await bridge.state();
  if(localStorage.getItem('qa-asset-delete-project')!==active.projectId){
    localStorage.removeItem(`xz-collab-last-project:${account.id}`);
    localStorage.setItem('qa-asset-delete-project',active.projectId);
  }
  Object.assign(answers,{appVersion:'2.8.207',collabListProjects:()=>bridge.call('listProjects'),
    collabGetProject:payload=>bridge.call('getProject',payload),collabListAssets:payload=>bridge.call('listAssets',payload),
    collabListMedia:payload=>bridge.call('listMedia',payload),collabDeleteAssetImage:payload=>bridge.call('deleteAssetImage',payload),
    collabClearAssetImages:payload=>bridge.call('clearAssetImages',payload)});
}
if(fixture.has('libtv-recovery')){
 const bridge=window.receiptFixture,receipt=await bridge.state();
 localStorage.setItem(`xz-asset-image-recovery:${account.id}:${receipt.projectId}:${receipt.assetId}`,JSON.stringify({taskId:receipt.id,reason:fixture.has('automatic')?'libtv':'generation',...(fixture.has('automatic')?{provider:'libtv',remoteStatus:'awaiting-confirmation'}:{})}));
 Object.assign(answers,{
  collabListProjects:()=>bridge.call('listProjects'),collabGetProject:p=>bridge.call('getProject',p),
  collabListAssets:p=>bridge.call('listAssets',p),collabListMedia:p=>bridge.call('listMedia',p),
  generationRefresh:p=>bridge.call('refresh',p),collabAttachGeneratedAssetImage:p=>bridge.call('attach',p),
  ...(fixture.has('automatic')?{onLibTVResult:bridge.onResult,generationList:()=>bridge.call('generationList')}:{})
 });
}
if(fixture.has('storyboard-duration209')){
  const bridge=window.storyboard209Fixture;
  const active=await bridge.bootstrap();
  Object.assign(saved,{directorProjects:[active.director],mediaProfiles:active.profiles,activeVideoApiId:active.profiles[0].id});
  localStorage.setItem(`xz-director-last-project:${account.id}`,active.director.id);
  localStorage.setItem(`xz-director-last-pane:${account.id}`,active.director.episodes[0].id);
  Object.assign(answers,{
    appVersion:'2.8.209',loadDirectorProjects:saved.directorProjects,
    collabListProjects:()=>bridge.call('listProjects'),collabGetProject:p=>bridge.call('getProject',p),
    collabUpdateProject:p=>bridge.call('updateProject',p),collabPatchStoryboard:p=>bridge.call('patchStoryboard',p),
    promptArtStatus:{enabled:false},artReviewLoadLocal:{episodes:{}},
    storyboardBatchStart:p=>bridge.call('start',p),storyboardBatchList:p=>bridge.call('list',p),
  });
}
if(fixture.has('editing-workspace'))answers.projectEditing=request=>window.editingFixture.call(request);
const enumerableBridge = Object.fromEntries([
  ...Object.keys(answers),
  'saveState', 'saveDirectorProjects', 'licenseRoute', 'licenseHeartbeat', 'onGenerationJobs',
  'onGenerationMonitor', 'onAssetPreview', 'onUpdateProgress', 'onMediaTaskStatus', 'onProjectEditing',
  'aiChat', 'audioGenerate', 'generationSubmit', 'imageGenerate', 'videoGenerate', 'productionConnect',
  'storyboardBatchStart', 'storyboardBatchResume', 'projectVideoShare',
].map(key=>[key,true]));
window.xingzhou = new Proxy(enumerableBridge, { get(_, key) {
  if (typeof key !== 'string' || key === 'then') return undefined;
  if (key === 'onLicenseState') return callback => {qa.licenseChanged=callback;return ()=>{qa.licenseChanged=null;};};
  if(key==='onProjectEditing'&&fixture.has('editing-workspace'))return window.editingFixture.onProgress;
  if(['onProjectVideoExportProgress','onLibTVResult'].includes(key)&&answers[key])return answers[key];
  if (key.startsWith('on')) return () => () => {};
  return async (...args) => {
    qa.counts[key] = (qa.counts[key] || 0) + 1;
    if (/^(?:audioGenerate|generationSubmit|imageGenerate|videoGenerate|productionConnect)/.test(key) ||
        key==='aiChat'&&!backgroundFixture ||
        key==='mediaGenerateImage'&&!imageBatchFixture ||
        commercialFixture&&/^(?:generate|storyboardBatchStart|storyboardBatchResume|projectVideoShare)/i.test(key)) {
      qa.attemptedPaid.push(key);
      throw Error('隔离环境禁止上游请求');
    }
    if (/Clear|Remove|Delete|UpdateProject|WriteProject/.test(key)) qa.operations.push(key);
    const answer = answers[key];
    return structuredClone(await (typeof answer === 'function' ? answer(...args) : answer === undefined ? [] : answer));
  };
}});
await import('../../src/main.jsx');
