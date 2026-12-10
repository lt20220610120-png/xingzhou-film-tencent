const {pruneUpdateCache}=require('./update-cache.cjs');
const { app, BrowserWindow, WebContentsView, session, dialog, ipcMain: rawIpcMain, protocol, net, shell, safeStorage, nativeImage } = require('electron');
const path = require('path');
app.setName('行舟影视（腾讯云版）');
app.setAppUserModelId('com.xingzhou.film.tencent');

const { spawn } = require('child_process');
const fs = require('fs');
const isPackagedSmoke = require('./packaged-smoke.cjs')(app);
if(!isPackagedSmoke){
 const profile=path.join(app.getPath('appData'),'行舟影视-腾讯云版');
 fs.mkdirSync(profile,{recursive:true});
 app.setPath('userData',profile);
 app.setPath('sessionData',profile);
}
if(!require('./runtime-health.cjs').installSingleInstance({app,getWindow:()=>mainWindow,skip:!app.isPackaged||isPackagedSmoke}))process.exit(0);
const { migrateLegacyAccountState } = require('./account-state-migration.cjs');
const { repairWindowsCredentials } = require('./credential-profile-migration.cjs');
const {LOCAL_MEDIA_PRIVILEGES,createLocalMediaHandler,exportMediaFile,videoDownloadExtension}=require('./local-media.cjs');
const {verifiedDataFile,verifiedGenerationFiles}=require('./workspace-file.cjs');
const {storyboardWorkspaceProject,storyboardVideoMatcher,isStoryboardVideoMedia}=require('../cloud-backend/shared/storyboard-workspaces.cjs');
const {extensions:storyboardVideoExtensions,storyboardVideoImportTarget,importStoryboardVideos,isManagedStoryboardVideo,ownsManagedStoryboardVideo}=require('./storyboard-video-import.cjs');
const mammoth = require('mammoth');
const { saveCreatorDocument, importCreatorVideo, loadCreatorStateWithBackup } = require('./creator-documents.cjs');
const { downloadInstaller, verifyInstaller } = require('./update-service.cjs');
const {createUpdateFetch,UPDATE_MIRRORS}=require('./update-transport.cjs');
const updateFetch=createUpdateFetch((url,options)=>net.fetch(url,options));
const updateOptions={fetchFn:updateFetch,officialMirrors:UPDATE_MIRRORS.map(base=>base+'/latest.json')};
const { fetchUpdateManifest } = require('./update-manifest.cjs');
const { TRUSTED_MANIFEST_URL } = require('./update-trust.cjs');
const { registerUpdateHandlers } = require('./update-ipc.cjs');
const { requestText, testTextConnection,assertTextProviderAvailable,isRetiredTextProfile } = require('./text-provider.cjs');
const { createGeminiWebService } = require('./gemini-web.cjs');
const { createChatGPTWebService } = require('./chatgpt-web.cjs');
const { createGeminiQuitHandler, closeDesktopResources } = require('./gemini-shutdown.cjs');
const { generateImage, generateVideo, retryImageDownload } = require('./media-service.cjs');
const { readMediaBytes, configureMediaCache, configureMediaFetch } = require('./media-network.cjs');
configureMediaFetch(require('./media-read-transport.cjs').createMediaReadFetch(net));
const desktopAPIFetch=require('./desktop-api-transport.cjs').createDesktopAPIFetch(net);
require('./win-ai-api-fetch.cjs').configureAPIFetch(desktopAPIFetch);
require('./cloud-access-service.cjs').configureCloudFetch(desktopAPIFetch);
const { createCosImageCache, cacheIdentity } = require('./cos-image-cache.cjs');
const { createAssetImagePreview } = require('./asset-image-preview.cjs');
const { discoverModels } = require('./model-discovery.cjs');
const { importMediaFiles } = require('./media-import.cjs');
const { importEpisodeMedia, importEpisodeFiles, deleteEpisodeMedia } = require('./episode-media-import.cjs');
const { exportImagesToFolder } = require('./image-export.cjs');
const { createCloudAccessService, gateway:cloudGateway,clearCloudReadCaches } = require('./cloud-access-service.cjs');
const {createWinAIPanel}=require('./win-ai-panel.cjs');
const { createCollabService } = require('./collab-service.cjs');
const { createWorkBuddyService } = require('./workbuddy-service.cjs');
const { createWorkBuddyUpdater } = require('./workbuddy-update.cjs');
const { createWorkBuddyPanel, assertTrustedFrame } = require('./workbuddy-panel.cjs');
const isDev = !app.isPackaged;
const {createSecureIpc,safeExternalUrl,protectWindow,canvasPage}=require('./ipc-security.cjs');
const {desktopRuntimeMonitor,ipcIncident}=require('./runtime-monitor.cjs');
const reportRuntime=desktopRuntimeMonitor({
 version:app.getVersion?.(),enabled:!isDev&&!isPackagedSmoke,
 token:()=>accessService?.token(),
 send:(incident,token)=>require('./cloud-access-service.cjs').gateway('runtime-incident',{incident},token,{timeoutMs:2000,singleAttempt:true}),
});
function reportIpcIncident(channel,payload,error){
 const incident=ipcIncident(channel,payload,error);
 if(!incident||isDev||isPackagedSmoke)return;
 void Promise.resolve().then(async()=>{
  if(payload?.projectId&&collabService)incident.mode=await collabService.isLocal(payload.projectId)?'local':'cloud';
  reportRuntime('main',incident.operation,incident);
 }).catch(()=>{});
}
let storyboardBatchHost=null,storyboardBatchRoot='';
let identityCleanup,libtvSession=new AbortController();
function resetLibTVSession(){
 libtvSession.abort();libtvSession=new AbortController();
}
function stopIdentityWork(source){
 resetLibTVSession();
 if(source)appendStartupLog('登录态失效清理 '+source);
 for(const controller of activeAiRequests.values())controller.abort();
 videoMonitor?.cancel();clearCloudReadCaches();collabService?.clearLocalPresence();
 activeImageCacheDir=undefined;activeImageCache=undefined;
 const previousBatch=storyboardBatchHost;
 const stopping=closeDesktopResources({editing:()=>projectEditing.revoke(true),libtv:()=>libtvService?.close(),gemini:()=>geminiWebService?.close(),chatgpt:()=>chatgptWebService?.close(),winAI:()=>winAiPanel?.revoke(),storyboard:async()=>{
  if(!previousBatch)return;
  previousBatch.stopAll();await previousBatch.idle();
  if(storyboardBatchHost===previousBatch&&!previousBatch.hasActive())storyboardBatchHost=null;
 }},name=>appendStartupLog('账号切换清理失败：'+name));
 identityCleanup=identityCleanup?Promise.allSettled([identityCleanup,stopping]):stopping;
 const pending=identityCleanup;
 void pending.finally(()=>{if(identityCleanup===pending)identityCleanup=null;});
}
const ipcMain=createSecureIpc({ipcMain:rawIpcMain,getWindow:()=>mainWindow,entryFile:path.join(__dirname,'../dist/index.html'),isDev:isDev&&!isPackagedSmoke,getAccessService:()=>accessService,getLicenseClient:()=>licenseClient,getLocalAccount:localIpcAccount,isStorageLocked:()=>directoryMigration,onIdentityChange:stopIdentityWork,onFailure:reportIpcIncident,structuredErrors:channel=>/^(?:collab-|prompt-art-|storyboard-batch-)/.test(channel)||['generation-submit','generation-refresh','media-generate-image','media-generate-video','media-retry-image-download','project-editing'].includes(channel)});
ipcMain.handle('renderer-runtime-incident',(_,{operation,mode}={})=>{
 if(['uncaught','unhandled-rejection','render-error'].includes(operation))reportRuntime('renderer',operation,{mode});
});
if (!isDev) app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu-compositing');
const CONFIG_FILE = () => path.join(app.getPath('userData'), 'storage-config.json');
const defaultDataDir = () => path.join(app.getPath('documents'), '行舟影视资料');
let licenseClient;
let accessService, geminiWebService,chatgptWebService,libtvService;
async function fetchLibTVInstaller(url,options,settings){
 if(settings.mode==='system')return net.fetch(url,options);
 const downloader=session.fromPartition('xz-libtv-connector-download',{cache:false});
 const proxy=settings.mode==='direct'?{mode:'direct'}:{mode:'fixed_servers',proxyRules:settings.proxyUrl};
 await downloader.setProxy(proxy);
 options.signal?.throwIfAborted();
 return downloader.fetch(url,options);
}
const {createLibTVReferenceImagePreparer,createLibTVReferenceUploadPreferences}=require('./libtv-reference-image.cjs');
let libtvReferenceUploadPreferences;
const getLibTVUploadPreferences=()=>libtvReferenceUploadPreferences??=createLibTVReferenceUploadPreferences(app.getPath('userData'));
const readReferenceUploadPreferences=()=>getLibTVUploadPreferences().read();
const libtvUploadClaims=require('./libtv-reference-upload-claims.cjs').createLibTVReferenceUploadClaims({
 currentOwner:()=>{
  const session=readCloudSession();
  return session?.account?.id&&session.token?JSON.stringify([session.account.id,session.token]):'';
 },
 readPreferences:readReferenceUploadPreferences,
});
const captureLibTVUploadPreferences={capture(event,payload){
 if(payload?.provider==='libtv')event.libtvAlwaysOriginal=payload.libtvReferenceUploadTicket===undefined
  ?readReferenceUploadPreferences().alwaysOriginal
  :libtvUploadClaims.consume(event.sender,payload.libtvOperationId,payload.libtvReferenceUploadTicket);
}};
const captureBatchUploadPreferences={capture(event){
 event.libtvAlwaysOriginal=readReferenceUploadPreferences().alwaysOriginal;
}};
const getLibTV=()=>libtvService||(libtvService=require('./libtv-service.cjs').createLibTVService({
 root:path.join(app.getPath('userData'),'libtv'),safeStorage,openExternal:url=>shell.openExternal(url),
 fetchFn:fetchLibTVInstaller,prepareReferenceImage:createLibTVReferenceImagePreparer({nativeImage}),readReferenceUploadPreferences,
 onCredentialError:()=>appendStartupLog('LibTV 凭据保存暂未完成，退出时将重试'),
}));
// Seal any connector lease left by an interrupted desktop session before any account panel is opened.
app.whenReady().then(()=>{try{getLibTV();}catch{appendStartupLog('LibTV 凭据恢复未完成，请重新打开连接设置');}});
let likeConnector;
const getLike=()=>likeConnector||(likeConnector=require('./like-connector.cjs').createLikeConnector({root:path.join(app.getPath('userData'),'like-connector'),safeStorage,getOwner:()=>readCloudSession()?.account?.id,allowedRoots:()=>[getDataDir()],allowVideoSubmission:true}));
for(const[channel,action]of Object.entries({'like-status':s=>s.status(),'like-pairing':s=>s.pairing(),'like-bind':(s,p)=>s.bind(p)}))ipcMain.handle(channel,async(_,p)=>{const service=getLike();await service.start();return action(service,p||{});});
ipcMain.handle('like-open-project',async(_,p)=>{const {likeProjectUrl}=await import('../core/likeConnector.js');await shell.openExternal(likeProjectUrl(p.url));return true;});
ipcMain.handle('like-extension-folder',async()=>{const folder=require('./like-extension.cjs').syncLikeExtension(app.getPath('userData'));await shell.openPath(folder);return {folder};});


const libtvAccountId=async(projectId)=>{const account=await projectAccount(projectId,{providerMetadata:!projectId});if(!account?.id||account.banned)throw Error('请先登录有效的行舟账号');return String(account.id);};
ipcMain.handle('libtv-network-settings',()=>getLibTV().networkSettings());
ipcMain.handle('libtv-save-network-settings',(_,input)=>getLibTV().saveNetworkSettings(input));
ipcMain.handle('libtv-reference-upload-preferences',()=>readReferenceUploadPreferences());
ipcMain.handle('libtv-save-reference-upload-preferences',(_,input)=>getLibTVUploadPreferences().save(input));
ipcMain.handle('libtv-capture-reference-upload',event=>event.libtvUploadClaim,{
 capture(event,input){event.libtvUploadClaim=libtvUploadClaims.reserve(event.sender,input?.operationId);},
});
ipcMain.handle('libtv-test-connection',(event,p)=>getLibTV().testConnection(String(readCloudSession()?.account?.id||''),{...p,signal:event.securitySignal}));
ipcMain.handle('libtv-cancel-connection-test',()=>libtvService?.cancelConnectionTest());
for(const [channel,action] of Object.entries({
 'libtv-projects':(s,id,p)=>s.projects(id,p),'libtv-create-project':(s,id,p)=>s.createProject(id,p.name,p),
 'libtv-use-project':(s,id,p)=>s.useProject(id,p.projectId,p.name,p),'libtv-status':(s,id,p)=>s.status(id,p),
 'libtv-login':(s,id,p)=>s.startLogin(id,p),'libtv-cancel-login':(s,id,p)=>s.cancelLogin(id,p),'libtv-logout':(s,id,p)=>s.logout(id,p),
 'libtv-pin':(s,id,p,signal)=>s.pin(id,p,{signal}),'libtv-slot-action':(s,id,p)=>s.slotAction(id,p),
 'libtv-models':(s,id,p,signal)=>s.models(id,{...p,signal}),
 'libtv-model-schema':(s,id,p,signal)=>p.refresh===true?s.refreshModelSchema(id,p.model,p.kind,{...p,signal}):s.schema(id,p.model,p.kind,signal,p),
 'libtv-accounts':(s,id,p)=>s.accounts(id,p),'libtv-use-account':(s,id,p)=>s.useAccount(id,p.accountId,p),
}))ipcMain.handle(channel,async(event,p)=>{
 const id=await libtvAccountId();
 event.securitySignal?.throwIfAborted();
 return action(getLibTV(),id,p||{},event.securitySignal);
});
const getChatGPTWeb=()=>chatgptWebService||(chatgptWebService=createChatGPTWebService({profileDir:path.join(app.getPath('userData'),'chatgpt-browser')}));
const chatgptRun=(config,options)=>getChatGPTWeb().request(config,options);
for(const [channel,method] of Object.entries({'chatgpt-web-status':'status','chatgpt-web-login':'openLogin'}))ipcMain.handle(channel,event=>{assertTrustedFrame(event,mainWindow);return getChatGPTWeb()[method]();});
const getGeminiWeb = () => geminiWebService || (geminiWebService=createGeminiWebService({profileDir:path.join(app.getPath('userData'),'gemini-browser')}));
const geminiRun = (config,options) => getGeminiWeb().request(config,options);
for(const [channel,method] of Object.entries({'gemini-web-status':'status','gemini-web-login':'openLogin','gemini-web-models':'listModels'}))ipcMain.handle(channel,(event)=>{assertTrustedFrame(event,mainWindow);return getGeminiWeb()[method]();});
let mainWindow, workBuddyService, workBuddyPanel, winAiPanel;
if(!isPackagedSmoke)app.whenReady().then(()=>require('./runtime-health.cjs').installRuntimeHealth({app,getWindow:()=>mainWindow}));
function setupWorkBuddy() {
  winAiPanel=createWinAIPanel({getWindow:()=>mainWindow,accessService,entry:challenge=>cloudGateway('win-ai-entry',{challenge},accessService.token()),WebContentsView,session,shell,onState:value=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('win-ai-state',value);}});
  workBuddyService = createWorkBuddyService({ userDataDir: app.getPath('userData') });
  const updater = createWorkBuddyUpdater({ getRoot: () => workBuddyService.getRoot(), stop: (root) => workBuddyService.stop(root), start: (root) => workBuddyService.start(root), onProgress: (value) => workBuddyPanel?.onProgress(value) }, { fetch: desktopAPIFetch });
  workBuddyPanel = createWorkBuddyPanel({ getWindow: () => mainWindow, accessService, service: workBuddyService, updater, WebContentsView, session, shell, onState: (value) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('workbuddy-state', value); } });
}
function assertWorkBuddySender(event) {
  assertTrustedFrame(event, mainWindow);
  if (!workBuddyPanel) throw new Error('WorkBuddy 集成尚未初始化');
}
for(const [channel,action]of Object.entries({'win-ai-open':p=>winAiPanel.open(p),'win-ai-bounds':p=>winAiPanel.setBounds(p),'win-ai-close':()=>winAiPanel.close(),'win-ai-hide':()=>winAiPanel.hide()}))ipcMain.handle(channel,(event,p)=>{assertTrustedFrame(event,mainWindow);if(!winAiPanel)throw Error('Win AI 尚未初始化');return action(p);});
for (const [channel, action] of Object.entries({
  'workbuddy-status': () => workBuddyPanel.status(),
  'workbuddy-open': (payload) => workBuddyPanel.open(payload),
  'workbuddy-resume': (payload) => workBuddyPanel.resume(payload),
  'workbuddy-bounds': (bounds) => workBuddyPanel.setBounds(bounds),
  'workbuddy-close': () => workBuddyPanel.close(),
  'workbuddy-check-update': () => workBuddyPanel.checkUpdate(),
  'workbuddy-update': () => workBuddyPanel.update(),
  'workbuddy-update-state': () => workBuddyPanel.updateState(),
  'workbuddy-select-root': async () => {
    await workBuddyPanel.authorize();
    if ((await workBuddyPanel.updateState()).busy) throw new Error('更新期间不能切换部署目录');
    await workBuddyPanel.close();
    const chosen = await dialog.showOpenDialog(mainWindow, { title: '选择 WorkBuddy Manager 部署目录', properties: ['openDirectory'] });
    if (chosen.canceled || !chosen.filePaths[0]) return null;
    await workBuddyPanel.authorize();
    if (workBuddyPanel.isUpdating()) throw new Error('更新期间不能切换部署目录');
    return workBuddyService.selectRoot(chosen.filePaths[0]);
  },
})) ipcMain.handle(channel, (event, payload) => { assertWorkBuddySender(event); return action(payload); });
function readJson(file, fallback=null){ try{return JSON.parse(fs.readFileSync(file,'utf8'))}catch{return fallback} }
function ensureDir(dir){ fs.mkdirSync(dir,{recursive:true}); return dir; }
let activeDataDirectory;
function getDataDir(){ return activeDataDirectory||=ensureDir(readJson(CONFIG_FILE(),{}).dataDir||defaultDataDir()); }
async function readJsonAsync(file,fallback=null){try{return JSON.parse(await fs.promises.readFile(file,'utf8'));}catch{return fallback;}}
function dataFile(dir=getDataDir()){ return path.join(dir,'xingzhou-data.json'); }
function directorProjectsDir(dir=getDataDir()){ return ensureDir(path.join(dir,'导演工作台的项目')); }
function directorProjectsFile(dir=getDataDir()){ return path.join(directorProjectsDir(dir),'director-projects.json'); }
function storageInfo(){ const dir=getDataDir(); return {dataDir:dir,dataFile:dataFile(dir),directorProjectsDir:directorProjectsDir(dir),directorProjectsFile:directorProjectsFile(dir),engine:'JSON 本地资料库'}; }

function appendStartupLog(message){try{fs.appendFileSync(path.join(app.getPath('userData'),'startup.log'),`${new Date().toISOString()} ${message}\n`,'utf8')}catch{}}
function secureMainWindow(win){
 win.webContents.on('did-create-window',child=>{child.setMenu(null);protectWindow(child,{allowUrl:()=>false,openExternal:url=>shell.openExternal(url)});});
 protectWindow(win,{entryFile:path.join(__dirname,'../dist/index.html'),isDev:isDev&&!isPackagedSmoke,allowFrameUrl:canvasPage,openExternal:url=>shell.openExternal(url)});
 if(!isDev){win.setMenu(null);win.setMenuBarVisibility(false);}
}
process.on('uncaughtException',(error)=>{reportRuntime('main','uncaught');appendStartupLog(`uncaughtException ${error?.stack||error}`);});
process.on('unhandledRejection',(error)=>{reportRuntime('main','unhandled-rejection');appendStartupLog(`unhandledRejection ${error?.stack||error}`);});
app.on('render-process-gone',(_event,contents,details)=>{
 if(contents===mainWindow?.webContents&&details.reason!=='clean-exit')reportRuntime('renderer','renderer-exit');
});
const applyAccessStage=require('./access-window.cjs').createAccessWindowController();
ipcMain.handle('app-access-stage',(_,stage)=>applyAccessStage(mainWindow,stage));
ipcMain.handle('app-access-close',()=>mainWindow?.close());
function createWindow(){ const win=new BrowserWindow({show:!isPackagedSmoke,width:520,height:450,minWidth:480,minHeight:420,resizable:false,backgroundColor:'#f4f1ea',title:'行舟影视',icon:path.join(__dirname,'../build/icon.ico'),webPreferences:{preload:path.join(__dirname,'preload.cjs'),backgroundThrottling:false,contextIsolation:true,nodeIntegration:false,sandbox:true,devTools:isDev&&!isPackagedSmoke}});mainWindow=win;secureMainWindow(win);win.on('close',event=>{if(!quitHandler.canClose()){event.preventDefault();app.quit();}});win.on('closed',()=>{if(mainWindow===win){mainWindow=null;workBuddyPanel?.revoke();winAiPanel?.revoke();}});win.webContents.on('did-start-navigation',(_event,_url,_inPlace,isMainFrame)=>{if(isMainFrame){void projectEditing.revoke();workBuddyPanel?.revoke();winAiPanel?.revoke();}});let recovered=false;win.webContents.on('did-fail-load',(_,code,description,url,isMainFrame)=>{if(!isMainFrame)return;appendStartupLog(`did-fail-load ${code} ${description} ${url}`);if(!recovered){recovered=true;setTimeout(()=>win.reload(),300)}});win.webContents.on('render-process-gone',(_,details)=>{appendStartupLog(`render-process-gone ${details.reason} ${details.exitCode}`);if(!recovered&&!win.isDestroyed()){recovered=true;setTimeout(()=>win.reload(),300)}});if(isDev&&!isPackagedSmoke)win.loadURL('http://127.0.0.1:5173');else win.loadFile(path.join(__dirname,'../dist/index.html')).catch(error=>appendStartupLog(`loadFile ${error.message}`)); }
ipcMain.handle('save-txt',async(_,{name,content})=>{const r=await dialog.showSaveDialog({defaultPath:`${name}.txt`,filters:[{name:'TXT 剧本文档',extensions:['txt']}]});if(r.canceled)return null;fs.writeFileSync(r.filePath,'\ufeff'+content,'utf8');return r.filePath});
ipcMain.handle('save-creator-document', (_, payload) => saveCreatorDocument(payload, { dialog, window: mainWindow }));
ipcMain.handle('import-creator-video', () => importCreatorVideo({ dialog, window: mainWindow }));
ipcMain.handle('save-txt-batch',async(_,{folderName,files})=>{const r=await dialog.showOpenDialog({title:'选择导出位置',properties:['openDirectory','createDirectory']});if(r.canceled||!r.filePaths[0])return null;return require('./text-batch-export.cjs').writeTextBatch(r.filePaths[0],folderName,files||[]);});
ipcMain.handle('storage-info',()=>storageInfo());
const stateBackupLoads = new Map();
let providerCache;
const stateReads=new Map(),providerKeys=['apiProfiles','mediaProfiles','activeApiId','activeImageApiId','activeVideoApiId','activeAudioApiId'];
const museProfile=state=>state?.mediaProfiles?.find(p=>p.provider==='museLocal'&&p.apiKey);
function rememberProviderSettings(file,state){
 const previousMuse=museProfile(providerCache);
 providerCache={file,...Object.fromEntries(providerKeys.filter(key=>Object.hasOwn(state||{},key)).map(key=>[key,state[key]]))};
 if(previousMuse&&!museProfile(providerCache))syncCanvasMuseRevocation();
 const profiles=providerCache.apiProfiles;
 if(Array.isArray(profiles)&&profiles.some(isRetiredTextProfile)){
  if(profiles.some(p=>isRetiredTextProfile(p)&&p.id===providerCache.activeApiId))providerCache.activeApiId=null;
  providerCache.apiProfiles=profiles.filter(p=>!isRetiredTextProfile(p));
 }
}
async function providerSettings(){
 const file=dataFile();
 if(providerCache?.file!==file)await loadPersistedState();
 if(file!==dataFile())return providerSettings();
 return providerCache?.file===file?providerCache:{};
}
let directoryMigration=false;
let preparedDirectory=null;
function loadPersistedState() {
 const file = dataFile();
 if(stateReads.has(file))return stateReads.get(file);
 const pending=loadCreatorStateWithBackup(file).finally(()=>{if(stateReads.get(file)===pending)stateReads.delete(file);});
 stateReads.set(file,pending);
 // Retain failures to block automatic writes until the renderer successfully reloads.
 const barrier=pending.then(state=>{if(file===dataFile())rememberProviderSettings(file,state);return true;});barrier.catch(()=>{});stateBackupLoads.set(file, barrier);
 return pending;
}
ipcMain.handle('load-state',()=>loadPersistedState());
ipcMain.handle('save-state',async(_,state)=>{
 if(directoryMigration)throw new Error('资料目录正在迁移，请稍后保存');
 ensureDir(getDataDir());const file=dataFile();
 await (stateBackupLoads.get(file)||loadPersistedState());
 await require('./state-writer.cjs').writeStateAsync(file,state);
 rememberProviderSettings(file,state);
 return storageInfo();
});
ipcMain.handle('save-workspace-delta',async(_,delta)=>{
 if(directoryMigration)throw Error('资料目录正在迁移，请稍后保存');
 const file=dataFile();
 await (stateBackupLoads.get(file)||loadPersistedState());
 await require('./state-writer.cjs').writeStateAsync(file,delta,{directorFile:directorProjectsFile(path.dirname(file))});
 if(providerCache?.file===file){
  const merged={...providerCache};
  for(const key of providerKeys){
   if(delta.workspace?.remove?.includes(key))delete merged[key];
   if(Object.hasOwn(delta.workspace?.set||{},key))merged[key]=delta.workspace.set[key];
  }
  rememberProviderSettings(file,merged);
 }
 return true;
});
ipcMain.handle('load-director-projects',async()=>{const file=directorProjectsFile();const data=await readJsonAsync(file,null);if(Array.isArray(data))return data;const backup=await readJsonAsync(file.replace(/\.json$/,'.backup.json'),null);return Array.isArray(backup)?backup:data;});
ipcMain.handle('save-director-projects',async(_,projects)=>{if(directoryMigration)throw new Error('资料目录正在迁移，请稍后保存');const file=directorProjectsFile();await require('./state-writer.cjs').writeStateAsync(file,projects||[],{backup:true});return file});
function assertDirectorQuickSender(event) {
 if(!mainWindow||event.sender!==mainWindow.webContents||event.senderFrame!==mainWindow.webContents.mainFrame)throw new Error('只允许主工作区访问导演生成进度');
 if(!readCloudSession()?.account?.id)throw new Error('请先登录行舟影视');
}
const directorQuickStore=()=>require('./director-quick-checkpoints.cjs').createDirectorQuickCheckpoints(getDataDir(),()=>readCloudSession()?.account?.id);
for(const [channel,method] of Object.entries({'director-quick-list-runs':'list','director-quick-load-run':'load','director-quick-save-run':'saveAsync'})){
 ipcMain.handle(channel,(event,payload)=>{assertDirectorQuickSender(event);return directorQuickStore()[method](payload);});
}
let selectedDataDirectory=null;
async function chooseDataDirectory(){selectedDataDirectory=null;const r=await dialog.showOpenDialog({title:'选择行舟影视资料保存位置',properties:['openDirectory','createDirectory']});if(r.canceled||!r.filePaths[0])return null;selectedDataDirectory=r.filePaths[0];return selectedDataDirectory;}
async function applyDataDirectory(currentState){
 if(directoryMigration)throw new Error('资料目录正在迁移，请等待完成');
 if(ipcMain.hasActiveOnlineWork()||libtvService?.hasRunning()||storyboardBatchHost?.hasActive()||collabService?.hasLocalTransfer())throw new Error('仍有生成任务正在运行，请任务完成后切换资料目录');
 if(!selectedDataDirectory)throw new Error('请先选择资料保存位置');
 const next=ensureDir(selectedDataDirectory);selectedDataDirectory=null;
 directoryMigration=true;
 resetLibTVSession();
 try{
 await projectEditing.revoke(true);
 await require('./state-writer.cjs').flushStateWrites();
 const migration=await require('./data-directory-migration.cjs').prepareDataDirectory(getDataDir(),next,currentState,{deferCommit:true});
 preparedDirectory={id:require('node:crypto').randomUUID(),next,currentState,migration};
 return {migrationId:preparedDirectory.id};
 }catch(e){directoryMigration=false;preparedDirectory=null;throw e;}
}
async function commitDataDirectory({migrationId}={}){
 if(!preparedDirectory||migrationId!==preparedDirectory.id)throw new Error('资料目录迁移已失效，请重新选择');
 const prepared=preparedDirectory;
 const {next,currentState,migration}=prepared;
 if(!prepared.committed){await migration.commit?.();prepared.committed=true;}
 await require('./atomic-json.cjs').writeJsonAtomic(CONFIG_FILE(),{dataDir:next});
 const previousMuse=museProfile(providerCache);
 activeDataDirectory=next;providerCache=undefined;stateBackupLoads.clear();collabService?.clearLocalPresence();
 preparedDirectory=null;directoryMigration=false;
 const [state,directorProjects]=await Promise.all([readJsonAsync(dataFile(next),currentState),readJsonAsync(directorProjectsFile(next),null)]);
 if(previousMuse&&!museProfile(state))syncCanvasMuseRevocation();
 return {info:storageInfo(),state,directorProjects};
}
ipcMain.handle('commit-data-dir',(_,payload)=>commitDataDirectory(payload));
ipcMain.handle('cancel-data-dir',async(_,payload)=>{if(preparedDirectory?.id===payload?.migrationId){await preparedDirectory.migration.cancel?.();preparedDirectory=null;directoryMigration=false;}return true;});
ipcMain.handle('choose-data-dir',()=>chooseDataDirectory());
ipcMain.handle('apply-data-dir',(_,currentState)=>applyDataDirectory(currentState));
ipcMain.handle('select-data-dir',async(_,currentState)=>{if(!await chooseDataDirectory())return null;const pending=await applyDataDirectory(currentState);return commitDataDirectory(pending);});
ipcMain.handle('open-data-dir',()=>shell.openPath(getDataDir()));
function walkImportFiles(rootDir){
 const files=[];const MAX_FILES=200;const MAX_TOTAL_BYTES=8*1024*1024;let total=0;
 const walk=(dir)=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
  if(entry.name.startsWith('.')||entry.name==='node_modules')continue;
  const full=path.join(dir,entry.name);
  if(entry.isDirectory()){walk(full);continue}
  if(!entry.isFile())continue;
  const size=fs.statSync(full).size;total+=size;
  if(files.length>=MAX_FILES||total>MAX_TOTAL_BYTES)throw new Error('Skill 目录过大：最多 200 个文件且总计不超过 8 MB');
  files.push({path:path.relative(rootDir,full).split(path.sep).join('/'),content:fs.readFileSync(full,'utf8').replace(/^\uFEFF/,'')});
 }};walk(rootDir);return files;
}
ipcMain.handle('import-skill-directory',async()=>{const r=await dialog.showOpenDialog({title:'选择完整 Skill 目录',properties:['openDirectory']});if(r.canceled||!r.filePaths[0])return null;const rootDir=r.filePaths[0];return {rootName:path.basename(rootDir),files:walkImportFiles(rootDir)}});
ipcMain.handle('import-skill-document',async()=>{const r=await dialog.showOpenDialog({title:'导入 Skill 文档',properties:['openFile'],filters:[{name:'Skill 文档',extensions:['txt','md','markdown','text']}]});if(r.canceled||!r.filePaths[0])return null;const filePath=r.filePaths[0];return {fileName:path.basename(filePath),content:fs.readFileSync(filePath,'utf8').replace(/^\uFEFF/,'')}});
ipcMain.handle('import-full-script',async()=>{const r=await dialog.showOpenDialog({title:'导入完整剧本',properties:['openFile'],filters:[{name:'剧本文档',extensions:['txt','md','text','docx']}]});if(r.canceled||!r.filePaths[0])return null;const filePath=r.filePaths[0];const ext=path.extname(filePath).toLowerCase();let content,encoding='docx';if(ext==='.docx')content=(await mammoth.extractRawText({path:filePath})).value;else ({content,encoding}=require('./text-import.cjs').decodeImportText(await fs.promises.readFile(filePath)));return {filePath,fileName:path.basename(filePath),content,encoding}});
const activeAiRequests=new Map();
const aiTaskProgress=new Map();
const safeProviderDiagnostic=value=>{
 if(!value||typeof value!=='object')return undefined;
 const result={};
 for(const key of ['frameCount','receivedBytes','outputCharacters'])if(Number.isSafeInteger(value[key])&&value[key]>=0)result[key]=value[key];
 for(const key of ['hasDoneMarker','streamEOF'])if(typeof value[key]==='boolean')result[key]=value[key];
 if(value.completionMarker===null||['','[DONE]','response.completed','message_stop','finish_reason'].includes(value.completionMarker))result.completionMarker=value.completionMarker;
 if(value.finishReason===null||['','stop','length','max_tokens','content_filter','tool_calls','end_turn','stop_sequence','aborted','insufficient_system_resource','other'].includes(value.finishReason))result.finishReason=value.finishReason;
 return Object.keys(result).length?result:undefined;
};
ipcMain.handle('ai-task-status',(_,p)=>aiTaskProgress.get(String(p?.taskId||''))||null);
ipcMain.handle('ai-chat',async(event,payload)=>{
 const taskId=String(payload?.taskId||'');const controller=new AbortController();
 let backgroundTimedOut=false;
 const analysisTimeout=payload.artBackground===true?180000:payload.artAnalysis===true?240000:0;
 const deadline=analysisTimeout?setTimeout(()=>{backgroundTimedOut=true;controller.abort();},analysisTimeout):undefined;
 const revoke=()=>controller.abort();event?.securitySignal?.addEventListener('abort',revoke,{once:true});
 if(event?.securitySignal?.aborted)controller.abort();
 if(taskId){activeAiRequests.get(taskId)?.abort();activeAiRequests.set(taskId,controller)}
 try{assertTextProviderAvailable(payload);const onProgress=status=>{if(taskId)aiTaskProgress.set(taskId,status);};const output=await (payload.builtinSkillId?require('./protected-skill-client.cjs').requestProtectedSkill(payload,{token:()=>readCloudSession()?.token||'',gateway:require('./cloud-access-service.cjs').gateway,signal:controller.signal,onProgress}):requestText({...payload,signal:controller.signal},{geminiRun,chatgptRun,onProgress}));return payload.resultEnvelope?{ok:true,output}:output}
 catch(error){if(payload.resultEnvelope){
  const diagnostic=safeProviderDiagnostic(error.providerDiagnostic),{httpStatus}=error;
  const validStatus=Number.isInteger(httpStatus)&&httpStatus>=400&&httpStatus<=599;
  const transportCode=error.cause?.code, {retryAfterMs,artAdmissionRetries}=error;
  const artRetry=payload.artAnalysis===true?{
   ...(typeof transportCode==='string'&&/^[A-Z_0-9]{1,48}$/.test(transportCode)?{transportCode}:{}),
   ...(Number.isFinite(retryAfterMs)&&retryAfterMs>=0?{retryAfterMs}:{}),
   ...(Number.isInteger(artAdmissionRetries)&&artAdmissionRetries>0&&artAdmissionRetries<=2?{artAdmissionRetries}:{})
  }:{};
  return {ok:false,code:backgroundTimedOut?(payload.artBackground===true?'ART_BACKGROUND_TIMEOUT':'ART_ANALYSIS_TIMEOUT'):error?.name==='AbortError'?'STOPPED':String(error?.code||'FAILED'),error:backgroundTimedOut?`等待${payload.artBackground===true?'全剧背景':'分集分析'}模型响应超时（${analysisTimeout/1000} 秒）`:error?.name==='AbortError'?'任务已停止':error.message,
   partialText:error.partialText||'',...artRetry,...(validStatus?{httpStatus}:{}),...(diagnostic?{providerDiagnostic:diagnostic}:{})};
 }if(error?.name==='AbortError')throw new Error('任务已停止');throw error}
 finally{if(deadline!==undefined)clearTimeout(deadline);event?.securitySignal?.removeEventListener('abort',revoke);if(taskId&&activeAiRequests.get(taskId)===controller){activeAiRequests.delete(taskId);aiTaskProgress.delete(taskId);}}
});
const analysisStore=()=>require('./analysis-checkpoints.cjs').createAnalysisCheckpoints(getDataDir(),()=>readCloudSession()?.account?.id||'local');
ipcMain.handle('analysis-load',(_,p)=>analysisStore().load(p));
const artReviewStore=()=>require('./analysis-checkpoints.cjs').createAnalysisCheckpoints(getDataDir(),()=>readCloudSession()?.account?.id||'local','art-review-checkpoints');
const artReviewDataScope=()=>require('./voice-target.cjs').voiceDataScope(getDataDir());
ipcMain.handle('art-review-load-local',async(_,p)=>{
 const dataScope=artReviewDataScope(),accountId=readCloudSession()?.account?.id;
 const result=ledger=>{
  if(dataScope!==artReviewDataScope()||accountId!==readCloudSession()?.account?.id)throw Error('账号或资料目录已变化，请重新读取核实清单');
  return p.includeStorageScope?{ledger,dataScope}:ledger;
 };
 let local=artReviewStore().load(p);
 if(!collabService)return result(local);
 try {
  const project=await collabService.getProject({projectId:p.projectId});
  local=(await import('../core/sharedReviewLedger.js')).mergeSharedReviewLedger(local,project);
  if(project.storageMode==='cloud'&&!p.includeStorageScope){
    const {applyCloudVoiceProfiles}=await import('../core/cloudVoiceProfiles.js');
    return result(applyCloudVoiceProfiles(local,await collabService.listVoiceSlots({projectId:p.projectId}),p.projectId));
  }
  if(project.storageMode==='cloud'&&p.includeStorageScope)return result(local);
  const shared=project.analysis_progress?._sharedVoiceProfiles;
  if(!shared||typeof shared!=='object')return result(local);
  const media=await collabService.listMedia({projectId:p.projectId});
  const profiles=Object.fromEntries(Object.entries(shared).map(([key,row])=>{
   const ref=row.confirmed,source=media.find(item=>item.id===ref?.mediaId||item.id===ref?.id||item.objectKey&&item.objectKey===ref?.objectKey);
   return [key,{...row,...(source?{confirmed:{...ref,url:source.url,filePath:source.filePath}}:{})}];
  }));
  return result({...local,voiceProfiles:{...profiles,...local?.voiceProfiles}});
 }catch{return result(local);}
});
ipcMain.handle('art-review-save-local',(_,p)=>{
 if(directoryMigration||p.dataScope&&p.dataScope!==artReviewDataScope())throw Error('资料目录已变化，请重新读取核实清单');
 return artReviewStore().save(p);
});
let videoMonitor,videoMonitorTimer;
async function authorizePromptBindingAdmin(projectId){
 const token=accessService?.token();const account=await projectAccount(projectId);
 if(!token||token!==accessService.token()||!account?.id||account.isAdmin!==true||account.banned)throw Error('仅当前有效管理员可使用工作流与 AI 关联');
 if(directoryMigration)throw Error('资料目录正在迁移，请完成后再运行');
 return account;
}
const promptArtEnabled=()=>readCloudSession()?.account?.isAdmin===true;
const promptArtStore=()=>require('./prompt-art-store.cjs').createPromptArtStore(getDataDir(),()=>readCloudSession()?.account?.id);
const projectPromptBinding=()=>require('./project-prompt-binding.cjs').createProjectPromptBinding({authorize:projectAccount,getProject:p=>collabService.getProject(p),saveShared:p=>collabService.savePromptBinding(p),localStore:promptArtStore,getLedger:p=>artReviewStore().load(p),scope:()=>JSON.stringify([readCloudSession()?.account?.id,readCloudSession()?.token,getDataDir(),directoryMigration])});
const loadPromptBinding=p=>projectPromptBinding().isProject(p)?projectPromptBinding().load(p):promptArtStore().load(p);
ipcMain.handle('prompt-art-status',async(_,payload)=>{try{if(projectPromptBinding().isProject(payload))return await projectPromptBinding().status({...payload,accountId:String(readCloudSession()?.account?.id||'')});await authorizePromptBindingAdmin(payload?.projectId);return {enabled:true};}catch{return {enabled:false};}});
ipcMain.handle('prompt-art-image-inputs',async(_,payload)=>{
 await authorizePromptBindingAdmin(payload?.projectId);
 if(!promptArtEnabled()||String(readCloudSession()?.account?.id||'')!==payload.accountId)throw Error('账号已变化或未启用本机试用');
 return require('./imported-binding-media.cjs').bindingImageInputs(payload.references,mediaDir(),require('electron').nativeImage);
});
for(const method of ['load','save','list'])ipcMain.handle(`prompt-art-${method}`,async(_,payload)=>{
 if(directoryMigration)throw Error('资料目录正在迁移，请完成后再操作');
 if(method!=='list'&&projectPromptBinding().isProject(payload))return projectPromptBinding()[method](payload);
 await authorizePromptBindingAdmin(payload?.projectId);
 if(!promptArtEnabled())throw Error('提示词联动美术仅管理员可用');
 if(directoryMigration)throw Error('资料目录正在迁移，请完成后再操作');
 return promptArtStore()[method](payload);
});
ipcMain.handle('collab-art-review-save',(_,p)=>collabService.saveArtReview(p));
ipcMain.handle('collab-art-review-publish',(_,p)=>collabService.publishArtReview(p));
ipcMain.handle('collab-publish-analysis',(_,p)=>collabService.publishAnalysis(p));
ipcMain.handle('cancel-ai-task',(_,payload)=>{const controller=activeAiRequests.get(String(payload?.taskId||''));if(!controller)return false;controller.abort();return true});
ipcMain.handle('test-ai-connection',async(_,_config)=>testTextConnection(_config,{geminiRun,chatgptRun}));
const ensureAudioReady=require('./audio-service-ready.cjs').createAudioServiceReady({fetchFn:(url,options)=>net.fetch(url,options)});
const voiceTargetContext=()=>({accountId:String(readCloudSession()?.account?.id||''),dataScope:require('./voice-target.cjs').voiceDataScope(getDataDir())});
ipcMain.handle('audio-generation-context',()=>{if(directoryMigration)throw Error('资料目录正在迁移，请稍后生成');return voiceTargetContext();});
ipcMain.handle('audio-generate',async(event,payload)=>{await require('./voice-target.cjs').assertVoiceTarget(payload.voiceTarget,{context:voiceTargetContext,getProject:projectId=>collabService.getProject({projectId})});await ensureAudioReady({...payload,signal:event.securitySignal});await require('./voice-target.cjs').assertVoiceTarget(payload.voiceTarget,{context:voiceTargetContext,getProject:projectId=>collabService.getProject({projectId})});const result=await require('./audio-provider.cjs').generateSpeech({...payload,destDir:path.join(mediaDir(),'语音生成'),signal:event.securitySignal},{fetchFn:(url,options)=>net.fetch(url,options)});return audioResults().record({...result,text:payload.input,instructions:payload.instructions,language:payload.language,model:payload.model,profileId:payload.id||payload.profileId,voiceTarget:payload.voiceTarget&&Object.fromEntries(['projectId','accountId','characterKey','requestId','dataScope'].map(k=>[k,String(payload.voiceTarget[k]||'').slice(0,200)])),saved:false});});
ipcMain.handle('audio-results-list',()=>audioResults().list());
ipcMain.handle('audio-result-save',(_,payload)=>audioResults().save(String(payload?.id||'')));
ipcMain.handle('audio-result-retain',(_,payload)=>audioResults().retain(String(payload?.id||'')));
ipcMain.handle('audio-result-delete',(_,payload)=>audioResults().remove(String(payload?.id||'')));
ipcMain.handle('audio-results-clear',()=>audioResults().clear());
ipcMain.handle('app-version',()=>app.getVersion());
registerUpdateHandlers({ipcMain,getVersion:()=>app.getVersion(),checkManifest:()=>fetchUpdateManifest(TRUSTED_MANIFEST_URL,updateOptions),
 download:async(manifest,onProgress)=>{
  const dir=ensureDir(path.join(app.getPath('userData'),'updates'));
  const filePath=await downloadInstaller({url:manifest.installerUrl,...manifest,destinationDir:dir,fetchImpl:updateFetch,mirrors:UPDATE_MIRRORS.map(base=>base+'/Xingzhou-Film-Tencent-Setup-'+manifest.version+'.exe'),onProgress});
  await pruneUpdateCache(dir,{protectedFiles:[filePath]}).catch(()=>{});
  return filePath;
 },
 install:async(filePath,manifest)=>{
  await verifyInstaller(filePath,manifest);
  const child=spawn(filePath,['/S'],{detached:true,stdio:'ignore',windowsHide:true});
  await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
  child.unref();setTimeout(()=>app.quit(),350);return true;
 }});
ipcMain.handle('open-external',(_,url)=>shell.openExternal(safeExternalUrl(url)));
ipcMain.handle('auth-update-profile',(_,p)=>accessService.updateProfile(p));
ipcMain.handle('select-profile-avatar',async()=>{
 const result=await dialog.showOpenDialog({title:'选择个人头像',properties:['openFile'],filters:[{name:'头像图片',extensions:['png','jpg','jpeg','webp']}]});
 if(result.canceled||!result.filePaths[0])return null;
 const image=await require('electron').nativeImage.createThumbnailFromPath(result.filePaths[0],{width:256,height:256});
 if(image.isEmpty())throw new Error('无法读取该图片');
 const data='data:image/jpeg;base64,'+image.toJPEG(85).toString('base64');if(data.length>240000)throw new Error('头像文件过大，请选择较小图片');return data;
});
ipcMain.handle('auth-session',()=>accessService.session({allowCached:()=>collabService.hasLocalProjects(),allowForbiddenCached:true}));
ipcMain.handle('license-check',()=>licenseClient.check());
ipcMain.handle('license-prepare',(_,p)=>licenseClient.prepare(p?.code));
ipcMain.handle('license-remembered-card',()=>licenseClient.rememberedCard());
ipcMain.handle('license-forget-card',()=>licenseClient.forgetCard());
ipcMain.handle('license-redeem',()=>licenseClient.redeem());
ipcMain.handle('license-admin',(_,p)=>{const {operation,...payload}=p||{};if(!['overview','issue','order','change'].includes(operation))throw Error('授权管理操作无效');return cloudGateway('admin-license-'+operation,payload,accessService.token());});
ipcMain.handle('auth-register',async(_,payload)=>{const account=await accessService.register(payload);licenseClient.authenticated();await licenseClient.check();return account;});
ipcMain.handle('auth-login',async(_,payload)=>{await workBuddyPanel?.revoke();const account=await accessService.login(payload);licenseClient.authenticated();await licenseClient.check();return account;});
ipcMain.handle('auth-logout',async()=>{const closing=Promise.allSettled([workBuddyPanel?.revoke(),winAiPanel?.revoke()]);const logout=accessService.logout();licenseClient?.reset({forgetRoute:true});await Promise.all([closing,identityCleanup]);return logout});
ipcMain.handle('auth-unlock-role',(_,payload)=>accessService.unlock(payload));
ipcMain.handle('auth-send-email-code',(_,payload)=>accessService.sendEmailCode(payload));
ipcMain.handle('auth-recover',(_,payload)=>accessService.recover(payload));
ipcMain.handle('admin-list-users',()=>accessService.adminListUsers());
ipcMain.handle('admin-runtime-incidents',(_,filters)=>{
 if(readCloudSession()?.account?.isAdmin!==true)throw Error('需要管理员权限');
 return cloudGateway('admin-runtime-incidents',filters,accessService.token());
});
ipcMain.handle('admin-delete-user',(_,payload)=>accessService.adminDeleteUser(payload));
ipcMain.handle('admin-set-banned',(_,payload)=>accessService.adminSetBanned(payload));
ipcMain.handle('admin-create-invite',(_,payload)=>accessService.adminCreateInvite(payload));
ipcMain.handle('admin-list-invites',()=>accessService.adminListInvites());
ipcMain.handle('admin-disable-invite',(_,payload)=>accessService.adminDisableInvite(payload));
let collabService;
function readCloudSession(){ return accessService?.readSession() || null; }
const localProviderMetadata = new Set(['libtv-status','libtv-pin','libtv-models','libtv-model-schema','libtv-projects','libtv-use-project','ai-chat','test-ai-connection']);
const localProjectChannels = new Set(['media-generate-image','media-generate-video','media-retry-image-download','generation-submit','collab-generate-asset-image','collab-generate-video','audio-generate','project-video-export','project-video-download-status','project-video-download-clear','project-jianying-draft','project-video-delete','project-video-import','collab-delete-media','storyboard-batch-start','storyboard-batch-list','storyboard-batch-stop','storyboard-batch-resume']);
async function localIpcAccount(channel, payload = {}) {
  const cached = readCloudSession()?.account;
  if (!cached?.id || cached.banned || !collabService) return null;
  if(channel==='libtv-test-connection')return cached;
  if (localProviderMetadata.has(channel)) return await collabService.hasLocalProjects() ? cached : null;
  if (channel === 'generation-refresh') {
    const job = jobs().list({includeArchived:true}).find(row => row.id === payload.id);
    const ownJob=job?.referenceAccountId===String(cached.id);
    const legacyLocalReceipt=job?.provider==='libtv' && !job.referenceAccountId && job.projectId && job.assetId;
    return (ownJob || legacyLocalReceipt) && await collabService.isLocal(job.projectId) ? cached : null;
  }
  if (!localProjectChannels.has(channel) || (channel === 'generation-submit' && payload.storyboardEdit !== true)) return null;
  const projectId = payload.projectId || payload.voiceTarget?.projectId;
  return projectId && await collabService.isLocal(projectId) ? cached : null;
}
async function projectAccount(projectId, {providerMetadata = false} = {}) {
  const cached = readCloudSession()?.account;
  if (cached?.id && !cached.banned && (projectId ? await collabService?.isLocal(projectId) : providerMetadata && await collabService?.hasLocalProjects())) return cached;
  return accessService.session();
}
function adoptedLocalVoices(account, projectId) {
  const ledger = artReviewStore().load({projectId,accountId:account.id}) || {};
  return Object.fromEntries(Object.entries(ledger.voiceProfiles || {}).filter(([,row]) => row.confirmed).map(([id,row]) => [id,{manual:row.manual,association:row.association,confirmed:{...row.confirmed,kind:'audio',projectId}}]));
}
function createProjectCollab() {
  require('./collab-service.cjs').configureCosUploadSafety({
    directory:app.getPath('userData'),
    accountForToken:token=>{
      const current=readCloudSession();
      return token&&token===current?.token?current.account?.id:undefined;
    },
  });
  const cloud = createCollabService(readCloudSession,{
    upload(projectId,filePath,kind,token,onUploaded,options) {
      const account = imageCacheAccount(), cache = currentMediaCache();
      return require('./collab-service.cjs').uploadToBucket(projectId,filePath,kind,token,(url,result)=>{
        if (account && account===imageCacheAccount() && cache===currentMediaCache()) return cache.seed(url,account,result);
      },options);
    },
    async validateVoiceAudio(file,{signal}) {
      const filePath=await verifiedDataFile(file,mediaDir());
      const {validateProjectVoiceAudio}=require('./project-voice-audio.cjs');
      return {...await validateProjectVoiceAudio(filePath,{resources:app.isPackaged?process.resourcesPath:undefined,signal}),filePath};
    },
    async verifyStoryboardAudio(file,{projectId,reference}) {
      if (!/\.(?:wav|mp3|m4a|aac|ogg|flac|mp4)$/i.test(file)) return null;
      const account = readCloudSession()?.account;
      if(!account?.id)return null;
      try {
        const voices = adoptedLocalVoices(account,projectId);
        // A shared storyboard can contain paths from another device. Only this
        // account's locally adopted audio can be uploaded by a save.
        const adopted = Object.entries(voices).find(([key,{confirmed}])=>
          confirmed.filePath===file && `voice:${key}:${confirmed.id}`===reference.id);
        if(!adopted)return null;
        const source = await verifiedDataFile(file,mediaDir());
        const stat = await fs.promises.stat(source);
        const {characterVoiceName}=await import('../core/storyboardAudioReferences.js');
        const [key,profile]=adopted;
        return stat.isFile() && stat.size > 0 ? {filePath:source,name:characterVoiceName(key,profile),filename:profile.confirmed.filename} : null;
      } catch { return null; }
    },
  });
  const {createLocalCollabService} = require('./local-collab-service.cjs');
  const {createLocalProjectMedia} = require('./local-project-media.cjs');
  return createLocalCollabService({
    cloud, getSession:readCloudSession, getDirectory:getDataDir, isStorageLocked:()=>directoryMigration,
    projectBusy:id=>storyboardBatchHost?.hasActive() || jobs().list({includeArchived:true}).some(row=>row.projectId===id&&['preparing','submitting','submitted','downloading','running'].includes(row.status)),
    adoptedVoices:(scope,id)=>adoptedLocalVoices(scope.account,id),
    voiceProfilesForShare(scope,id){
      const profiles=artReviewStore().load({projectId:id,accountId:scope.account.id})?.voiceProfiles||{};
      const media=sample=>sample&&{id:sample.id,filePath:sample.filePath,mediaId:sample.mediaId,kind:'audio',projectId:id,filename:sample.filename,sourceResultId:sample.sourceResultId};
      return Object.fromEntries(Object.entries(profiles).map(([key,row])=>[key,{
        manual:row.manual,association:row.association,confirmed:media(row.confirmed),candidates:(row.candidates||[]).map(media),
        deletedCandidates:row.deletedVoiceSources,
      }]));
    },
    activeMediaReference(projectId,row){
      if(currentStoryboardBatch().usesMedia(row,projectId))return true;
      const {matchesMediaReference}=require('./reference-upload-guard.cjs');
      return jobs().list({includeArchived:true,includePreparing:true}).some(job=>job.projectId===projectId&&['preparing','submitting','submitted','downloading','running','uncertain'].includes(job.status)&&job.references?.some(ref=>matchesMediaReference(row,ref,{assetSlot:row.wasAdopted===true})));
    },
    retainedMedia:async(scope,id)=>[jobs().list({includeArchived:true}),artReviewStore().load({projectId:id,accountId:scope.account.id}),await fs.promises.readFile(dataFile(scope.directory),'utf8').then(text=>JSON.parse(text.replace(/^\uFEFF/,''))).catch(error=>{if(error.code!=='ENOENT')throw error;return {};} )],
    onMediaCleanupError:()=>appendStartupLog('项目素材记录已删除，本机字节暂未清理'),
    mediaFor:scope=>createLocalProjectMedia({
      root:scope.root,
      async download(row) {
        if (readCloudSession()?.token !== scope.token) throw Error('账号已切换');
        const target = new URL(row.url);
        if (target.protocol!=='https:' || target.username || target.password || !/\.cos\.[a-z0-9-]+\.(?:myqcloud\.com|tencentcos\.cn)$/i.test(target.hostname)) throw Object.assign(Error('该历史素材没有可用的项目存储地址'),{status:404});
        const response = await net.fetch(target.href,{method:'GET',redirect:'error',signal:AbortSignal.timeout(180000)});
        if (!response.ok) { await response.body?.cancel?.(); throw Object.assign(Error('本机副本素材下载失败'),{status:response.status}); }
        return {body:response.body,mime:response.headers.get('content-type'),...(response.headers.get('content-length')?{size:Number(response.headers.get('content-length'))}:{})};
      },
      async upload(id,file,kind,uploadContext) {
        if (readCloudSession()?.token !== scope.token) throw Error('账号已切换');
        const source = await verifiedDataFile(file,scope.root);
        let context=uploadContext;
        if(uploadContext?.validateProjectVoice){
          const validatedAudio=await require('./project-voice-audio.cjs').validateProjectVoiceAudio(source,{resources:app.isPackaged?process.resourcesPath:undefined});
          context={...uploadContext,validatedAudio,filename:path.basename(uploadContext.filename,path.extname(uploadContext.filename))+validatedAudio.extension};
        }
        if(readCloudSession()?.token!==scope.token)throw Error('账号已切换');
        return require('./collab-service.cjs').uploadToBucket(id,source,kind,scope.token,null,context);
      },
      async resolveLocalReference(row,id) {
        if (readCloudSession()?.token !== scope.token || !row.filePath) return null;
        const sourceProfiles=artReviewStore().load({projectId:id,accountId:scope.account.id})?.voiceProfiles||{};
        const known = Object.values(sourceProfiles).some(value=>value.confirmed?.filePath===row.filePath||value.candidates?.some(sample=>sample.filePath===row.filePath))
          || jobs().list({includeArchived:true}).some(job=>job.projectId===id&&job.filePath===row.filePath&&(!job.referenceAccountId||job.referenceAccountId===scope.account.id));
        if (!known) return null;
        try { return await verifiedDataFile(row.filePath,scope.directory); } catch { return null; }
      },
    }),
  });
}

ipcMain.handle('collab-is-producer',()=>collabService.isProducer());
ipcMain.handle('collab-admin-set-producer',(_,payload)=>collabService.adminSetProducer(payload));
ipcMain.handle('collab-create-project',(_,payload)=>collabService.createProject(payload));
ipcMain.handle('collab-list-projects',(_,payload)=>collabService.listProjects(payload));
ipcMain.handle('collab-get-project',(_,payload)=>collabService.getProject(payload));
ipcMain.handle('collab-patch-storyboard',(_,p)=>collabService.patchStoryboard(p));
ipcMain.handle('collab-update-project',(_,payload)=>collabService.updateProject(payload));
ipcMain.handle('collab-append-episode',(_,payload)=>collabService.appendEpisode(payload));
ipcMain.handle('collab-resolve-episode-identity',(_,p)=>collabService.resolveEpisodeIdentity(p));
ipcMain.handle('collab-link-director',(_,payload)=>collabService.linkDirector(payload));
ipcMain.handle('collab-set-project-locked',(_,payload)=>collabService.setProjectLocked(payload));
const directorLiveStore=()=>require('./analysis-checkpoints.cjs').createAnalysisCheckpoints(getDataDir(),()=>readCloudSession()?.account?.id||'local','director-live-local');
function assertDirectorLiveScope(event,p){assertDirectorQuickSender(event);if(String(p?.accountId)!==String(readCloudSession()?.account?.id||'local')||path.resolve(String(p?.dataDir||''))!==path.resolve(getDataDir()))throw new Error('账号或资料目录已变化，旧协作缓存不会写入新位置');}
ipcMain.handle('director-live-load-local',(event,p)=>{assertDirectorLiveScope(event,p);return directorLiveStore().load(p);});
ipcMain.handle('director-live-save-local',(event,p)=>{assertDirectorLiveScope(event,p);return directorLiveStore().saveAsync(p);});
ipcMain.handle('director-collab-sync-live',(_,p)=>collabService.directorSyncLive(p));
ipcMain.handle('director-collab-create-project',(_,payload)=>collabService.createDirectorProject(payload));
ipcMain.handle('director-collab-list-projects',(_,payload)=>collabService.listDirectorProjects(payload));
ipcMain.handle('director-collab-get-project',(_,payload)=>collabService.getDirectorProject(payload));
ipcMain.handle('director-collab-update-project',(_,payload)=>collabService.updateDirectorProject(payload));
ipcMain.handle('director-collab-list-versions',(_,payload)=>collabService.directorListVersions(payload));
ipcMain.handle('director-collab-get-version',(_,payload)=>collabService.directorGetVersion(payload));
ipcMain.handle('director-collab-publish-version',(_,payload)=>collabService.directorPublishVersion(payload));
ipcMain.handle('director-collab-restore-version',(_,payload)=>collabService.directorRestoreVersion(payload));
ipcMain.handle('director-collab-delete-project',(_,payload)=>collabService.deleteDirectorProject(payload));
ipcMain.handle('director-collab-set-locked',(_,payload)=>collabService.setDirectorProjectLocked(payload));
ipcMain.handle('director-collab-list-members',(_,payload)=>collabService.directorListMembers(payload));
ipcMain.handle('director-collab-add-member',(_,payload)=>collabService.directorAddMember(payload));
ipcMain.handle('director-collab-remove-member',(_,payload)=>collabService.directorRemoveMember(payload));
ipcMain.handle('collab-delete-project',(_,payload)=>collabService.deleteProject(payload));
ipcMain.handle('collab-restore-project',(_,payload)=>collabService.restoreProject(payload));
ipcMain.handle('collab-list-recycle',(_,payload)=>collabService.listRecycle(payload));
ipcMain.handle('collab-cleanup-recycle',(_,payload)=>collabService.cleanupRecycle(payload));
ipcMain.handle('collab-purge-project',(_,payload)=>collabService.purgeProject(payload));
ipcMain.handle('collab-create-asset',(_,payload)=>collabService.createAsset(payload));
ipcMain.handle('collab-list-assets',(_,payload)=>collabService.listAssets(payload));
ipcMain.handle('collab-update-asset',(_,payload)=>collabService.updateAsset(payload));
ipcMain.handle('collab-set-asset-reference-image-preference',(_,payload)=>collabService.setAssetReferenceImagePreference(payload));

ipcMain.handle('collab-generate-asset-image',async(event,payload)=>{
 if(payload.provider==='libtv'){
  const result=await libtvDirect({...payload,kind:'image'},event.securitySignal,event.libtvAlwaysOriginal);
  event.securitySignal?.throwIfAborted();
  if(!result.filePath)return result;
  return collabService.attachAssetImage({projectId:payload.projectId,assetId:payload.assetId,filePath:result.filePath});
 }
 const filePath=require('./fnko-client.cjs').isFnkoEndpoint(payload.endpoint)?await completedFnkoFile({...payload,kind:'image'},event.securitySignal):await generateImage({...await renewImageReferences(payload),destDir:mediaDir(),signal:event.securitySignal});event.securitySignal?.throwIfAborted();return collabService.attachAssetImage({projectId:payload.projectId,assetId:payload.assetId,filePath})},captureLibTVUploadPreferences);
ipcMain.handle('collab-upload-asset-image',async(_,payload)=>{const r=await dialog.showOpenDialog({title:'选择资产图片',properties:['openFile'],filters:[{name:'图片文件',extensions:['png','jpg','jpeg','webp']}]});if(r.canceled||!r.filePaths[0])return null;return collabService.attachAssetImage({...payload,filePath:r.filePaths[0]})});
ipcMain.handle('collab-attach-generated-asset-image',async(event,payload)=>{
 const owner=String(readCloudSession()?.account?.id||'');
 const directory=getDataDir();
 if(payload.accountId!==undefined&&String(payload.accountId)!==owner)throw Error('账号已变化，已停止保存图片');
 await verifiedDataFile(payload.filePath,mediaDir());
 event.securitySignal?.throwIfAborted();
 if(owner!==String(readCloudSession()?.account?.id||'')||directory!==getDataDir()||directoryMigration)throw Error('账号或资料目录已变化，已停止保存图片');
 return collabService.attachGeneratedAssetImage(payload);
});
ipcMain.handle('collab-delete-asset-image',(_,payload)=>collabService.deleteAssetImage(payload));
ipcMain.handle('collab-clear-asset-images',(_,payload)=>collabService.clearAssetImages(payload));
ipcMain.handle('codex-local-catalog', event => require('./codex-catalog.cjs').readLocalCodexCatalog({signal:event?.securitySignal}));
ipcMain.handle('muse-local-connect',async()=>require('./muse-local.cjs').connection());
ipcMain.handle('discover-models', (_, config) => {assertTextProviderAvailable(config);return config?.provider==='codexLocal'?require('./codex-catalog.cjs').readLocalCodexCatalog({signal:_?.securitySignal}).then(r=>r.models):config?.provider==='chatgptWeb'?getChatGPTWeb().listModels():config?.provider==='geminiWeb'?getGeminiWeb().listModels():discoverModels(config);});
ipcMain.handle('collab-resolve-asset-image', (_, payload) => collabService.resolveAssetImage(payload));
const imageCacheAccount = () => readCloudSession()?.account?.id || '';
let activeImageCache, activeImageCacheDir;
function currentMediaCache() {
 const directory=path.join(getDataDir(),'.cloud-image-cache');
 if(directory!==activeImageCacheDir){activeImageCache=createCosImageCache({directory,onRead:recordMediaTraffic});activeImageCacheDir=directory;}
 return activeImageCache;
}
const mediaTraffic = new Map();
let lastMediaTraffic = Date.now();
function recordMediaTraffic(route,bytes) {
  const count=mediaTraffic.get(route)||{requests:0,bytes:0};
  count.requests++;count.bytes+=bytes;mediaTraffic.set(route,count);
  if(Date.now()-lastMediaTraffic >= 300000) {
    appendStartupLog('cos_media_traffic '+JSON.stringify(Object.fromEntries(mediaTraffic)));
    lastMediaTraffic=Date.now();mediaTraffic.clear();
  }
}
const smallMediaRead=require('./small-media-reader.cjs').createSmallMediaReader({
  call:cloudGateway,getToken:()=>readCloudSession()?.token,onRead:recordMediaTraffic,
});
configureMediaCache({read:(...args)=>currentMediaCache().read(...args)},imageCacheAccount,smallMediaRead,recordMediaTraffic);
const localPreviewCache = require('./local-preview-cache.cjs').createLocalPreviewCache({directory:()=>path.join(getDataDir(),'.cloud-preview-cache')});
const loadAssetImage = createAssetImagePreview({resolveImage:p=>collabService.resolveAssetImage(p),readBytes:readMediaBytes,readAccount:imageCacheAccount,previewCache:localPreviewCache,peekOriginal:(url,account)=>currentMediaCache().peek(url,account)});
ipcMain.handle('collab-load-asset-image', (_, payload) => loadAssetImage(payload));

function registerLocalMediaProtocol() {
  const local = createLocalMediaHandler(getDataDir,(file,root)=>{
    if(isManagedStoryboardVideo(root,file))return ownsManagedStoryboardVideo(root,file,imageCacheAccount());
    if(path.relative(root,file).split(path.sep)[0].toLowerCase()!=='.cloud-image-cache') return true;
    const account=imageCacheAccount();
    try {
      if(!account || fs.statSync(file+'.json').size>1024) return false;
      const {scope}=JSON.parse(fs.readFileSync(file+'.json','utf8'));
      return scope===require('node:crypto').createHash('sha256').update(account).digest('hex');
    } catch { return false; }
  });
  protocol.handle('xzmedia',async request=>{
    const url=new URL(request.url);
    if(url.hostname==='project-voice'){
      const [projectId,mediaId,...overflow]=url.pathname.slice(1).split('/');
      const token=readCloudSession()?.token;
      const account=imageCacheAccount();
      if(!account||!token||overflow.length||![projectId,mediaId].every(value=>/^[\da-f-]{36}$/i.test(value||''))||!['GET','HEAD'].includes(request.method))return new Response(null,{status:404});
      try{
        const signed=await collabService.resolveVoiceAudio({projectId,mediaId});
        const current=()=>account===imageCacheAccount()&&token===readCloudSession()?.token?account:null;
        if(!current()||!/^audio\//.test(signed.mime))return new Response(null,{status:403});
        const supported=cacheIdentity(signed.url,account);
        if(!supported){
          const mediaUrl=new URL(signed.url);
          if(signed.mime!=='audio/mp4'||mediaUrl.origin!=='https://xingzhou-media-test-1469762028.cos.ap-guangzhou.myqcloud.com'||
           !mediaUrl.pathname.startsWith('/projects/'+projectId+'/audio/')||!mediaUrl.pathname.endsWith('.mp4')||!mediaUrl.searchParams.has('q-signature'))return new Response(null,{status:403});
          return require('./project-audio-read.cjs').readProjectAudio(request,signed.url,account,{
            readScope:current,cache:{peek:async()=>null,read:async()=>null},local,fetchFn:(address,options)=>net.fetch(address,options),
            onDirect:bytes=>recordMediaTraffic('direct',bytes),
          });
        }
        return require('./project-audio-read.cjs').readProjectAudio(request,signed.url,account,{
          readScope:current,cache:currentMediaCache(),relay:smallMediaRead,local,fetchFn:(address,options)=>net.fetch(address,options),
          onDirect:bytes=>recordMediaTraffic('direct',bytes),
        });
      }catch(error){return new Response(null,{status:[401,403,404].includes(error.status)?error.status:503});}
    }
    if(url.hostname!=='project-audio') return local(request);
    const id=url.pathname.slice(1), account=imageCacheAccount();
    if(!account || !/^[\w-]{1,100}$/.test(id) || !['GET','HEAD'].includes(request.method)) return new Response(null,{status:404});
    try {
      const signed=await cloudGateway('media-download-url',{mediaId:id},readCloudSession()?.token||'');
      if(account!==imageCacheAccount() || !cacheIdentity(signed.url,account) || !/^audio\//.test(signed.mime)) return new Response(null,{status:404});
      return require('./project-audio-read.cjs').readProjectAudio(request,signed.url,account,{
        readScope:imageCacheAccount,cache:currentMediaCache(),relay:smallMediaRead,local,fetchFn:(url,options)=>net.fetch(url,options),
        onDirect:bytes=>recordMediaTraffic('direct',bytes),
      });
    } catch { return new Response(null,{status:503}); }
  });
}
const renewImageReferences = async payload => verifiedGenerationFiles(await require('./generation-reference-recovery.cjs').renewImageReferences(payload,collabService),getDataDir());
ipcMain.handle('collab-export-images',async(_,{folderName='美术图片',images=[],archive=true,filename='图片',layout='flat'})=>{
 const privateVoices=images.filter(row=>row.kind==='audio'&&row.projectVoiceMedia);
 const signedVoices=new Map();
 let guardVoice=async()=>{};
 const voiceId=row=>JSON.stringify([row.projectId,row.mediaId||row.id]);
 if(privateVoices.length){
   const stableAccount=imageCacheAccount(),stableToken=readCloudSession()?.token;
   guardVoice=async projectId=>{
     if(!stableAccount||!stableToken||stableAccount!==imageCacheAccount()||stableToken!==readCloudSession()?.token)throw Error('账号已切换，导出已停止');
     await collabService.getProject({projectId,accessOnly:true});
     if(stableAccount!==imageCacheAccount()||stableToken!==readCloudSession()?.token)throw Error('账号已切换，导出已停止');
   };
   for(const row of privateVoices){
     const key=voiceId(row);
     if(signedVoices.has(key))continue;
     await guardVoice(row.projectId);
     signedVoices.set(key,await collabService.resolveVoiceAudio({projectId:row.projectId,mediaId:row.mediaId||row.id}));
   }
 }
 const safe=s=>String(s||'图片').replace(/[\\/:*?"<>|]/g,'_').slice(0,100);
 const imageExt=image=>{const ext=path.extname(String(image?.filename||'')).toLowerCase();return ['.png','.jpg','.jpeg','.webp','.gif'].includes(ext)?ext:'.png'};
 const fetchImage=async image=>{if(image.kind==='audio'){if(image.projectVoiceMedia){await guardVoice(image.projectId);const voice=signedVoices.get(voiceId(image));if(!voice?.url)throw Error('本批样音无法读取');return (await readMediaBytes(voice.url,{label:'音频下载'})).bytes;}if(image.filePath){const file=await fs.promises.realpath(image.filePath),root=await fs.promises.realpath(getDataDir()),relative=path.relative(root,file);if(!relative||relative.startsWith('..')||path.isAbsolute(relative)||!/^\.(wav|mp3|m4a|aac|ogg|flac)$/i.test(path.extname(file)))throw Error('音频文件不在资料目录');return fs.promises.readFile(file);}if(image.url)return (await readMediaBytes(image.url,{label:'音频下载'})).bytes;throw Error('音频文件不存在');}const resolved=((image.id&&image.id!=='legacy')||image.assetId) ? await collabService.resolveAssetImage({projectId:image.projectId,assetId:image.assetId,imageId:image.id}) : image;if(resolved?.filePath)return fs.promises.readFile(await verifiedDataFile(resolved.filePath,getDataDir()));if(!resolved?.url)throw new Error('图片地址为空');return (await readMediaBytes(resolved.url,{label:'图片下载'})).bytes};
 const uniqueFile=target=>{if(!fs.existsSync(target))return target;const ext=path.extname(target);const base=target.slice(0,-ext.length);let index=2;while(fs.existsSync(`${base} (${index})${ext}`))index+=1;return `${base} (${index})${ext}`};
 if(!Array.isArray(images)||!images.length)throw new Error('没有可导出的图片');
 const first=images[0];
 if(!archive){const ext=imageExt(first);const r=await dialog.showSaveDialog({title:'保存图片',defaultPath:`${safe(filename||first.assetName||'图片')}${ext}`,filters:[{name:'图片文件',extensions:[ext.slice(1)]}]});if(r.canceled||!r.filePath)return null;await fs.promises.writeFile(r.filePath,await fetchImage(first));return {file:r.filePath,count:1}}
 const r=await dialog.showOpenDialog({title:'选择图片导出位置',properties:['openDirectory','createDirectory']});if(r.canceled||!r.filePaths[0])return null;
 const dir=path.join(r.filePaths[0],safe(folderName));
 return exportImagesToFolder({images,dir,layout,fetchImage});
});
ipcMain.handle('collab-list-members',(_,payload)=>collabService.listMembers(payload));
ipcMain.handle('collab-add-member',async(_,payload)=>{
 await loadPromptBinding({...payload,accountId:String(readCloudSession()?.account?.id||'')});
 return collabService.addMember(payload);
});
ipcMain.handle('collab-update-member-role',(_,payload)=>collabService.updateMemberRole(payload));
ipcMain.handle('collab-remove-member',(_,payload)=>collabService.removeMember(payload));
ipcMain.handle('collab-list-tasks',(_,payload)=>collabService.listTasks(payload));
ipcMain.handle('collab-assign-task',(_,payload)=>collabService.assignTask(payload));
ipcMain.handle('collab-update-task',(_,payload)=>collabService.updateTask(payload));
ipcMain.handle('collab-delete-task',(_,payload)=>collabService.deleteTask(payload));
ipcMain.handle('collab-list-media',(_,payload)=>collabService.listMedia(payload));
ipcMain.handle('collab-list-voice-slots',(_,payload)=>collabService.listVoiceSlots({projectId:payload.projectId}));
ipcMain.handle('collab-update-voice-slot',(_,payload)=>collabService.updateVoiceSlot(payload));
ipcMain.handle('collab-voice-upload',(event,payload)=>collabService.uploadVoiceSample(payload,{signal:event.securitySignal}));
ipcMain.handle('collab-validate-voice-audio',async(event,{projectId,filePath})=>{
 const project=await collabService.getProject({projectId,accessOnly:true});
 if(!project||project.locked||project.deleted_at||!['producer','artist','collaborator','artist_collaborator'].includes(project.myRole))throw Error('项目处于只读状态');
 const source=await verifiedDataFile(filePath,mediaDir());
 const {validateProjectVoiceAudio}=require('./project-voice-audio.cjs');
 return validateProjectVoiceAudio(source,{resources:app.isPackaged?process.resourcesPath:undefined,signal:event.securitySignal});
});
ipcMain.handle('collab-generate-video',async(event,payload)=>{const filePath=payload.provider==='libtv'?(await libtvDirect({...payload,kind:'video',autoDownload:true},event.securitySignal,event.libtvAlwaysOriginal)).filePath:require('./fnko-client.cjs').isFnkoEndpoint(payload.endpoint)?await completedFnkoFile({...payload,kind:'video'},event.securitySignal):await generateVideo({...await renewImageReferences(payload),destDir:mediaDir(),signal:event.securitySignal,onStatus:s=>{if(!event.sender.isDestroyed())event.sender.send('media-task-status',{nodeId:payload.nodeId,status:s})}});event.securitySignal?.throwIfAborted();return collabService.uploadMedia({projectId:payload.projectId,episode:payload.episode,scene:payload.scene,kind:'video',filePath:await verifiedDataFile(filePath,mediaDir()),note:payload.note||''})},captureLibTVUploadPreferences);
ipcMain.handle('collab-upload-media',async(_,payload)=>{const r=await dialog.showOpenDialog({title:'上传素材（图片/音频/视频）',properties:['openFile'],filters:[{name:'素材文件',extensions:['png','jpg','jpeg','webp','gif','mp3','wav','m4a','aac','ogg','flac','mp4','mov','webm']}]});if(r.canceled||!r.filePaths[0])return null;const ext=path.extname(r.filePaths[0]).toLowerCase();const kind=['.mp4','.mov','.webm'].includes(ext)?'video':(['.mp3','.wav','.m4a','.aac','.ogg','.flac'].includes(ext)?'audio':'image');return collabService.uploadMedia({projectId:payload.projectId,episode:payload.episode,scene:payload.scene,kind,filePath:r.filePaths[0],note:payload.note||''})});
const {createVideoSharing,shareProjectVideos,projectVideoMutationGuard}=require('./video-sharing.cjs');
const mutateProjectVideos=projectVideoMutationGuard();
async function downloadLibTVVideo(job,signal,{invalidFilePath}={}){
 const owner=String(readCloudSession()?.account?.id||''),directory=getDataDir(),manager=jobs();
 if(!owner||job.referenceAccountId!==owner||job.provider!=='libtv'||job.kind!=='video'||job.status!=='success'||job.projectVideoDeleted)throw Error('无法读取当前账号的原 LibTV 视频任务');
 const accountId=await libtvAccountId(job.projectId);
 if(owner!==accountId||directory!==getDataDir()||directoryMigration)throw Error('账号或资料目录已变化，下载已停止');
 const result=await manager.localizeLibTV({id:job.id,accountId,signal,invalidFilePath});
 if(owner!==String(readCloudSession()?.account?.id||'')||directory!==getDataDir()||directoryMigration)throw Error('账号或资料目录已变化，下载已停止');
 return result;
}
function ownedLibTVVideo(link){
 return link&&accountGenerationJobs().find(j=>j.provider==='libtv'&&j.kind==='video'&&j.status==='success'&&(j.url===link||j.urls?.includes(link)));
}
const shareGeneratedVideo=createVideoSharing({
 getJob:id=>accountGenerationJobs(true,'storyboard').find(j=>j.id===id),getProject:projectId=>collabService.getProject({projectId}),
 listMedia:projectId=>collabService.listMedia({projectId}),
 download:async job=>job.provider==='libtv'?(await downloadLibTVVideo(job)).filePath:require('./media-service.cjs').downloadToFile(job.url,mediaDir(),videoDownloadExtension(job)),
 upload:async p=>collabService.recordGeneratedMedia({...p,filePath:await verifiedDataFile(p.filePath,mediaDir())}),saveLocal:(id,filePath)=>jobs().markLocal({id,filePath}),
 markRecorded:(id,mediaId)=>jobs().markRecorded({id,mediaId}),guard:async p=>{const session=await accessService.session();if(String(session?.account?.id||session?.id||'')!==p.owner)throw Error('账号已切换，请回到原账号上传');}
});
ipcMain.handle('project-video-share',async(event,p)=>{
 const owner=String(readCloudSession()?.account?.id||'');
 if(!owner)throw Error('请先登录行舟影视');
 if(await collabService.isLocal(p.projectId))throw Error('本机项目请先通过邀请协作分享到云端，再上传视频');
 return mutateProjectVideos(p.projectId,()=>shareProjectVideos({owner,projectId:p.projectId,jobIds:p.jobIds,storyboardVersionId:p.storyboardVersionId,signal:event.securitySignal,share:shareGeneratedVideo}));
});
ipcMain.handle('collab-record-generated-media',async(_,payload)=>{
 if(payload.shareToCloud===true){
  if(await collabService.isLocal(payload.projectId))throw Error('本机项目请先通过邀请协作分享到云端，再上传视频');
  const owner=String(readCloudSession()?.account?.id||''),job=jobs().list({includeArchived:true}).find(j=>j.id===payload.jobId);
  if(!owner||job?.referenceAccountId&&String(job.referenceAccountId)!==owner)throw Error('请回到原账号上传视频');
  return mutateProjectVideos(payload.projectId,()=>shareGeneratedVideo({...payload,owner}));
 }
 if(await collabService.isLocal(payload.projectId)){
  const owner=readCloudSession()?.account?.id;
  const job=jobs().list({includeArchived:true}).find(row=>row.projectId===payload.projectId&&row.status==='success'&&row.filePath===payload.filePath&&row.kind===payload.kind&&(!row.referenceAccountId||row.referenceAccountId===owner));
  if(!job)throw Error('找不到这个项目的本机生成结果');
 }
 return collabService.recordGeneratedMedia({...payload,filePath:await verifiedDataFile(payload.filePath,mediaDir())});
});
ipcMain.handle('collab-delete-media',async(_,payload)=>{
 if(payload.purpose==='reference-upload'){
  const accountId=String(readCloudSession()?.account?.id||'');const media=(await collabService.listMedia({projectId:payload.projectId})).find(m=>m.id===payload.mediaId);
  if(isStoryboardVideoMedia(media))throw Error('请在分镜或视频池删除生成结果');
  require('./reference-upload-guard.cjs').assertReferenceUploadDelete({accountId:payload.accountId,currentAccountId:accountId,media,ledger:artReviewStore().load({projectId:payload.projectId,accountId}),jobs:jobs().list({includeArchived:true}),batchUsesMedia:media&&currentStoryboardBatch().usesMedia(media,payload.projectId)});
 }
 return collabService.deleteMedia(payload);
});
ipcMain.handle('collab-list-messages',(_,payload)=>collabService.listMessages(payload));
ipcMain.handle('collab-send-message',(_,payload)=>collabService.sendMessage({projectId:payload.projectId,content:payload.content}));
ipcMain.handle('collab-send-image',async(_,payload)=>{const r=await dialog.showOpenDialog({title:'发送图片',properties:['openFile'],filters:[{name:'图片文件',extensions:['png','jpg','jpeg','webp','gif']}]});if(r.canceled||!r.filePaths[0])return null;return collabService.sendMessage({projectId:payload.projectId,content:payload.content||'',imagePath:r.filePaths[0]})});
ipcMain.handle('collab-get-stats',(_,payload)=>collabService.getStats(payload));
function mediaDir(){return ensureDir(path.join(getDataDir(),'画布素材'))}
const audioResults=()=>require('./audio-results.cjs').createAudioResultStore({dataDir:getDataDir(),resultsDir:()=>path.join(mediaDir(),'语音生成')});
const {createGenerationManagers,generationRetainedPaths}=require('./generation-jobs.cjs');
const prepareVideoReferences=require('./niney-reference-upload.cjs').createNineyReferenceUploader({
  getSession:readCloudSession,
  compress:(bytes,mime,ref)=>require('./reference-image-copy.cjs').compressReferenceImage(bytes,mime,{
    nativeImage,maxEdge:['first_frame','last_frame'].includes(ref.role)?2560:2304,
  }),
  readLocalOriginal:async(url,account)=>{
    const cache=currentMediaCache();
    if(!await cache.peek(url,account)) return null;
    return cache.read(url,account,()=>null);
  },
});
require('./feituo-client.cjs').configurePublicImagePreparation(prepareVideoReferences.publicImages);
async function authorizeLibTVRestart(job,{signal,manual,directory}) {
 const owner=String(readCloudSession()?.account?.id||'');
 const guard=()=>{
  signal?.throwIfAborted();
  if(!owner||job.referenceAccountId!==owner||owner!==String(readCloudSession()?.account?.id||'')||
    directoryMigration||path.resolve(mediaDir())!==directory)throw Error('账号或资料目录已变化，未启动原节点');
 };
 guard();
 await licenseClient.requireActive();
 if(job.projectId){
  const project=await collabService.getProject({projectId:job.projectId});
  if(!project||project.locked||project.deleted_at||!['producer','collaborator','artist_collaborator'].includes(project.myRole))throw Error('项目已锁定或没有编辑权限');
 }
 await assertCurrentSubmissionVoices(job,currentStoryboardVoiceView);
 if(job.storyboardBatchRunId)checkBatch=await currentStoryboardBatch().assertRestart(job,{manual});
 guard();
 return ()=>{guard();checkBatch?.();};
}
function broadcastLibTVResult(job,dir){
 const contents=mainWindow?.webContents;
 if(!contents||contents.isDestroyed()||directoryMigration||path.resolve(dir)!==path.resolve(mediaDir())||
    String(job.referenceAccountId)!==String(readCloudSession()?.account?.id||''))return;
 const {id,projectId,assetId,shotId,storyboardBatchRunId,storyboardBatchItemId,kind,status,remoteStatus,libtvProgress,libtvIdleVerified,warning,error,filePath,libtvCanvasUrl,watermarkNotice,episode}=job;
 contents.send('libtv-result-changed',{id,projectId,assetId,shotId,storyboardBatchRunId,storyboardBatchItemId,kind,status,remoteStatus,libtvProgress,libtvIdleVerified,
  warning,error,filePath,libtvCanvasUrl,watermarkNotice,episode,provider:'libtv',referenceAccountId:job.referenceAccountId});
}
const {resolveSubmissionVoiceSlots,assertCurrentSubmissionVoices}=require('./storyboard-voice-submission.cjs');
async function currentStoryboardVoiceView(projectId){
 if(!await collabService.isLocal(projectId))return collabService.listVoiceSlots({projectId});
 const owner=readCloudSession()?.account?.id;
 const {localVoiceSlotView}=await import('../core/projectVoiceSlots.js');
 return localVoiceSlotView(artReviewStore().load({projectId,accountId:owner}));
}
const generationManagers=createGenerationManagers({onLibTVUpdate:broadcastLibTVResult,libtvSessionSignal:()=>libtvSession.signal,beforeSubmit:()=>licenseClient.requireActive(),beforeLibTVRestart:authorizeLibTVRestart,beforeDispatch:async input=>{input.signal?.throwIfAborted();await storyboardBatchHost?.assertDispatch(input);await assertCurrentSubmissionVoices(input,currentStoryboardVoiceView);},libtvService:getLibTV,likeService:getLike,prepareVideoReferences,referenceLifecycle:prepareVideoReferences.release,onHistoryIsolated:()=>appendStartupLog('已隔离无法读取的生成历史，原文件保留')});
const jobs=()=>generationManagers(mediaDir());
async function manageGenerationReferences(action,payload={}){
 const session=readCloudSession();if(!session?.token||!session.account?.id)throw Error('请先登录行舟账号');
 // Reconcile terminal jobs after a restart or an earlier transient release failure.
 const leaseIds=jobs().list({includeArchived:true}).filter(j=>j.referenceAccountId===session.account.id&&j.source!=='imported'&&['success','failed'].includes(j.status)).map(j=>j.id);
 for(let offset=0;offset<leaseIds.length;offset+=2000)await require('./cloud-access-service.cjs').gateway('generation-reference-release',{leaseIds:leaseIds.slice(offset,offset+2000)},session.token);
 if(readCloudSession()?.token!==session.token)throw Error('账号已切换，请重新操作');
 const result=await require('./cloud-access-service.cjs').gateway(action,payload,session.token);
 if(readCloudSession()?.token!==session.token)throw Error('账号已切换，请重新操作');
 if(action==='generation-reference-cleanup')prepareVideoReferences.clearCache();
 return result;
}
ipcMain.handle('generation-reference-list',()=>manageGenerationReferences('generation-reference-list'));
ipcMain.handle('generation-reference-cleanup',(_,p)=>manageGenerationReferences('generation-reference-cleanup',p));
function accountGenerationJobs(includeArchived,domain){
 const owner=String(readCloudSession()?.account?.id||'');
 return owner?jobs().list({includeArchived,domain}).filter(job=>String(job.referenceAccountId||'')===owner):[];
}
ipcMain.handle('generation-clear',async(_,p={})=>{
 const owner=readCloudSession()?.account?.id;
 const [state,director]=await Promise.all([readJsonAsync(dataFile(),{}),readJsonAsync(directorProjectsFile(),[])]);
 if(!owner||owner!==readCloudSession()?.account?.id)throw Error('账号已变化，未清理生成记录');
 const ids=new Set(accountGenerationJobs(false,'generation').map(job=>job.id));
 if(!Array.isArray(p.ids)||p.ids.some(id=>!ids.has(id)))throw Error('只能清理当前账号的图视生成结果');
 return jobs().clear({...p,domain:'generation',retainedPaths:[...generationRetainedPaths(state),...generationRetainedPaths(director),...generationRetainedPaths(p.retainedPaths),...currentStoryboardBatch().retainedPaths()]});
});
ipcMain.handle('generation-list',(_,p={})=>accountGenerationJobs(p.includeArchived===true,p.domain).filter(job=>p.domain!=='storyboard'||!p.projectId||job.projectId===p.projectId));
const libtvProgressOperations=require('./libtv-preparation-progress.cjs').createLibTVProgressOperations();
async function prepareLinkedGeneration(p){
  if(p.referenceBindingMode==='storyboard')throw Error('分镜提交缺少项目身份');
  await authorizePromptBindingAdmin();
  if(!promptArtEnabled())throw Error('当前版本未启用提示词联动美术');
  const {validateCompiledBinding,validateLinkedSubmission}=await import('../core/promptArtBinding.js');
  const bindingValue=p;
  validateCompiledBinding(bindingValue,['image','audio','video']);
  const accountId=String(readCloudSession()?.account?.id||'');
  let compiled;
  if(p.bindingOrigin==='imported'){
   const {validateImportedSubmission}=await import('../core/importedArtBinding.js');
   compiled=validateImportedSubmission(promptArtStore().load({accountId,projectId:p.bindingProjectId}),bindingValue,accountId);

  }else compiled=await validateLinkedSubmission({api:{promptArtLoad:loadPromptBinding,collabGetProject:payload=>collabService.getProject(payload),collabListAssets:payload=>collabService.listAssets(payload),artReviewLoadLocal:payload=>artReviewStore().load(payload)},book:{accountId:p.bindingAccountId,linkedProjectId:p.bindingProjectId,bindingVersionId:p.bindingVersionId},entry:{sourcePromptId:p.bindingSourcePromptId},value:bindingValue,accountId,localSources:await readJsonAsync(directorProjectsFile(),[])||[]});
  return {...p,prompt:compiled.prompt,references:compiled.references};
}
async function submitGeneration(event,p,progress,snapshot=event.libtvAlwaysOriginal){
 const alwaysOriginal=p.provider==='libtv'?(snapshot??readReferenceUploadPreferences().alwaysOriginal):undefined;
 if(p.storyboardEdit&&!p.storyboardBatchRunId&&storyboardBatchHost?.hasPending(p.projectId,p.shotId))throw Error('此分镜已在批量队列中');
 const {workflowBindingProof,adminWorkflow,workflowRunId,libtvOperationId,storyboardVersionId,...request}=p;
 delete request.libtvAlwaysOriginal;
 delete request.libtvReferenceUploadTicket;
 p=request.storyboardEdit===true?{...request,storyboardVersionId}:request;
 let accountId;
 const input=await require('./generation-submission-preflight.cjs').prepareGenerationSubmission(p,{
  getProject:payload=>collabService.getProject(payload),getAccountId:()=>String(readCloudSession()?.account?.id||''),
  resolveDurationPolicy:async(value,saved)=>{
   const {storyboardGenerationModel}=await import('../core/storyboardBatch.js');
   const {DURATION_REQUIRING_DECLARATION}=await import('../core/modelCapabilities.js');
   const {profile,model,resolution,durationPolicy}=await storyboardGenerationModel({state:await providerSettings(),value:{...value,resolution:value.resolution??saved.resolution},getLibTVModel:async model=>{
    accountId=await libtvAccountId(value.projectId);
    return getLibTV().schema(accountId,model,'video',event.securitySignal,p);
   }});
   if(model.id!==value.model||value.resolution&&resolution!==value.resolution)throw Error('当前模型或分辨率已变化，请刷新核对时长');
   if(Number(value.duration)>=DURATION_REQUIRING_DECLARATION){
    if(profile.endpoint!==value.endpoint||(profile.provider||'')!==(value.provider||''))throw Error('当前视频接口已变化，请刷新核对时长');
    const specs=model.capabilities||model;
    if(!value.resolution&&resolution!=='固定'&&(specs.resolutions?.length||specs.durationByResolution))throw Error('请确认当前分辨率后再提交长时视频');
   }
   return durationPolicy;
  },
  validatePromptBinding:prepareLinkedGeneration,
  resolveStoryboardVoices:value=>resolveSubmissionVoiceSlots(value,{
    readView:currentStoryboardVoiceView,resolveMedia:payload=>collabService.resolveVoiceAudio(payload),
  }),
  renewImageReferences,
  ensureLibTVAccount:async()=>{accountId??=await libtvAccountId(p.projectId);},
  verifyImportedImages:refs=>require('./imported-binding-media.cjs').verifiedImportedImages(refs,mediaDir()),
  signal:event.securitySignal,
 });
 return jobs().submit({...input,...(alwaysOriginal===undefined?{}:{libtvAlwaysOriginal:alwaysOriginal}),resultDomain:p.storyboardEdit===true?'storyboard':'generation',referenceAccountId:String(readCloudSession()?.account?.id||''),accountId,signal:event.securitySignal,onLibTVProgress:progress?.report,onLibTVCommitted:progress?.commit});
}
ipcMain.handle('generation-submit',async(event,p)=>{
 if(p?.provider!=='libtv'||p.libtvOperationId===undefined)return submitGeneration(event,p);
 const operation=libtvProgressOperations.start(p.libtvOperationId,event.sender,event.securitySignal);
 try{
  operation.signal.throwIfAborted();
  operation.report({stage:'checking'});
  return await submitGeneration({securitySignal:operation.signal,libtvAlwaysOriginal:event.libtvAlwaysOriginal},p,operation);
 }catch(error){
  operation.signal.throwIfAborted();
  throw error;
 }finally{operation.finish();}
},captureLibTVUploadPreferences);
ipcMain.handle('libtv-cancel-generation',(event,p)=>libtvProgressOperations.cancel(p?.operationId,event.sender));
function currentStoryboardBatch(){
 const root=path.join(mediaDir(),'storyboard-batch-queue');
 if(storyboardBatchHost&&storyboardBatchRoot===root)return storyboardBatchHost;
 storyboardBatchHost?.stopAll();storyboardBatchRoot=root;
 storyboardBatchHost=require('./storyboard-batch-host.cjs').createStoryboardBatchHost({directory:root,owner:()=>String(readCloudSession()?.account?.id||''),license:()=>licenseClient.requireActive(),getProject:p=>collabService.getProject(p),listMedia:p=>collabService.listMedia(p),listJobs:()=>jobs().list({includeArchived:true,includePreparing:true}),getState:providerSettings,schema:(id,model,scope,signal)=>getLibTV().schema(id,model,'video',signal,scope),pinLibTV:(id,scope)=>getLibTV().pin(id,scope),patchShot:p=>collabService.patchStoryboard(p),submit:(p,signal,progress,settings)=>submitGeneration({securitySignal:signal},p,progress,settings?.libtvAlwaysOriginal)});
 return storyboardBatchHost;
}
for(const action of ['start','list','stop','resume'])ipcMain.handle('storyboard-batch-'+action,async(event,p)=>{
 if(p.accountId!==String(readCloudSession()?.account?.id||''))throw Error('账号已变化');
 if(directoryMigration)throw Error('资料目录正在迁移');
 if(action==='start'||action==='resume')await licenseClient.requireActive();
 if(action==='list'){await collabService.getProject({projectId:p.projectId});return currentStoryboardBatch().list(p);}
 if(action==='start')return currentStoryboardBatch().start(p,{libtvAlwaysOriginal:event.libtvAlwaysOriginal});
 return currentStoryboardBatch()[action](p);
},action==='start'?captureBatchUploadPreferences:undefined);
ipcMain.handle('generation-refresh',async(event,p)=>{
 const manager=jobs(),job=manager.list({includeArchived:true}).find(j=>j.id===p.id);
 const owner=String(readCloudSession()?.account?.id||'');
 if(!job)throw Error('原任务记录不存在，请核对生成历史');
 if(p.inspectOnly&&job.provider!=='libtv'){
  if(!owner||job.referenceAccountId!==owner||job.projectId!==p.projectId||job.assetId!==p.assetId)return null;
  return {id:job.id,profileId:job.profileId,provider:job.provider,warning:job.warning||job.error||''};
 }
 if(p.claimLegacy && job.provider!=='libtv')throw Error('缺少可核对的原 LibTV 任务归属，请核对生成历史');
 if(job.referenceAccountId&&String(job.referenceAccountId)!==owner)throw Error('请切回原账号查询生成结果');
 let accountId;
 if(job.provider==='libtv'){
  accountId=await libtvAccountId(job.projectId);
  const verified=await require('./libtv-asset-recovery.cjs').verifyReceipt({manager,service:getLibTV(),job,owner:accountId,payload:p,signal:event.securitySignal,
   checkProject:async(projectId,assetId)=>{
    const assets=await collabService.listAssets({projectId});
    if(!assets.some(asset=>asset.id===assetId))throw Error('原项目资产不可访问，请切回原行舟账号');
   }});
  if(p.inspectOnly)return {...require('./libtv-asset-recovery.cjs').taskReceipt(verified),warning:verified.warning||verified.error||''};
 }
 return manager.refresh({id:p.id,apiKey:p.apiKey,endpoint:p.endpoint,accountId,manual:p.background!==true,startOriginal:p.startOriginal===true&&p.background!==true,signal:event.securitySignal});
});
function startVideoMonitor(){
 videoMonitor=require('./generation-monitor.cjs').createGenerationMonitor({jobs,getProfiles:async()=>{
  const {generationMediaProfiles}=await import('../core/canvasStore.js');
  return generationMediaProfiles(await providerSettings(),'video');
 },currentOwner:()=>directoryMigration?null:readCloudSession()?.account,authorize:async()=>{if(directoryMigration)return null;try{await licenseClient?.requireActive();return readCloudSession()?.account;}catch{return null;}}});
 const tick=()=>{void videoMonitor.pump().catch(()=>{});};videoMonitorTimer=setInterval(tick,5000);videoMonitorTimer.unref();void tick();
}


ipcMain.handle('generation-recorded',(_,p)=>{if(!accountGenerationJobs(true).some(job=>job.id===p?.id))throw Error('生成记录不属于当前账号');return jobs().markRecorded(p);});
const imageDownloadFailure=error=>({pendingDownload:{id:error.downloadReceiptId,reason:error.downloadReason,httpStatus:error.httpStatus,upstreamCode:error.upstreamCode,imageVerified:error.imageVerified},error:error.message});
async function libtvDirect(payload,signal,libtvAlwaysOriginal=readReferenceUploadPreferences().alwaysOriginal){
 const accountId=await libtvAccountId(payload.projectId),manager=jobs();
 const {libtvReferenceUploadTicket,...request}=payload;
 const input=await renewImageReferences(request);
 if(input.kind==='image'&&!input.ratio)input.ratio=({'1280x720':'16:9','720x1280':'9:16','1024x1024':'1:1','1024x768':'4:3','768x1024':'3:4'})[input.size]||input.size||'16:9';
 signal?.throwIfAborted();
 const job=await manager.submit({...input,libtvAlwaysOriginal,accountId,referenceAccountId:accountId,signal});
 try{return await manager.waitForCompletion(job.id,signal);}
 catch(e){
  signal?.throwIfAborted();
  if(input.kind!=='image')throw e;
  const stored=manager.list({includeArchived:true}).find(row=>row.id===job.id)||job;
  return {pendingGeneration:require('./libtv-asset-recovery.cjs').taskReceipt(stored),status:stored.status,error:stored.error||stored.warning||e.message};
 }
}
const fnkoDirect=(payload,signal)=>require('./fnko-direct.cjs').runFnkoDirect({...payload,referenceAccountId:String(readCloudSession()?.account?.id||'')},signal,{jobs:jobs(),renewImageReferences});
async function completedFnkoFile(payload,signal){const result=await fnkoDirect(payload,signal);if(result.filePath)return result.filePath;throw Error((result.error||'任务仍在处理')+'；原任务已保存在生成结果中，请刷新原任务，不要重新提交。');}
ipcMain.handle('media-generate-image',async(event,payload)=>{try{if(payload.provider==='libtv')return libtvDirect({...payload,kind:'image'},event.securitySignal,event.libtvAlwaysOriginal);if(require('./fnko-client.cjs').isFnkoEndpoint(payload.endpoint))return fnkoDirect({...payload,kind:'image'},event.securitySignal);return {filePath:await generateImage({...await renewImageReferences(payload),destDir:mediaDir(),signal:event.securitySignal})}}catch(error){if(error.downloadReceiptId)return imageDownloadFailure(error);throw error}},captureLibTVUploadPreferences);
ipcMain.handle('media-retry-image-download',async(event,payload)=>{try{return {filePath:await retryImageDownload(payload.receiptId,mediaDir(),{signal:event.securitySignal})}}catch(error){if(error.downloadReceiptId)return imageDownloadFailure(error);throw error}});
ipcMain.handle('media-open-image-result',async(_,payload)=>{const source=await require('./media-service.cjs').pendingImageSource(payload.receiptId,mediaDir());await shell.openExternal(safeExternalUrl(source));return true;});
ipcMain.handle('media-generate-video',async(event,payload)=>payload.provider==='libtv'?libtvDirect({...payload,kind:'video',autoDownload:true},event.securitySignal,event.libtvAlwaysOriginal):require('./fnko-client.cjs').isFnkoEndpoint(payload.endpoint)?({filePath:await completedFnkoFile({...payload,kind:'video'},event.securitySignal)}):({filePath:await generateVideo({...await renewImageReferences(payload),destDir:mediaDir(),signal:event.securitySignal,onStatus:s=>{if(!event.sender.isDestroyed())event.sender.send('media-task-status',{nodeId:payload.nodeId,status:s})}})}),captureLibTVUploadPreferences);
ipcMain.handle('media-import-file',async(_,kind)=>(await importMediaFiles({dialog,destDir:mediaDir(),kind}))[0] || null);
ipcMain.handle('media-import-files',async(_,kind)=>importMediaFiles({dialog,destDir:mediaDir(),kind,multiple:true}));
ipcMain.handle('generation-import-episode-media',async(_,payload={})=>importEpisodeMedia({dialog,destDir:mediaDir(),mode:payload.mode,episode:payload.episode,promptLabel:payload.promptLabel}));
ipcMain.handle('generation-import-episode-files',async(_,payload={})=>importEpisodeFiles({dialog,destDir:mediaDir(),kind:payload.kind,episode:payload.episode}));
ipcMain.handle('generation-delete-book-media',async(_,payload={})=>deleteEpisodeMedia({destDir:mediaDir(),paths:payload.paths,retainedPaths:[...generationRetainedPaths(payload.retainedPaths),...generationRetainedPaths(jobs().list({includeArchived:true})),...currentStoryboardBatch().retainedPaths()]}));
ipcMain.handle('media-export-file',async(event,input)=>{
 const dataDir=getDataDir(),owner=imageCacheAccount();
 const voiceScope=input.projectVoiceMedia===true?{projectId:input.projectId,mediaId:input.mediaId||input.id}:null;
 const voiceToken=voiceScope?readCloudSession()?.token:null;
 const resolveExportVoice=async()=>{
  if(!owner||owner!==imageCacheAccount()||!voiceToken||voiceToken!==readCloudSession()?.token)throw Error('账号已切换，导出已停止');
  const voice=await collabService.resolveVoiceAudio(voiceScope);
  if(owner!==imageCacheAccount()||voiceToken!==readCloudSession()?.token)throw Error('账号已切换，导出已停止');
  return voice;
 };
 if(voiceScope){
  const voice=await resolveExportVoice();
  input={...input,filePath:undefined,url:voice.url,kind:'audio',filename:input.filename||voice.filename,formatHint:voice.filename};
 }
 const libtv=input.libtvJobId?accountGenerationJobs().find(j=>j.id===input.libtvJobId):input.kind==='video'&&!input.filePath?ownedLibTVVideo(input.url):null;
 if(input.libtvJobId&&libtv?.provider!=='libtv')throw Error('原 LibTV 视频任务不属于当前账号');
 let notice;
 if(libtv){
  const result=await downloadLibTVVideo(libtv,event.securitySignal);
  input={...input,filePath:result.filePath,url:undefined,kind:'video'};
  notice=result.watermarkNotice;
 }
 const guardManagedExport=async()=>{
  if(libtv&&(owner!==imageCacheAccount()||dataDir!==getDataDir()||directoryMigration))throw Error('账号或资料目录已切换，导出已停止');
  if(!input.filePath)return;
  const file=await fs.promises.realpath(input.filePath).catch(error=>{if(error.code==='ENOENT')return input.filePath;throw error;});
  const root=await fs.promises.realpath(dataDir);
  if(isManagedStoryboardVideo(root,file)&&(!ownsManagedStoryboardVideo(root,file,owner)||owner!==imageCacheAccount()||dataDir!==getDataDir()))throw Error('视频不属于当前账号或资料目录');
 };
 await guardManagedExport();
 const exported=await exportMediaFile(input,{showSaveDialog:async options=>{const selected=await dialog.showSaveDialog(options);await guardManagedExport();return selected;},downloadToFile:voiceScope?async(_url,...args)=>require('./media-service.cjs').downloadToFile((await resolveExportVoice()).url,...args):require('./media-service.cjs').downloadToFile,mediaDir,dataDir:getDataDir});
 return exported&&notice?{filePath:exported,watermarkNotice:notice}:exported;
});

const projectEditing=require('./project-editing.cjs').createProjectEditing({
 account:()=>String(readCloudSession()?.account?.id||''),directory:getDataDir,mediaDir,storageLocked:()=>directoryMigration,
 getProject:(projectId,options)=>collabService.getProject({projectId,...options}),projectVersion:storyboardWorkspaceProject,
 listAssets:projectId=>collabService.listAssets({projectId}),listMedia:projectId=>collabService.listMedia({projectId}),
 jobs:()=>accountGenerationJobs(true,'storyboard'),ledger:ctx=>artReviewStore().load({projectId:ctx.projectId,accountId:ctx.owner}),
 download:async(url,...args)=>{
  const job=ownedLibTVVideo(url);
  return job?(await downloadLibTVVideo(job)).filePath:require('./media-service.cjs').downloadToFile(url,...args);
 },isLocal:projectId=>collabService.isLocal(projectId),
 async upload(payload,guard,signal){
  const token=readCloudSession()?.token;
  await guard();
  const purpose='editing-result';
  const media=await require('./collab-service.cjs').uploadToBucket(payload.projectId,payload.filePath,'video',token,null,{purpose,signal});
  await guard();
  return cloudGateway('media-record',{projectId:payload.projectId,note:payload.note,...media,purpose},token);
 },
 viewOptions:()=>({BrowserWindow,WebContentsView,session,window:mainWindow}),
 notify:value=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('project-editing-progress',value);},
 probe:dataDir=>require('./jianying-media-probe.cjs').createJianyingMediaProbe({BrowserWindow,dataDir}),
 duration:async(dataDir,file,kind)=>{
  const probe=await require('./jianying-media-probe.cjs').createJianyingMediaProbe({BrowserWindow,dataDir});
  try{const metadata=await probe.read(file,kind);if(!metadata?.duration)throw Error('无法读取素材时长');return metadata.duration/1000000;}finally{probe.close();}
 },
 async chooseInstallation(){
  const selection=await dialog.showOpenDialog(mainWindow,{title:'选择本机 OpenFilm.exe',properties:['openFile'],filters:[{name:'OpenFilm',extensions:['exe','mjs']}]});
  return selection.canceled?null:selection.filePaths[0];
 },
 async chooseAudio(){
  const selection=await dialog.showOpenDialog(mainWindow,{title:'导入剪辑音频',properties:['openFile','multiSelections'],
   filters:[{name:'音频文件',extensions:['wav','mp3','m4a','aac','ogg','flac']}]});
  return selection.canceled?[]:selection.filePaths;
 },
 openDirectory:target=>shell.openPath(target),
 async chooseSkill(){
  const selection=await dialog.showOpenDialog(mainWindow,{title:'导入剪辑 Skill',properties:['openFile'],filters:[{name:'剪辑 Skill',extensions:['md','txt']}]});
  if(selection.canceled||!selection.filePaths[0])return null;
  const file=selection.filePaths[0];
  if((await fs.promises.stat(file)).size>300000)throw Error('剪辑 Skill 文档过大');
  return {name:path.basename(file,path.extname(file)),content:await fs.promises.readFile(file,'utf8')};
 },
 readSkill:id=>fs.promises.readFile(path.join(__dirname,'editing-skills',id+'.md'),'utf8'),
 async saveShared(asset){
  return exportMediaFile({url:asset.url,kind:'video',filename:asset.filename},{showSaveDialog:options=>dialog.showSaveDialog(mainWindow,options),
   downloadToFile:voiceScope?async(_url,...args)=>require('./media-service.cjs').downloadToFile((await resolveExportVoice()).url,...args):require('./media-service.cjs').downloadToFile,mediaDir,dataDir:getDataDir});
 },
 models:async()=>require('./editing-model-catalog.cjs').editingCatalog(await providerSettings()),
 async text({model,text,images,signal}){
  if(!readCloudSession()?.account?.id)throw Error('请先登录行舟影视');
  await licenseClient.requireActive();
  const profile=require('./editing-model-catalog.cjs').editingProfile(await providerSettings(),model);
  const {codexImages,...request}=require('./editing-model.cjs').editingModelRequest(profile,{text,images,signal});
  signal?.throwIfAborted();
  return requestText(request,{geminiRun,chatgptRun,
   codexRun:(config,options)=>require('./codex-local.cjs').runCodexText(config,{...options,editingImages:codexImages}),
  });
 },
});
rawIpcMain.handle('openfilm-host-models',require('./editing-view.cjs').modelsForOpenFilm);
ipcMain.handle('project-editing',(_,payload)=>projectEditing.handle(payload||{}));

ipcMain.handle('project-video-import',async(event,p)=>{
 if(typeof p.projectId!=='string'||!p.projectId||typeof p.shotId!=='string'||!p.shotId)throw Error('请选择要导入视频的分镜');
 const owner=imageCacheAccount(),token=readCloudSession()?.token,dataDir=getDataDir();
 const guard=()=>{
  event.securitySignal?.throwIfAborted();
  if(!owner||owner!==imageCacheAccount()||token!==readCloudSession()?.token||dataDir!==getDataDir()||directoryMigration)throw Error('账号或资料目录已切换，导入已停止');
 };
 const locate=async()=>{
  guard();
  const raw=await collabService.getProject({projectId:p.projectId});
  guard();
  return storyboardVideoImportTarget(raw,p);
 };
 const {project,shot}=await locate(),root=mediaDir(),store=generationManagers(root);
 let probe;
 try{
  return await importStoryboardVideos({dataDir,mediaRoot:root,owner,project,shot,guard,
   pick:async()=>{
    const result=await dialog.showOpenDialog({title:'导入视频',properties:['openFile','multiSelections'],filters:[{name:'视频文件',extensions:storyboardVideoExtensions}]});
    return result.canceled?[]:result.filePaths;
   },
   probe:async file=>{probe??=await require('./jianying-media-probe.cjs').createJianyingMediaProbe({BrowserWindow,dataDir});return probe.read(file,'video');},
   record:async rows=>{
    const latest=await locate();
    if(latest.shot.label!==shot.label||latest.shot.storyboardPublicationId!==shot.storyboardPublicationId)throw Error('分镜已重新发布，请刷新后重新导入');
    guard();
    return store.recordImportedVideos(rows);
   },
  });
 }finally{probe?.close();}
});
const {createVideoDownloadStore,runProjectVideoDownload}=require('./project-video-download-store.cjs');
const {exportProjectVideos,exportItemId,completeVideoContainer}=require('./project-video-export.cjs');
const projectVideoDownloads=createVideoDownloadStore(path.join(app.getPath('userData'),'video-pool-downloads'));
async function projectVideoDownloadAccess(event,p){
 const directory=getDataDir(),token=readCloudSession()?.token;
 const account=await projectAccount(p.projectId);
 if(!account?.id||!token)throw Error('请先登录');
 const guardLocal=()=>{
  event.securitySignal?.throwIfAborted();
  const session=readCloudSession();
  if(getDataDir()!==directory||directoryMigration||session?.token!==token||session?.account?.id!==account.id)throw Error('账号或资料目录已变化，下载已停止');
 };
 const guard=async()=>{
  guardLocal();
  const project=await collabService.getProject({projectId:p.projectId,accessOnly:true});
  guardLocal();
  if(!project||project.deleted_at)throw Error('项目不存在或不可访问');
 };
 await guard();
 const {storyboardVersionKey}=await import('../core/storyboardWorkspaces.js');
 const version=storyboardVersionKey(p.storyboardVersionId);
 const realDirectory=await fs.promises.realpath(directory);
 const {dev,ino}=await fs.promises.stat(realDirectory,{bigint:true});
 const scope=[process.platform==='win32'?realDirectory.toLowerCase():realDirectory,dev.toString(),ino.toString(),String(account.id),p.projectId,version];
 guardLocal();
 return {scope,directory,version,guardLocal,guard};
}
ipcMain.handle('project-video-download-status',async(event,p)=>{
 const {scope,guardLocal}=await projectVideoDownloadAccess(event,p);
 const report=await projectVideoDownloads.pending(scope);
 guardLocal();
 return report;
});
ipcMain.handle('project-video-download-clear',async(event,p)=>{
 const {scope,guardLocal}=await projectVideoDownloadAccess(event,p);
 await projectVideoDownloads.clear(scope,p.retryToken,guardLocal);
 return true;
});
ipcMain.handle('project-video-export',async(event,p)=>{
 const {scope,directory,version,guardLocal,guard}=await projectVideoDownloadAccess(event,p);
 return runProjectVideoDownload({store:projectVideoDownloads,scope,retryToken:p.retryToken,
  async options(){
   if(!Array.isArray(p.ids)||!p.ids.length||p.ids.length>20000||!['episodes','flat'].includes(p.layout))throw Error('请选择有效的视频范围和下载方式');
   const ids=p.ids.map(exportItemId);
   const result=await dialog.showOpenDialog({title:'选择视频下载文件夹',properties:['openDirectory','createDirectory']});
   guardLocal();
   if(result.canceled)return null;
   const project=await collabService.getProject({projectId:p.projectId});
   guardLocal();
   if(project.deleted_at)throw Error('项目已删除');
   const labels=Object.fromEntries(ids.map((id,index)=>[JSON.stringify(id),String(p.labels?.[index]||'').slice(0,80)]));
   return {folder:result.filePaths[0],layout:p.layout,wrapProject:p.wrapProject===true,projectFolder:project.name,ids,labels};
  },
  async exportVideos(options){
   const [projectRow,media]=await Promise.all([collabService.getProject({projectId:p.projectId}),collabService.listMedia({projectId:p.projectId})]);
   guardLocal();
   const project=storyboardWorkspaceProject(projectRow,version),matchesVersion=storyboardVideoMatcher(project);
   const mediaRoot=project.storageMode==='local'?directory:mediaDir(),probes=new Map();
   const realMediaRoot=await fs.promises.realpath(mediaRoot);
   try{
    return await exportProjectVideos({
     ...options,project,jobs:accountGenerationJobs(true,'storyboard').filter(matchesVersion),
     media:media.filter(row=>matchesVersion(row)&&isStoryboardVideoMedia(row)),mediaRoot,
     download:require('./media-service.cjs').downloadToFile,guard,guardLocal,signal:event.securitySignal,
     localizeLibTV:(job,invalid)=>downloadLibTVVideo(job,event.securitySignal,invalid),
     async validateVideo(file){
      if(!await completeVideoContainer(file))return false;
      const probeRoot=await require('./workspace-file.cjs').isChildPath(realMediaRoot,file)?mediaRoot:options.folder;
      if(!probes.has(probeRoot))probes.set(probeRoot,await require('./jianying-media-probe.cjs').createJianyingMediaProbe({BrowserWindow,dataDir:probeRoot}));
      const video=await probes.get(probeRoot).read(file,'video',{decodeFrame:true,verifyEnd:true});
      return video?.width>0&&video?.height>0&&video?.duration>0;
     },
     onProgress:progress=>{if(!event.sender.isDestroyed())event.sender.send('project-video-export-progress',{...progress,requestId:p.requestId});},
    });
   }finally{for(const probe of probes.values())probe.close();}
  },
 });
});
ipcMain.handle('project-jianying-draft',async(event,p)=>{
 const account=await projectAccount(p.projectId);
 if(!account?.id)throw Error('请先登录');
 const dataDir=getDataDir(),signal=event.securitySignal;
 const raw=await collabService.getProject({projectId:p.projectId});
 if(!raw||raw.deleted_at)throw Error('项目不存在或不可访问');
 const project=storyboardWorkspaceProject(raw,p.storyboardVersionId),matchesVersion=storyboardVideoMatcher(project);
 const check=()=>{
  if(signal?.aborted||String(readCloudSession()?.account?.id)!==String(account.id)||getDataDir()!==dataDir)throw Error('项目资料或账号已切换，导出已停止');
 };
 const media=(await collabService.listMedia({projectId:project.id})).filter(row=>matchesVersion(row)&&(row.kind!=='video'||isStoryboardVideoMedia(row)));
 const jobsAtStart=accountGenerationJobs(true,'storyboard').filter(matchesVersion);
 const writer=require('./jianying-draft.cjs'),selection={ids:p.ids,episode:p.episode,shotId:p.shotId,scopeShotIds:p.scopeShotIds};
 const scope=writer.draftSelections(project,jobsAtStart,media,selection);
 if(!scope.some(row=>row.videos.some(video=>video.filePath)))return writer.exportJianyingDraft({
  project,jobs:jobsAtStart,media,selection,dataDir,probe:async()=>null,guard:check,
 });
 const target=await dialog.showOpenDialog({title:'选择剪映草稿位置',properties:['openDirectory','createDirectory']});
 if(target.canceled||!target.filePaths[0])return null;
 check();
 const probe=await require('./jianying-media-probe.cjs').createJianyingMediaProbe({BrowserWindow,dataDir});
 try{
  return await writer.exportJianyingDraft({
   project,jobs:jobsAtStart,media,selection,folder:target.filePaths[0],dataDir,probe:probe.read,
   guard:()=>check(),
   beforePublish:async()=>{check();const current=await collabService.getProject({projectId:project.id});if(!current||current.deleted_at)throw Error('项目已删除或不可访问');check();},
  });
 } finally{probe.close();}
});
ipcMain.handle('project-video-delete',async(event,p)=>mutateProjectVideos(p.projectId,async()=>{
 const account=await projectAccount(p.projectId);if(!account?.id)throw Error('请先登录');
 const guard=async()=>{const current=await projectAccount(p.projectId);if(current?.id!==account.id)throw Error('账号已切换，删除已停止');const project=await collabService.getProject({projectId:p.projectId});if(event.securitySignal?.aborted||String(readCloudSession()?.account?.id||'')!==String(account.id))throw Error('账号已切换，删除已停止');if(project.locked||!['producer','collaborator','artist_collaborator'].includes(project.myRole))throw Error('项目已锁定或没有删除权限');return project;};
 const project=storyboardWorkspaceProject(await guard(),p.storyboardVersionId),matchesVersion=storyboardVideoMatcher(project),media=(await collabService.listMedia({projectId:project.id})).filter(matchesVersion);
 return require('./project-video-delete.cjs').deleteProjectVideos({project,ids:p.ids,jobs:accountGenerationJobs(true,'storyboard').filter(matchesVersion),media:media.filter(isStoryboardVideoMedia),deleteMedia:payload=>collabService.deleteMedia(payload),hideJobs:payload=>jobs().hideProjectVideos(payload),guard});
}));
let canvasWindow=null;
function syncCanvasMuseRevocation(){
 const scrub=require('./muse-canvas-runtime.cjs').canvasRuntime();
 let open=false;
 for(const win of [mainWindow,canvasWindow]){
  if(!win||win.isDestroyed())continue;
  for(const frame of win.webContents.mainFrame.framesInSubtree){
   if(!canvasPage(frame.url))continue;
   open=true;
   // Rehydrate the running canvas after removing its persisted channel.
   void frame.executeJavaScript(scrub).then(()=>{if(!frame.detached&&canvasPage(frame.url))frame.reload();}).catch(()=>{});
  }
 }
 if(!open){
  const cleaner=new BrowserWindow({show:false,webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true}});
  const page='xzapp://canvas/configuration-cleanup.html';
  protectWindow(cleaner,{allowUrl:url=>url===page,openExternal:()=>{}});
  void cleaner.loadURL(page).then(()=>cleaner.webContents.executeJavaScript(scrub)).catch(()=>{}).finally(()=>{if(!cleaner.isDestroyed())cleaner.destroy();});
 }
}
ipcMain.handle('open-canvas-window',()=>{if(canvasWindow&&!canvasWindow.isDestroyed()){canvasWindow.focus();return true}canvasWindow=new BrowserWindow({width:1560,height:960,minWidth:1024,minHeight:640,backgroundColor:'#1c1917',title:'行舟影视 · 无限画布',icon:path.join(__dirname,'../build/icon.ico'),webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true,devTools:isDev&&!isPackagedSmoke}});protectWindow(canvasWindow,{allowUrl:canvasPage,openExternal:url=>shell.openExternal(url)});canvasWindow.setMenuBarVisibility(false);canvasWindow.loadURL(`xzapp://canvas/index.html?v=${encodeURIComponent(app.getVersion())}#/canvas`);canvasWindow.on('closed',()=>{canvasWindow=null});return true});
protocol.registerSchemesAsPrivileged([{scheme:'xzmedia',privileges:LOCAL_MEDIA_PRIVILEGES},{scheme:'xzapp',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}}]);
function registerCanvasAppProtocol(){
 const {createCanvasProtocolHandler}=require('./canvas-protocol.cjs');
 protocol.handle('xzapp',createCanvasProtocolHandler({appDir:path.join(__dirname,'../canvas-app'),fetchFile:(url,options)=>net.fetch(url,options),runtime:async()=>{
  const profile=museProfile(await providerSettings());
  return require('./muse-canvas-runtime.cjs').canvasRuntime(profile);
 }}));
}
async function restoreAccountCredentials(){
 const profile={appData:app.getPath('appData'),userData:app.getPath('userData')};
 if(!isPackagedSmoke){
  try{const moved=migrateLegacyAccountState(profile);if(moved.length)appendStartupLog('旧版账号状态已迁移：'+moved.join('、'));}
  catch{appendStartupLog('旧版账号状态迁移未完成，原文件保留');}
 }
 await repairWindowsCredentials({...profile,safeStorage}).catch(()=>{});
}
app.whenReady().then(async()=>{await restoreAccountCredentials();try{require('./local-provider-migration.cjs').applyLocalProviderMigration(app.getPath('userData'),getDataDir());}catch{appendStartupLog('本机接口维护计划未应用，原配置保留');}try{require('./like-extension.cjs').syncLikeExtension(app.getPath('userData'),{existingOnly:true});}catch{appendStartupLog('Like连接组件更新未完成，请打开连接设置重试');}try{getLibTV();}catch{appendStartupLog('LibTV 本机凭据保护初始化失败，可在连接界面重试');}if(!isPackagedSmoke){try{void getLike().start().catch(()=>appendStartupLog('Like本机服务未启动，请在连接界面检查'));}catch{appendStartupLog('Like凭据保护暂不可用');}}await pruneUpdateCache(path.join(app.getPath('userData'),'updates')).catch(()=>{});const pruneStorage=()=>require('./storage-cache-prune.cjs').pruneStorageCaches(getDataDir()).catch(()=>{});void pruneStorage();const cacheTimer=setInterval(pruneStorage,6*60*60*1000);cacheTimer.unref();try{registerCanvasAppProtocol()}catch(error){appendStartupLog(`canvas-protocol ${error?.stack||error}`)}try{registerLocalMediaProtocol()}catch(error){appendStartupLog(`media-protocol ${error?.stack||error}`)}accessService=createCloudAccessService(app.getPath('userData'),{safeStorage,onInvalidSession:source=>{if(source==='auth-logout')return;licenseClient?.reset();ipcMain.invalidate(source);Promise.resolve(workBuddyPanel?.revoke()).catch(()=>{});}});licenseClient=require('./software-license-client.cjs').createLicenseClient({directory:app.getPath('userData'),safeStorage,call:cloudGateway,token:()=>accessService.token(),version:app.getVersion(),onChange:value=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('license-state',value);}});require('./cloud-access-service.cjs').setLicenseDecorator(licenseClient.decorate);const licenseTimer=setInterval(()=>{if(licenseClient.shouldHeartbeat())void licenseClient.check().catch(()=>{});},60000);licenseTimer.unref();collabService=createProjectCollab();setupWorkBuddy();startVideoMonitor();createWindow();app.on('activate',()=>{if(BrowserWindow.getAllWindows().length===0)createWindow()})}).catch(error=>{try{appendStartupLog(`ready ${error?.stack||error}`);createWindow()}catch(fallbackError){appendStartupLog(`fallback-window ${fallbackError?.stack||fallbackError}`)}});app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit()});

const quitHandler=createGeminiQuitHandler({
 beforeCleanup:async()=>{
  if(mainWindow&&!mainWindow.isDestroyed())await mainWindow.webContents.executeJavaScript('window.__xingzhouBeforeQuit?.()');
  await require('./state-writer.cjs').flushStateWrites();
  ipcMain.close();
  clearInterval(videoMonitorTimer);videoMonitor?.cancel();libtvSession.abort();
  for(const controller of activeAiRequests.values())controller.abort();
 },
 onSaveError:()=>dialog.showErrorBox('保存未完成','本地保存失败，已取消退出。请检查磁盘空间和权限，保存成功后再退出。'),
 getService:()=>({close:()=>closeDesktopResources({
  like:()=>likeConnector?.stop(),gemini:()=>geminiWebService?.close(),
  chatgpt:()=>chatgptWebService?.close(),winAI:()=>winAiPanel?.close(),workBuddy:()=>workBuddyPanel?.close(),
  storyboard:()=>storyboardBatchHost?.stopAll(),
 },name=>appendStartupLog('退出清理失败：'+name))}),
 finishCriticalCleanup:()=>closeDesktopResources({editing:()=>projectEditing.revoke(true),libtv:()=>libtvService?.close()},name=>appendStartupLog('退出清理失败：'+name)),
 timeoutMs:2000,isUpdating:()=>!!workBuddyPanel?.isUpdating(),quit:()=>app.quit(),
});
app.on('before-quit',quitHandler);
