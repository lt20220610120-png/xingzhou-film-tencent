// Activated only by the release verifier. Real profiles and project files are never opened.
const fs = require('node:fs');
const path = require('node:path');
module.exports = function configurePackagedSmoke(app) {
  const root = process.env.XINGZHOU_SMOKE_TEST_ROOT;
  if (!root) return false;
  if (!path.isAbsolute(root)) throw new Error('Smoke test root must be absolute');
  const startupOnly = process.env.XINGZHOU_SMOKE_STARTUP_ONLY === '1';
  globalThis.fetch = async () => { throw new Error('Network disabled during packaged smoke test'); };
  for (const key of ['appData', 'userData', 'documents', 'temp']) {
    const dir = path.join(root, key); fs.mkdirSync(dir, { recursive: true }); app.setPath(key, dir);
  }
  const legacyProfile = {id:'fixture-retired-profile',provider:'doubaoWork',name:'旧模型配置',model:'legacy'};
  const currentProfile = {id:'fixture-current-profile',provider:'custom',name:'现有模型配置',model:'current',endpoint:'https://example.invalid/v1'};
  const legacyProject = {id:'fixture-legacy-project',name:'历史剧本',episodes:[{id:'fixture-episode',result:'保留历史正文'}]};
  const dataDirectory = path.join(app.getPath('documents'),'行舟影视资料');
  fs.mkdirSync(dataDirectory,{recursive:true});
  fs.writeFileSync(path.join(dataDirectory,'xingzhou-data.json'),JSON.stringify({
    apiProfiles:[legacyProfile,currentProfile],activeApiId:legacyProfile.id,scriptProjects:[legacyProject],
    chatSessions:[{id:'fixture-legacy-chat',profileId:legacyProfile.id,messages:[{role:'assistant',content:'保留历史对话'}]}]
  }));
  // Previously activated monthly installation: offline startup must stay locked.
  fs.writeFileSync(path.join(app.getPath('userData'),'software-license-route.json'),JSON.stringify({monthly:true}));
  const report = { version: app.getVersion(), errors: [] };
  const finish = (success) => { clearTimeout(deadline); report.success = success; fs.writeFileSync(path.join(root,'report.json'), JSON.stringify(report,null,2)); app.exit(success ? 0 : 1); };
  const deadline = setTimeout(() => { report.errors.push('Startup timed out'); finish(false); }, 25000);
  process.on('uncaughtException', error => { report.errors.push(error.stack || error.message); finish(false); });
  process.on('unhandledRejection', error => { report.errors.push(String(error)); finish(false); });
  app.whenReady().then(() => {
    const { session } = require('electron');
    session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']}, (_, done) => done({cancel:true}));
    if (startupOnly) require('./cloud-access-service.cjs').configureCloudFetch(async () => {
      throw new Error('Outbound gateway blocked by the startup smoke test');
    });
  });
  let mainWindowClaimed=false;
  app.on('browser-window-created', (_, win) => {
    if(mainWindowClaimed)return; // Run app checks once; image decoder windows have their own bounded lifecycle.
    mainWindowClaimed=true;
    win.webContents.on('did-fail-load', (_, code, description) => { report.errors.push(`Load failed ${code} ${description}`); finish(false); });
    win.webContents.once('did-finish-load', async () => {
      try {
        if (startupOnly) {
          report.startup = await win.webContents.executeJavaScript("Boolean(document.body && window.xingzhou?.authSession)");
          finish(report.startup);
          return;
        }
        report.likeConnectorBridge=await win.webContents.executeJavaScript("['likeStatus','likePairing','likeBind','likeOpenProject','likeExtensionFolder'].every(k=>typeof window.xingzhou[k]==='function')");if(!report.likeConnectorBridge)throw Error('Like connector preload bridge missing');
        report.desktopWorkflowCut=await win.webContents.executeJavaScript(`(async()=>{const api=window.xingzhou;const retired=Object.keys(api).some(key=>/^(adminWorkflow|production|onProduction)/.test(key));let denied=false;try{denied=(await api.promptArtSave({}))?.__xingzhouIpcFailure===true;}catch{denied=true;}return {retired,denied,associationDisabled:!(await api.promptArtStatus()).enabled};})()`);
        if(report.desktopWorkflowCut.retired||!report.desktopWorkflowCut.denied||!report.desktopWorkflowCut.associationDisabled)throw Error('Workflow removal or prompt binding access gate failed');
        report.importedBindingBridge=await win.webContents.executeJavaScript("typeof window.xingzhou.promptArtImageInputs==='function'");
        if(!report.importedBindingBridge)throw Error('Imported image binding bridge missing');
        const {validateGeneratedImage}=require('./generated-image.cjs');
        const imageBytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAACXBIWXMAAAAAAAAAAQCEeRdzAAAA1klEQVR4nC3PMUoDQRSA4f/NzKo4Yd1FTKURLMwNrOwsPIoHSCXWYpWLeAHxGPaCpYWaUZKJxp19Txbs/6/45S11V4ul3jmh9RjaC2LgVFJTu+uQcpkjxNwJq40wqZW+gwHklc4DJtEJxG3h4clzfihMj/4jJQYQHDYIchKel47jxqCDUW0EgCoIL+8O7eE1weO95+KyJ7RG8GIs1o71r3B2qpRP4WSsHEwM20AohbzrNU7HCvtCJUbljZ9v2BLLoRnJ7ONLb0uR1nodLjGH23GWwp6/+QMHFFqTxoOD/QAAAABJRU5ErkJggg==','base64');
        report.generatedImageValidation={png:await validateGeneratedImage(imageBytes)==='image/png',invalid:false};
        try{await validateGeneratedImage(Buffer.from('<html>image missing</html>'));}catch(e){report.generatedImageValidation.invalid=e.code==='IMAGE_CONTENT_INVALID';}
        report.generatedImageValidation.webp=await validateGeneratedImage(Buffer.from('UklGRpAAAABXRUJQVlA4WAoAAAAQAAAABwAABwAAQUxQSCsAAAABN6AgbQNG+JT/2YiI+EYNMAhJys28wRtk8BQhRFD+GClE9D8bVhBeQaZ8AFZQOCA+AAAA0AEAnQEqCAAIAAIANCUAToAelO4WjcAA/vtg0CSUG7etJ2p8SxB77CE19FsfzP9eOtvpIPZh75/K/yiAAAA=','base64'))==='image/webp';
        report.generatedImageValidation.gif=await validateGeneratedImage(Buffer.from('R0lGODlhCAAIAPcfAAAAACQAAEgAAGwAAJAAALQAANgAAPwAAAAkACQkAEgkAGwkAJAkALQkANgkAPwkAABIACRIAEhIAGxIAJBIALRIANhIAPxIAABsACRsAEhsAGxsAJBsALRsANhsAPxsAACQACSQAEiQAGyQAJCQALSQANiQAPyQAAC0ACS0AEi0AGy0AJC0ALS0ANi0APy0AADYACTYAEjYAGzYAJDYALTYANjYAPzYAAD8ACT8AEj8AGz8AJD8ALT8ANj8APz8AAAAVSQAVUgAVWwAVZAAVbQAVdgAVfwAVQAkVSQkVUgkVWwkVZAkVbQkVdgkVfwkVQBIVSRIVUhIVWxIVZBIVbRIVdhIVfxIVQBsVSRsVUhsVWxsVZBsVbRsVdhsVfxsVQCQVSSQVUiQVWyQVZCQVbSQVdiQVfyQVQC0VSS0VUi0VWy0VZC0VbS0Vdi0Vfy0VQDYVSTYVUjYVWzYVZDYVbTYVdjYVfzYVQD8VST8VUj8VWz8VZD8VbT8Vdj8Vfz8VQAAqiQAqkgAqmwAqpAAqrQAqtgAqvwAqgAkqiQkqkgkqmwkqpAkqrQkqtgkqvwkqgBIqiRIqkhIqmxIqpBIqrRIqthIqvxIqgBsqiRsqkhsqmxsqpBsqrRsqthsqvxsqgCQqiSQqkiQqmyQqpCQqrSQqtiQqvyQqgC0qiS0qki0qmy0qpC0qrS0qti0qvy0qgDYqiTYqkjYqmzYqpDYqrTYqtjYqvzYqgD8qiT8qkj8qmz8qpD8qrT8qtj8qvz8qgAA/yQA/0gA/2wA/5AA/7QA/9gA//wA/wAk/yQk/0gk/2wk/5Ak/7Qk/9gk//wk/wBI/yRI/0hI/2xI/5BI/7RI/9hI//xI/wBs/yRs/0hs/2xs/5Bs/7Rs/9hs//xs/wCQ/ySQ/0iQ/2yQ/5CQ/7SQ/9iQ//yQ/wC0/yS0/0i0/2y0/5C0/7S0/9i0//y0/wDY/yTY/0jY/2zY/5DY/7TY/9jY//zY/wD8/yT8/0j8/2z8/5D8/7T8/9j8//z8/yH/C05FVFNDQVBFMi4wAwEAAAAh+QQEBAAfACwAAAAACAAIAAAIMgD/2fM30N69fwTtKVxYcJ09gQIfjiNnsGC9iRTvKazXrp27f/cIQrR3y19Ee7YM/gsIADs=','base64'))==='image/gif';
        report.generatedImageValidation.avif=await validateGeneratedImage(Buffer.from('AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAAD5bWV0YQAAAAAAAAAvaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAFBpY3R1cmVIYW5kbGVyAAAAAA5waXRtAAAAAAABAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAASEAAAA6AAAAKGlpbmYAAAAAAAEAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAAGppcHJwAAAAS2lwY28AAAAUaXNwZQAAAAAAAAAIAAAACAAAABBwaXhpAAAAAAMICAgAAAAMYXYxQ4EgAAAAAAATY29scm5jbHgAAgACAACAAAAAF2lwbWEAAAAAAAAAAQABBAECgwQAAABCbWRhdAoMIAAAARfn180BDQAgMioQAMAAAKAQKABwIK6RZF4Y4be65ws3VfzVeTlwLnkNZaXBbDl7DroXROE=','base64'))==='image/avif';
        if(!Object.values(report.generatedImageValidation).every(Boolean))throw Error('Generated image decoding validation failed');
        report.storyboardPreflight=await require('./storyboard-preflight-smoke.cjs')(root,imageBytes);
        const JSZip = require('jszip');
        const zip = new JSZip();
        zip.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
        zip.file('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
        zip.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>行舟安装包验证</w:t></w:r></w:p></w:body></w:document>');
        const buffer = await zip.generateAsync({type:'nodebuffer'});
        const result = await require('mammoth').extractRawText({buffer});
        report.docxImport = result.value.trim() === '行舟安装包验证';
        const creatorContent = '第17集\n17-1 旧书店 日 内\n人物：林舟\n△归还旧包。\n林舟：记忆仍在。';
        const creatorBuffer = require('./creator-documents.cjs').buildCreatorDocument({name:'创作终稿',content:creatorContent,format:'docx'});
        const creatorRoundTrip = await require('mammoth').extractRawText({buffer:creatorBuffer});
        report.creatorWorkspace = {docxRoundTrip:creatorRoundTrip.value.replace(/\n\n/g,'\n').trim() === creatorContent,
          bridge:await win.webContents.executeJavaScript("['saveCreatorDocument','importCreatorVideo','loadState','saveState'].every(name=>typeof window.xingzhou?.[name]==='function')")};
        const { pathToFileURL } = require('node:url');
        const {initializeClientDistribution}=await import(pathToFileURL(path.join(__dirname,'../core/clientDistribution.js')).href);
        const {createInitialState}=await import(pathToFileURL(path.join(__dirname,'../core/projectStore.js')).href);
        const clean=initializeClientDistribution(createInitialState(),{fresh:true});
        report.cleanClient={edition:clean.clientEdition==='clean-v1',skills:clean.skills.length===3&&clean.skills.every(s=>s.protected&&!s.content&&!s.files),empty:['directorProjects','apiProfiles','mediaProfiles','canvases'].every(k=>clean[k].length===0),ftClient:typeof require('./fnko-client.cjs').submit==='function',protectedBridge:typeof require('./protected-skill-client.cjs').requestProtectedSkill==='function'};
        if(!Object.values(report.cleanClient).every(Boolean))throw Error('Clean client package validation failed');
        const videoProvider=require('./video-provider.cjs');
        const videoConfig=await videoProvider.config({endpoint:'https://example.invalid/v1',videoProtocol:'videos-json'});
        const {profileModels}=await import(pathToFileURL(path.join(__dirname,'../core/videoCatalog.js')).href);
        report.videoProviders={modulesLoad:typeof videoProvider.submit==='function',configuration:videoConfig.adapter.submitPath==='videos',futureCatalog:profileModels({kind:'video',endpoint:'https://example.invalid/v1',model:'future-model',modelCatalog:[{id:'future-model',kind:'video',capabilities:{durations:[7]}}]}).some(m=>m.id==='future-model'&&m.durations[0]===7)};
        const longVideo={endpoint:'https://example.invalid/v1',videoProtocol:'videos-json',apiKey:'fixture',model:'happywan',
          prompt:'打包预检',duration:45,resolution:'720p',modelCapabilities:{durationRange:{min:1,max:60},durationByResolution:{'1080p':{max:30}}}};
        const rejectsDuration=input=>videoProvider.preflight(input).then(()=>false,error=>/时长/.test(error.message));
        await videoProvider.preflight(longVideo);
        report.videoProviders.longDurationPreflight={
          acceptsDeclared45:true,
          rejectsLimitedResolution:await rejectsDuration({...longVideo,resolution:'1080p'}),
          rejectsUnknownModel:await rejectsDuration({...longVideo,modelCapabilities:{}}),
        };
        if(!Object.values(report.videoProviders.longDurationPreflight).every(Boolean))throw Error('Packaged 45-second video preflight validation failed');
        const libtvCore=await import(pathToFileURL(path.join(__dirname,'../core/libtv.js')).href);
        const libtvModule=require('./libtv-service.cjs');
        const libtvSmokeDir=path.join(root,'libtv-credentials-smoke'),libtvAccountDir=path.join(libtvSmokeDir,'accounts','b'.repeat(32));fs.mkdirSync(libtvAccountDir,{recursive:true});fs.writeFileSync(path.join(libtvAccountDir,'credentials.json'),JSON.stringify({token:'smoke-only-fixture'}));
        const libtvSmoke=libtvModule.createLibTVService({root:libtvSmokeDir,safeStorage:require('electron').safeStorage,runCLI:async()=>({}),ensureBinary:async()=>'/mock'});await libtvSmoke.close();
        report.videoPoolDownload=await win.webContents.executeJavaScript(`(async()=>{
          const api=window.xingzhou;
          const bridge=['projectVideoDownloadStatus','projectVideoDownloadClear','projectVideoExport','onProjectVideoExportProgress'].every(name=>typeof api?.[name]==='function');
          let denied=false;
          try{await api.projectVideoDownloadStatus({projectId:'unrelated-test',storyboardVersionId:'legacy'});}
          catch{denied=true;}
          return {bridge,denied};
        })()`);
        if(!Object.values(report.videoPoolDownload).every(Boolean))throw Error('Video pool continuation bridge or access guard unavailable');
        report.libtv={module:typeof libtvModule.createLibTVService==='function',schema:libtvCore.libtvGenerationParams(libtvCore.libtvModel({modelKey:'qa-image',modelName:'QA图片',schema:{properties:{}}},'image'),{kind:'image',prompt:'模拟'}).model==='QA图片',startupSeal:!fs.existsSync(path.join(libtvAccountDir,'credentials.json'))&&fs.existsSync(path.join(libtvAccountDir,'credentials.enc')),bridge:await win.webContents.executeJavaScript("['libtvStatus','libtvLogin','libtvLogout','libtvModels','libtvModelSchema','libtvAccounts','libtvUseAccount','libtvCancelLogin','libtvNetworkSettings','libtvSaveNetworkSettings','libtvTestConnection','libtvCancelConnectionTest','libtvCancelGeneration','onLibTVProgress','libtvReferenceUploadPreferences','libtvSaveReferenceUploadPreferences','libtvCaptureReferenceUpload'].every(name=>typeof window.xingzhou?.[name]==='function')")};
        if(!Object.values(report.libtv).every(Boolean))throw Error('LibTV package runtime validation failed');
        const ip = await import(pathToFileURL(path.join(__dirname,'../core/ipWorkspace.js')).href);
        const { IP_BUILTIN_SKILLS } = await import(pathToFileURL(path.join(__dirname,'../core/ipBuiltinSkills.js')).href);
        const { archiveCreatorProject } = await import(pathToFileURL(path.join(__dirname,'../core/creatorWorkspace.js')).href);
        const worldEngine=await import(pathToFileURL(path.join(__dirname,'../world-simulation/engine.js')).href);
        const {putWorld}=await import(pathToFileURL(path.join(__dirname,'../core/worldSimulationAdapter.js')).href);
        const {normalizeState}=await import(pathToFileURL(path.join(__dirname,'../core/projectStore.js')).href);
        const legacyState=normalizeState(await win.webContents.executeJavaScript('window.xingzhou.loadState()'));
        const retiredBridges=['doubaoWorkStatus','doubaoWorkOpenLogin','doubaoWorkModels','licenseRoute','chatgptWebModels','analysisSave','directorQuickRemoveRun','generationArchive'];
        report.retiredDesktop={
          bridgeRemoved:await win.webContents.executeJavaScript(`${JSON.stringify(retiredBridges)}.every(name=>typeof window.xingzhou?.[name]==='undefined')`),
          legacyConfigArchived:legacyState.retiredApiProfiles?.some(profile=>profile.id===legacyProfile.id&&profile.model===legacyProfile.model),
          activeModelCleared:legacyState.activeApiId===null&&legacyState.apiProfiles.map(profile=>profile.id).join()===currentProfile.id,
          legacyProjectReadable:legacyState.scriptProjects.some(project=>project.id===legacyProject.id&&project.episodes[0].result==='保留历史正文'),
          historicalChatReadable:legacyState.chatSessions.some(chat=>chat.profileId===legacyProfile.id&&chat.messages[0].content==='保留历史对话'),
          canvasBridgePreserved:await win.webContents.executeJavaScript("typeof window.xingzhou.openCanvasWindow==='function'")
        };
        if(!Object.values(report.retiredDesktop).every(Boolean))throw Error('Retired provider compatibility validation failed');
        const world=worldEngine.createWorld({characters:[{id:'hero',name:'安装包测试人物'}]},{source:{projectId:'world-smoke'}});
        const worldProject=putWorld({id:'world-smoke',name:'世界保存验收',creator:{mode:'framework'},episodes:[{id:'old',result:'原正文'}]},world);
        await win.webContents.executeJavaScript(`window.xingzhou.saveState(${JSON.stringify(normalizeState({scriptProjects:[worldProject]}))})`);
        const restoredWorld=await win.webContents.executeJavaScript('window.xingzhou.loadState()');
        const loadedProject=normalizeState(restoredWorld).scriptProjects.find(p=>p.id==='world-smoke');
        report.worldSimulation={module:true,localRoundTrip:worldEngine.branchState(loadedProject.creator.worldSimulation.worlds[0]).characters.hero.name==='安装包测试人物',originalBody:loadedProject.episodes[0].result==='原正文'};
        const recycle=await import(pathToFileURL(path.join(__dirname,'../core/projectRecycle.js')).href);
        const {mergePersistedState,mergeDirectorSnapshot}=await import(pathToFileURL(path.join(__dirname,'../core/projectStore.js')).href);
        const localDirector={id:'recycle-director',name:'回收站导演验收',episodes:[{id:'scene',prompts:[{text:'保留提示词'}]}]};
        let trashed=normalizeState({...restoredWorld,directorProjects:[localDirector]});
        trashed=recycle.recycleProject(trashed,'script','world-smoke');trashed=recycle.recycleProject(trashed,'director',localDirector.id);
        await win.webContents.executeJavaScript(`window.xingzhou.saveState(${JSON.stringify(trashed)})`);
        await win.webContents.executeJavaScript(`window.xingzhou.saveDirectorProjects(${JSON.stringify([localDirector])})`);
        const binSaved=await win.webContents.executeJavaScript('window.xingzhou.loadState()');
        const staleDirectors=await win.webContents.executeJavaScript('window.xingzhou.loadDirectorProjects()');
        const mergedBin=mergePersistedState({}, mergeDirectorSnapshot(binSaved,staleDirectors));
        const item=recycle.recycleState(mergedBin).items.find(i=>i.kind==='script');
        const restoredBin=recycle.restoreRecycledProject(mergedBin,item.id);
        await win.webContents.executeJavaScript(`window.xingzhou.saveState(${JSON.stringify(restoredBin)})`);
        const savedRestore=normalizeState(await win.webContents.executeJavaScript('window.xingzhou.loadState()'));
        const directorItem=savedRestore.projectRecycle.items.find(i=>i.kind==='director');
        const restoredDirector=recycle.restoreRecycledProject(savedRestore,directorItem.id);
        await win.webContents.executeJavaScript(`window.xingzhou.saveState(${JSON.stringify(restoredDirector)})`);
        await win.webContents.executeJavaScript('window.xingzhou.saveDirectorProjects([])');
        const restoredMain=await win.webContents.executeJavaScript('window.xingzhou.loadState()');
        const emptySecondary=await win.webContents.executeJavaScript('window.xingzhou.loadDirectorProjects()');
        const reopenedDirector=mergePersistedState(trashed,mergeDirectorSnapshot(restoredMain,emptySecondary));
        report.projectRecycle={threeDays:recycle.recycleState(binSaved).policy.retentionDays===3,collabBridge:await win.webContents.executeJavaScript("['collabListRecycle','collabCleanupRecycle','collabPurgeProject'].every(key=>typeof window.xingzhou?.[key]==='function')"),fullSnapshot:item.project.episodes[0].result==='原正文',secondaryFileSuppressed:mergedBin.directorProjects.length===0,restoredId:savedRestore.scriptProjects[0].id==='world-smoke',restoredBody:savedRestore.scriptProjects[0].episodes[0].result==='原正文',audit:recycle.recycleState(savedRestore).audit.some(r=>r.action==='restored'),mainRestoreSurvivesEmptySecondary:reopenedDirector.directorProjects[0]?.id===localDirector.id};
        let ipState = ip.createIPProject({fruitProjects:[],scriptProjects:[],scriptLibrary:[]},{name:'安装包 IP 验证',duration:60});
        const ipId = ipState.fruitProjects[0].id;
        const novel = '第一章 归还\r\n女主归还包。\r\n第二章 相识\r\n两人相识。';
        ipState = ip.importIPNovel(ipState,ipId,{name:'验证小说.txt',content:novel});
        const chapters = ip.getIPProject(ipState,ipId).creator.ip.source.chapters;
        // Synthetic nodes verify storage and duration validation, not a claim
        // that this tiny fixture contains enough story for fifty real episodes.
        const smokeEpisode = {chapterIds:chapters.map(c=>c.id),outline:'归还后相识'};
        let rejectsUndersized=false;
        try{ip.applyIPPlan(ipState,ipId,{episodes:[smokeEpisode]});}catch(error){rejectsUndersized=/至少50集/.test(error.message);}
        ipState = ip.applyIPPlan(ipState,ipId,{episodes:Array.from({length:50},()=>({...smokeEpisode}))});
        const ipEpisode = ip.getIPProject(ipState,ipId).episodes[1];
        ipState = ip.updateIPDraft(ipState,ipId,ipEpisode.id,creatorContent);
        ipState = archiveCreatorProject(ipState,ipId);
        const ipArchived = ipState.scriptLibrary[0].content;
        ipState = ip.updateIPDraft(ipState,ipId,ipEpisode.id,'收录后继续修改');
        report.ipLibrary = {
          durationFloor:rejectsUndersized && ip.getIPProject(ipState,ipId).creator.ip.plan.episodes.length===50,
          builtinFiles:IP_BUILTIN_SKILLS.map(skill=>skill.files.length + (skill.content ? 1 : 0)),
          chapterMapping:ip.ipOriginal(ip.getIPProject(ipState,ipId),ip.getIPProject(ipState,ipId).episodes[1]) === novel,
          snapshot:ipState.scriptLibrary[0].content === ipArchived && ipArchived.includes(creatorContent),
          textDecoding:require('./text-import.cjs').decodeImportText(Buffer.from([0xd6,0xd0,0xce,0xc4])).content === '中文'
        };
        report.geminiWeb = {modulesLoad:typeof require('./gemini-web.cjs').createGeminiWebService==='function' && typeof require('./gemini-shutdown.cjs').createGeminiQuitHandler==='function',bridge:await win.webContents.executeJavaScript("['geminiWebStatus','geminiWebOpenLogin','geminiWebModels'].every(name=>typeof window.xingzhou?.[name]==='function')")};
        report.chatgptWeb={modulesLoad:typeof require('./chatgpt-web.cjs').createChatGPTWebService==='function',bridge:await win.webContents.executeJavaScript("['chatgptWebStatus','chatgptWebOpenLogin'].every(name=>typeof window.xingzhou?.[name]==='function')")};
        const helper = fs.readFileSync(path.join(__dirname, 'workbuddy-archive.py'), 'utf8');
        report.workBuddy = { helperBundled: helper.includes('def extract(') && helper.includes('sqlite3') && helper.includes('--inspect-data'), modulesLoad: typeof require('./workbuddy-panel.cjs').createWorkBuddyPanel === 'function' && typeof require('./workbuddy-service.cjs').createWorkBuddyService === 'function' && typeof require('./workbuddy-update.cjs').createWorkBuddyUpdater === 'function' };
        const startupLog=path.join(app.getPath('userData'),'startup.log');
        const startupText=fs.existsSync(startupLog)?fs.readFileSync(startupLog,'utf8'):'';
        report.startupHealth={clean:!/(?:^|\n).*?(?:ready Error|Cannot find module|fallback-window)/.test(startupText)};
        report.projectService=await win.webContents.executeJavaScript(`(async()=>{try{const rows=await window.xingzhou.collabListProjects();if(rows?.__xingzhouIpcFailure===true)throw Error(rows.message);return{initialized:Array.isArray(rows)};}catch(error){const message=String(error?.message||error);return{initialized:/请先登录|登录账号|授权/.test(message)&&!/undefined|Cannot find module|尚未初始化/.test(message),message};}})()`);
        report.storyboardVideoImport={
          module:typeof require('./storyboard-video-import.cjs').importStoryboardVideos==='function',
          bridge:await win.webContents.executeJavaScript("typeof window.xingzhou?.projectVideoImport==='function'"),
          anonymousDenied:await win.webContents.executeJavaScript("(async()=>{try{await window.xingzhou.projectVideoImport({projectId:'fixture',shotId:'fixture'});return false;}catch{return true;}})()"),
        };
        if(!Object.values(report.storyboardVideoImport).every(Boolean))throw Error('Storyboard video import authorization or bridge failed');
        report.editing={
           module:typeof require('./project-editing.cjs').createProjectEditing==='function',
           bridge:await win.webContents.executeJavaScript("typeof window.xingzhou?.projectEditing==='function'"),
           anonymousDenied:await win.webContents.executeJavaScript("(async()=>{try{const value=await window.xingzhou.projectEditing({action:'load',clientId:'smoke',projectId:'sample',storyboardVersionId:'legacy'});return value?.__xingzhouIpcFailure===true;}catch{return true;}})()"),
           skill:require('fs').existsSync(require('path').join(__dirname,'editing-skills','company.md')),
        };
        if(!Object.values(report.editing).every(Boolean))throw Error('Project editing runtime or authorization failed');
        report.jianyingDraft={module:typeof require('./jianying-draft.cjs').exportJianyingDraft==='function',bridge:await win.webContents.executeJavaScript("typeof window.xingzhou.projectJianyingDraft==='function'")};
        if(!report.jianyingDraft.module||!report.jianyingDraft.bridge)throw Error('Jianying draft export is missing');
        report.workBuddy.statusCall=await win.webContents.executeJavaScript(`(async()=>{try{const status=await window.xingzhou.workBuddyStatus();return{initialized:!!status&&typeof status==='object'};}catch(error){const message=String(error?.message||error);return{initialized:/管理员账号登录|授权|登录已失效/.test(message)&&!/尚未初始化|undefined|Cannot find module/.test(message),message};}})()`);
        for (let attempt=0;attempt<30;attempt++) {
          await new Promise(resolve => setTimeout(resolve,250));
          report.page = await win.webContents.executeJavaScript('({ title: document.title, text: document.body.innerText.slice(0,1500), bridge: typeof window.xingzhou?.appVersion === "function", roles: document.querySelectorAll(".studio-role").length })');
          if(report.page.text.includes('激活行舟影视')&&!report.page.text.includes('正在验证设备授权')) break;
        }
        report.startupWindow={size:win.getSize(),resizable:win.isResizable()};if(Math.abs(report.startupWindow.size[0]-520)>8||Math.abs(report.startupWindow.size[1]-450)>8||report.startupWindow.resizable)throw Error('Startup lock window must be compact');
        fs.writeFileSync(path.join(root,'startup-lock.png'),(await win.webContents.capturePage()).toPNG());
        await win.webContents.executeJavaScript("window.xingzhou.appAccessStage('account')");report.startupWindow.accountSize=win.getSize();if(report.startupWindow.accountSize[0]<1120)throw Error('Account window must restore normal size');
        await win.webContents.executeJavaScript("window.xingzhou.appAccessStage('lock')");report.startupWindow.relockedSize=win.getSize();if(Math.abs(win.getSize()[0]-520)>8||win.isResizable())throw Error('Native relock failed '+JSON.stringify(report.startupWindow));
        report.codexLocal={module:typeof require('./codex-catalog.cjs').readLocalCodexCatalog==='function',bridge:await win.webContents.executeJavaScript("typeof window.xingzhou?.codexLocalCatalog==='function'")};
        if(!Object.values(report.codexLocal).every(Boolean))throw Error('Local Codex catalog bridge missing');
        report.softwareLicense=await win.webContents.executeJavaScript(`(() => {
          const lock = document.querySelector('.startup-license-lock');
          return {
            bridge: ['licenseCheck','licensePrepare','licenseRedeem','licenseAdmin'].every(key => typeof window.xingzhou[key] === 'function'),
            gate: lock?.querySelectorAll('input').length === 1 && Boolean(lock.querySelector('form button[type=submit]')),
            existingAccount: lock?.querySelector('.startup-lock-login')?.textContent.trim() === '已有账号登录',
            rolesHidden: document.querySelectorAll('.studio-role').length === 0,
            noEntry: !document.querySelector('#app-sidebar'),
            updates: typeof window.xingzhou.checkUpdate === 'function' && !document.querySelector('.license-update'),
          };
        })()`);
        const mediaDir=path.join(root,'documents','行舟影视资料','画布素材','整本提示词素材');
        fs.mkdirSync(mediaDir,{recursive:true});
        const files=['图片.png','音频.wav','视频.mp4'].map((name,index)=>{
          const file=path.join(mediaDir,name);
          fs.writeFileSync(file,index===0?Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAACXBIWXMAAAAAAAAAAQCEeRdzAAAA1klEQVR4nC3PMUoDQRSA4f/NzKo4Yd1FTKURLMwNrOwsPIoHSCXWYpWLeAHxGPaCpYWaUZKJxp19Txbs/6/45S11V4ul3jmh9RjaC2LgVFJTu+uQcpkjxNwJq40wqZW+gwHklc4DJtEJxG3h4clzfihMj/4jJQYQHDYIchKel47jxqCDUW0EgCoIL+8O7eE1weO95+KyJ7RG8GIs1o71r3B2qpRP4WSsHEwM20AohbzrNU7HCvtCJUbljZ9v2BLLoRnJ7ONLb0uR1nodLjGH23GWwp6/+QMHFFqTxoOD/QAAAABJRU5ErkJggg==','base64'):Buffer.from([index,1,2,3]));
          return `xzmedia://local/${encodeURIComponent(file)}`;
        });
        const {net}=require('electron');
        const results=await Promise.all(files.map(async url=>{try{const response=await net.fetch(url);return {status:response.status,length:(await response.arrayBuffer()).byteLength};}catch(error){return {error:String(error)};}}));
        const image=await win.webContents.executeJavaScript(`new Promise(resolve=>{const img=new Image();img.onload=()=>resolve({loaded:true,width:img.naturalWidth});img.onerror=()=>resolve({loaded:false});img.src=${JSON.stringify(files[0])};})`);
        report.localMedia={results,image};
        report.videoPreview=await require('./video-preview-smoke.cjs')(win,mediaDir);
        report.audioPreview=await require('./audio-preview-smoke.cjs')(win,mediaDir);
        report.projectVoiceBridge=await win.webContents.executeJavaScript("['collabListVoiceSlots','collabUpdateVoiceSlot','collabVoiceUpload','validateProjectVoiceAudio'].every(name=>typeof window.xingzhou?.[name]==='function')");
        if(!report.projectVoiceBridge)throw Error('角色音色包内桥接不完整');
        report.cosMedia=await require('./cos-media-smoke.cjs')(root);
        report.workBuddy.bridge = await win.webContents.executeJavaScript('typeof window.xingzhou?.workBuddyOpen === "function" && typeof window.xingzhou?.onWorkBuddyState === "function"');
        report.artReview = await win.webContents.executeJavaScript(`(async () => {
          const api = window.xingzhou;
          const bridge = ['artReviewLoadLocal','artReviewSaveLocal','collabArtReviewSave','collabArtReviewPublish'].every(name => typeof api?.[name] === 'function');
          if (!bridge) return {bridge, localRoundTrip:false};
          const projectId = 'packaged-art-review-smoke';
          await api.artReviewSaveLocal({projectId,data:{episodes:{1:{state:'睡衣',pending:true}}}});
          const restored = await api.artReviewLoadLocal({projectId});
          return {bridge,localRoundTrip:restored?.episodes?.[1]?.state === '睡衣' && restored.episodes[1].pending === true};
        })()`);
        const {safeStorage}=require('electron');
        const sessionDir=path.join(root,'encrypted-session-check');
        fs.mkdirSync(sessionDir,{recursive:true});
        const sessionFile=path.join(sessionDir,'cloud-session.json');
        fs.writeFileSync(sessionFile,JSON.stringify({token:'synthetic-smoke-token',account:{id:'synthetic'}}));
        const secureStore=require('./session-store.cjs').createSessionStore(sessionDir,safeStorage);
        const restored=secureStore.read();
        win.webContents.openDevTools({mode:'bottom',activate:false});
        await new Promise(resolve=>setTimeout(resolve,100));
        report.security={
          systemEncryption:safeStorage.isEncryptionAvailable(),
          migrated:restored?.token==='synthetic-smoke-token' && !fs.readFileSync(sessionFile,'utf8').includes('synthetic-smoke-token'),
          ipcGenerationDenied:await win.webContents.executeJavaScript("window.xingzhou.aiChat({prompt:'synthetic no-login test'}).then(()=>false,error=>/登录|授权|无法连接云端/.test(error.message))"),
          csp:await win.webContents.executeJavaScript("!!document.querySelector('meta[http-equiv=\"Content-Security-Policy\"]')?.content.includes(\"script-src 'self'\")"),
          sandbox:win.webContents.getLastWebPreferences().sandbox===true,
          devToolsDisabled:!win.webContents.isDevToolsOpened(),
        };
        report.winAI=await require('./win-ai-packaged-smoke.cjs')(win);
        const {session}=require('electron');
        session.defaultSession.webRequest.onBeforeRequest((details,callback)=>callback({cancel:/^https?:/.test(details.url)}));
        await win.webContents.executeJavaScript("new Promise(resolve=>{const frame=document.createElement('iframe');frame.id='security-canvas-check';frame.onload=()=>resolve(true);frame.onerror=()=>resolve(false);frame.src='xzapp://canvas/index.html#/canvas';document.body.append(frame);setTimeout(()=>resolve(false),5000);})");
        const embedded=win.webContents.mainFrame.frames.find(frame=>frame.url.startsWith('xzapp://canvas/index.html'));
        if(embedded){
          for(let attempt=0;attempt<20;attempt++){
            const status=await embedded.executeJavaScript("({rendered:document.body.innerText.length>10,bridge:typeof window.xingzhou,title:document.title,body:document.body.innerText.slice(0,100)})");
            report.canvasDiagnostics=status;
            if(status.rendered){report.security.canvasEmbedded=status.bridge==='undefined';break;}
            await new Promise(resolve=>setTimeout(resolve,100));
          }
        }
        report.security.canvasEmbedded=report.security.canvasEmbedded===true;
        if(!embedded)report.canvasDiagnostics={frames:win.webContents.mainFrame.frames.map(frame=>frame.url)};
        await win.webContents.executeJavaScript("document.querySelector('#security-canvas-check')?.remove()");
        finish(report.startupHealth.clean && report.projectService.initialized && report.workBuddy.statusCall.initialized && Object.values(report.security).every(Boolean) && Object.values(report.worldSimulation).every(Boolean) && Object.values(report.projectRecycle).every(Boolean) && report.docxImport && report.creatorWorkspace.docxRoundTrip && report.creatorWorkspace.bridge && report.ipLibrary.durationFloor && report.ipLibrary.builtinFiles.join(',') === '9,3' && report.ipLibrary.chapterMapping && report.ipLibrary.snapshot && report.ipLibrary.textDecoding && report.geminiWeb.modulesLoad && report.geminiWeb.bridge && report.chatgptWeb.modulesLoad && report.chatgptWeb.bridge && Object.values(report.retiredDesktop).every(Boolean) && report.workBuddy.helperBundled && report.workBuddy.modulesLoad && report.workBuddy.bridge && report.artReview.bridge && report.artReview.localRoundTrip && report.page.bridge && Object.values(report.softwareLicense).every(Boolean) && results.every(item=>item.status===200&&item.length>0) && image.loaded && report.errors.length === 0);
      } catch (error) { report.errors.push(error.stack || error.message); finish(false); }
    });
  });
  return true;
};
