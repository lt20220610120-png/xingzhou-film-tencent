const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const ui=fs.readFileSync(path.join(__dirname,'../src/v06/CollabWorkspace.jsx'),'utf8').replace(/\r\n/g,'\n');
test('analysis completion retains local candidates without a cloud refresh or implicit publication',async()=>{
 const match=ui.match(/async function startCollabArtAnalysis\([\s\S]*?\n}\n/);assert.ok(match);
 const {analysisEpisodes}=await import('../core/collabEpisodes.js');
 const {artAnalysisRunView}=await import('../core/artAnalysisStatus.js');
 let analyzed=0,refreshed=0;const jobs=new Map(),progress=[];
 const context={collabAnalysisJobs:jobs,collabAnalysisRuns:new Map(),notifyBindingSaved:()=>{},analysisChanged:key=>progress.push(key),analysisJobKey:(accountId,id)=>accountId+':'+id,analysisEpisodes,runAnalysis:async({onProgress})=>{analyzed++;onProgress();return {pending:1,completed:1,published:0,pendingEpisodes:[1],analysisRun:{status:'complete',errors:[]}};},artAnalysisRunView,readableCloudError:e=>e.message};
 vm.createContext(context);vm.runInContext(match[0]+';globalThis.run=startCollabArtAnalysis;',context);
 const result=await context.run({project:{id:'p',genre:'都市',episodes:[{episodeNumber:1},{episodeNumber:2},{episodeNumber:2}]},targetEpisodeNumbers:[1],accountId:'a',profile:{id:'model',model:'mock'},api:{},assets:[],genre:'都市',refresh:async()=>{refreshed++}});
 assert.equal(analyzed,1);assert.deepEqual(progress,['a:p','a:p','a:p']);assert.equal(refreshed,0);assert.equal(result.published,0);assert.equal(result.pending,1);assert.equal(result.status,'completed');
});
test('restored persisted ledger distinguishes local complete from synced episodes and shows exact failures',async()=>{
 const {summarizeArtReview}=await import('../core/artReviewPersistence.js');
 const {reviewSceneSignature}=await import('../core/artReview.js');
 const card={id:'station',category:'scene',name:'【站台】',description:'现有场景',ready:true};
 const scene={id:'39-1',items:[card]};
 const status=summarizeArtReview({episodes:{
  38:{status:'complete',roster:[card],pending:true,syncError:'原文不一致'},
  39:{status:'complete',scenes:[scene],published:{[scene.id]:{signature:reviewSceneSignature(scene)}}},
 }});
 assert.deepEqual(status.pendingEpisodes,[38]);assert.equal(status.published,1);assert.match(status.syncErrors[0].error,/原文/);
 assert.match(ui,/store.load[\s\S]*summarizeArtReview/);
 const {artAnalysisRunView}=await import('../core/artAnalysisStatus.js');
 const run=artAnalysisRunView(status,{status:'pending',errors:status.syncErrors.map(row=>row.error)});
 assert.match(run.notice,/1 集有本地未发布内容/);assert.equal(run.error,'原文不一致');
 assert.match(ui,/analysisJobKey/);assert.match(ui,/artAnalysisRunView\(summary,ledger.analysisRun\)/);
});

function refreshFixture(){
 const match=ui.match(/const refreshProject = useCallback\(async[\s\S]*?\n  }, \[project, api, account\?\.id, loadProjects, state\.directorProjects\]\);/);assert.ok(match);
 const applied=[],reads=[],ref={current:'project-a'},section={current:'art'},cursor={current:0},flight={current:null},syncs=[];
 let resolveRead;const gate=new Promise(resolve=>{resolveRead=resolve;});
 const identity={current:'test'};
 const context={getArtReviewStore:()=>({}),getArtDistributionController:()=>({refresh:async()=>{}}),accountScope:identity,account:{id:'test'},useCallback:fn=>fn,project:{id:'project-a'},currentProjectIdRef:ref,currentSectionRef:section,refreshRequestRef:cursor,refreshInFlight:flight,state:{directorProjects:[]},api:{collabGetProject:async p=>{reads.push(p.projectId);await gate;return {id:p.projectId};},collabListAssets:async()=>[]},syncDirector:{current:async p=>{syncs.push(p.id);return p;}},prepareAssets:(p,a)=>a,normalizeArtAssets:a=>a,projectPublishedReviewAssets:(p,a)=>a,setProject:p=>applied.push(p),setAssets:a=>applied.push(a),writeCache:()=>{},setRefreshNotice:()=>{},loadProjects:async()=>{},localStorage:{removeItem:()=>{}}};
 vm.createContext(context);vm.runInContext(match[0]+';globalThis.refresh=refreshProject;',context);
 return {identity,ref,section,cursor,reads,applied,syncs,resolveRead,refresh:context.refresh};
}
test('a late publication callback cannot refresh or reopen the project that was left',async()=>{
 const f=refreshFixture();f.ref.current='project-b';await f.refresh({manual:true});assert.equal(f.reads.length,0);assert.equal(f.applied.length,0);assert.equal(f.cursor.current,0);
});
test('an in-flight project refresh cannot replace a different project opened while awaiting the cloud',async()=>{
 const f=refreshFixture();const pending=f.refresh({manual:true});f.ref.current='project-b';f.resolveRead();await pending;assert.deepEqual(f.reads,['project-a']);assert.equal(f.applied.length,0);assert.equal(f.syncs.length,0);
});
test('entering local review gates a queued or in-flight automatic cloud refresh before director synchronization',async()=>{
 const queued=refreshFixture();queued.section.current='art-review';await queued.refresh();assert.equal(queued.reads.length,0);assert.equal(queued.syncs.length,0);
 const active=refreshFixture(),pending=active.refresh();active.section.current='art-review';active.resolveRead();await pending;assert.equal(active.syncs.length,0);assert.equal(active.applied.length,0);
});
test('explicit publication refresh still loads published assets while the local review page is active',async()=>{
 const f=refreshFixture();f.section.current='art-review';const pending=f.refresh({manual:true});f.resolveRead();await pending;assert.deepEqual(f.reads,['project-a']);assert.equal(f.applied.length,2);assert.deepEqual(f.syncs,['project-a']);
});
test('publication refresh cannot apply data after account switches on the same project',async()=>{
 const f=refreshFixture(),pending=f.refresh({manual:true});f.identity.current='another-account';f.resolveRead();await pending;assert.equal(f.applied.length,0);assert.equal(f.syncs.length,0);
});


test('publication completion waits for an older refresh then requests the final project',async()=>{
 const f=refreshFixture(),older=f.refresh({manual:true}),final=f.refresh({manual:true,publicationComplete:true});
 assert.equal(f.reads.length,1);f.resolveRead();await Promise.all([older,final]);assert.deepEqual(f.reads,['project-a','project-a']);
});
