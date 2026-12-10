const { pathToFileURL } = require('node:url');
const identityChanges = new Set(['auth-login', 'auth-register', 'auth-logout', 'auth-recover']);
const onlineChannels = new Set(['ai-chat', 'test-ai-connection', 'discover-models', 'generation-submit', 'generation-refresh', 'media-generate-image', 'media-generate-video', 'media-retry-image-download', 'collab-generate-asset-image', 'collab-generate-video']);
for(const channel of ['audio-generate','collab-voice-upload','collab-update-voice-slot','collab-validate-voice-audio'])onlineChannels.add(channel);
for(const c of ['storyboard-batch-start','storyboard-batch-list','storyboard-batch-stop','storyboard-batch-resume','collab-delete-media'])onlineChannels.add(c);
onlineChannels.add('project-video-delete');
onlineChannels.add('project-video-share');
onlineChannels.add('project-video-import');
onlineChannels.add('muse-local-connect');
onlineChannels.add('codex-local-catalog');
onlineChannels.add('libtv-test-connection');
for(const c of ['like-status','like-pairing','like-bind','like-open-project'])onlineChannels.add(c);
for(const channel of ['project-video-export','project-video-download-status','project-video-download-clear','project-jianying-draft','production-connect','production-chat','production-audit','production-work','production-archive','production-post'])onlineChannels.add(channel);
const stringChannels = new Set(['app-access-stage','open-external', 'check-update', 'media-import-file', 'media-import-files']);
for(const channel of ['generation-reference-list','generation-reference-cleanup'])onlineChannels.add(channel);
for(const channel of ['libtv-pin','libtv-slot-action','libtv-projects','libtv-create-project','libtv-use-project','libtv-status','libtv-login','libtv-logout','libtv-models','libtv-model-schema','libtv-accounts','libtv-use-account','libtv-cancel-login'])onlineChannels.add(channel);
function trustedPage(url, { entryFile, isDev }) {
  try {
    const actual = new URL(url);actual.hash='';actual.search='';
    if(isDev && actual.origin==='http://127.0.0.1:5173' && actual.pathname==='/')return true;
    return actual.href===pathToFileURL(entryFile).href;
  } catch { return false; }
}
function assertSender(event, win, options) {
  if(!win || win.isDestroyed() || event.sender!==win.webContents || event.senderFrame!==win.webContents.mainFrame || !trustedPage(event.senderFrame?.url,options))throw new Error('只允许行舟主工作区调用此功能');
}
function validatePayload(channel,value) {
  if(value===undefined || value===null)return;
  if(stringChannels.has(channel)){if(typeof value!=='string'||value.length>8192)throw new Error('功能参数格式无效');return;}
  if(channel==='save-director-projects'){if(!Array.isArray(value))throw new Error('导演项目必须是列表');return;}
  if(typeof value!=='object'||Array.isArray(value))throw new Error('功能参数必须是对象');
  if(onlineChannels.has(channel)) {
    for(const key of ['prompt','model','apiKey','endpoint','taskId','id'])if(value[key]!==undefined && (typeof value[key]!=='string'||value[key].length>(key==='prompt'?4*1024*1024:8192)))throw new Error('生成参数格式无效');
    if(value.endpoint){const url=new URL(value.endpoint);if(!['https:','http:'].includes(url.protocol)||url.username||url.password)throw new Error('接口地址格式无效');}
    for(const key of ['messages','references'])if(value[key]!==undefined&&(!Array.isArray(value[key])||value[key].length>(key==='messages'?10000:256)))throw new Error('生成内容列表无效');
    if(value.messages?.some(message=>!message||typeof message!=='object'||!['system','user','assistant','tool','developer'].includes(message.role)))throw new Error('对话消息格式无效');
  }
}
function safeExternalUrl(value) {
  if(typeof value!=='string'||value.length>8192)throw new Error('外部链接无效');
  const url=new URL(value);
  if(!['https:','http:','mailto:'].includes(url.protocol)||url.username||url.password||/[\\\x00-\x1f\x7f]|%0[ad]|%00/i.test(value))throw new Error('不允许打开此链接协议');
  return url.href;
}
function canvasPage(value){try{const url=new URL(value);return url.protocol==='xzapp:'&&url.host==='canvas'&&!url.username&&!url.password&&url.pathname==='/index.html';}catch{return false;}}
function protectWindow(win, { entryFile,isDev,allowUrl,allowFrameUrl,openExternal }) {
  const allowed=allowUrl || (url=>trustedPage(url,{entryFile,isDev}));
  const guard=(event,legacyUrl)=>{if(!allowed(event.url||legacyUrl))event.preventDefault();};
  win.webContents.on('will-navigate',guard);
  win.webContents.on('will-redirect',guard);
  win.webContents.on('will-frame-navigate',(event,legacyUrl,_isInPlace,legacyIsMainFrame)=>{const url=event.url||legacyUrl;const isMainFrame=event.isMainFrame??legacyIsMainFrame;const permitted=allowed(url)||(isMainFrame===false&&allowFrameUrl?.(url));if(!permitted)event.preventDefault();});
  win.webContents.setWindowOpenHandler(details=>{const {url}=details;try{const safe=safeExternalUrl(url);Promise.resolve(openExternal?.(safe)).catch(()=>{});}catch{}return {action:'deny'};});
  win.webContents.on('will-attach-webview',event=>event.preventDefault());
}
function ipcFailure(error){
 const status=[error?.status,error?.httpStatus].find(status=>Number.isInteger(status)&&status>=400&&status<=599);
 const code=typeof error?.code==='string'&&/^[a-z0-9_:-]{1,100}$/i.test(error.code)?error.code:undefined;
 const category=error?.beforeSubmission===true?'before-submission'
  :error?.category==='unconfirmed'?'unconfirmed'
  :error?.name==='AbortError'?'cancelled'
  :status>=400&&status<500&&![408,429].includes(status)?'rejected'
  :error?.category==='unavailable'||[408,429,502,503,504].includes(status)?'unavailable':'failed';
 return {__xingzhouIpcFailure:true,message:String(error?.message||'操作未完成').slice(0,2000),category,
  ...(status?{status,httpStatus:status}:{}),...(code?{code}:{}),
  ...(error?.beforeSubmission===true?{beforeSubmission:true}:{}),
  ...(typeof error?.generationJobId==='string'&&/^[a-f\d-]{36}$/i.test(error.generationJobId)?{generationJobId:error.generationJobId}:{})};
}
const identitySources={
 'auth-login':'主动登录','auth-register':'主动注册','auth-logout':'主动退出','auth-recover':'主动找回账号',
 'session-revoked':'云端会话已吊销','account-disabled':'云端账号已停用或封禁',
};
function accountChanged(source,stopped=false){
 const message=stopped?'登录状态已变化，任务已停止':'登录状态已变化，请重新操作';
 return Object.assign(new Error(identitySources[source]?`${message}（${identitySources[source]}）`:message),{status:401,code:'ACCOUNT_CHANGED'});
}
function createSecureIpc({ ipcMain,getWindow,entryFile,isDev,getAccessService,getLicenseClient=()=>null,getLocalAccount=async()=>null,onIdentityChange=()=>{},isStorageLocked=()=>false,structuredErrors=()=>false,onFailure=()=>{} }) {
  let epoch=0,transitions=0,onlineWork=0,closing=false,lastIdentitySource;
  const active=new Set();
  const cancelActive=reason=>{epoch++;for(const controller of active)controller.abort(reason);};
  const invalidate=source=>{
    lastIdentitySource=source;
    cancelActive(accountChanged(source,true));
    onIdentityChange(source);
  };
  return {
    invalidate,
    close(){closing=true;cancelActive();},
    hasActiveOnlineWork:()=>onlineWork>0,
    handle(channel,handler,{capture}={}){
      // Every bridge handler gets provenance validation, including local saves and login.
      ipcMain.handle(channel,async(event,...args)=>{
        assertSender(event,getWindow(),{entryFile,isDev});validatePayload(channel,args[0]);
        if(closing)throw Error('软件正在退出');
        const changingIdentity=identityChanges.has(channel);
        if(changingIdentity){transitions++;invalidate(channel);}
        const expected=epoch;let controller;
        const online=onlineChannels.has(channel);
        if(online&&isStorageLocked())throw new Error('资料目录正在迁移，请完成后再生成');
        if(online)onlineWork++;
        try {
          capture?.(event,args[0]);
          const license=getLicenseClient();if(license?.needsLicense(channel))await license.requireActive();
          if(onlineChannels.has(channel)) {
            if(transitions)throw new Error('账号正在切换，请稍后使用联网生成');
            const service=getAccessService(),token=service?.token();
            if(!token)throw Object.assign(new Error('请先登录有效账号，再使用联网生成'),{status:401});
            const assertIdentity=()=>{if(expected!==epoch||service.token()!==token)throw accountChanged(lastIdentitySource);};
            assertIdentity();
            const local=await getLocalAccount(channel,args[0]);
            assertIdentity();
            const account=local||await service.session();
            assertIdentity();
            if(!account?.id || account.banned===true)throw Object.assign(new Error('请先登录有效账号，再使用联网生成'),{status:401});
            assertSender(event,getWindow(),{entryFile,isDev});
            controller=new AbortController();active.add(controller);event.securitySignal=controller.signal;
          }
          const result=await handler(event,...args);
          if(controller && expected!==epoch)throw controller.signal.reason||accountChanged(lastIdentitySource,true);
          return result;
        } catch(error) {
          if(online&&expected!==epoch)error=controller?.signal.reason?.code==='ACCOUNT_CHANGED'
           ?controller.signal.reason:accountChanged(lastIdentitySource,Boolean(controller));
          try { onFailure(channel,args[0],error); } catch {}
          if(structuredErrors(channel))return ipcFailure(error);
          throw error;
        } finally {if(online)onlineWork--;if(controller)active.delete(controller);if(changingIdentity)transitions--;}
      });
    },
  };
}
module.exports={createSecureIpc,assertSender,trustedPage,validatePayload,safeExternalUrl,protectWindow,canvasPage,ipcFailure};
