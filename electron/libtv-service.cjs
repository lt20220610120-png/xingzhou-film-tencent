const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawn,execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {setTimeout:delay}=require('node:timers/promises');
const {createLibTVNetwork,acceptsHost,untilAbort,normalizeLibTVNetworkOptions}=require('./libtv-network.cjs');
const {failure:networkFailure,codeFromCLI}=require('./libtv-network-error.cjs');
const {writeJsonAtomic}=require('./atomic-json.cjs');
const {downloadResult,downloadDiagnostic}=require('./libtv-download.cjs');
const {createLibTVReferenceCache,createSharedReferenceUploads,referenceKey,responseNodeId,referenceNodeState}=require('./libtv-reference-cache.cjs');
const {createReferenceStaging}=require('./libtv-reference-staging.cjs');
const {createLibTVUploadScheduler,createLibTVUploadDeadline,uploadPreparationBudget,UPLOAD_PREPARATION_MAX_MS,UPLOAD_MAX_FILE_BYTES}=require('./libtv-upload-scheduler.cjs');
const {createLibTVUploadDiagnostics,uploadErrorCode}=require('./libtv-upload-diagnostics.cjs');
const PREPARE_RETRY_DELAYS=[1_500,4_000];
const READ_TIMEOUT=45_000,READ_ATTEMPT_TIMEOUT=12_000,REFERENCE_PREFLIGHT_MS=240_000;
const stopped=()=>Error('LibTV 本机连接已停止');
const operationSignal=(lifetime,external)=>external?AbortSignal.any([lifetime,external]):lifetime;
const canRetry=error=>error?.code==='LIBTV_NETWORK'&&(error.retryable??networkFailure(error.networkCode).retryable);
const IDENTITY_TTL=30_000,MODEL_TTL=10*60_000,VERIFIED_NAME_TTL=30*60_000,REFERENCE_CONCURRENCY=2;
const VERSION='1.2.0';
const ZIP_URL=`https://liblibai-web-static.liblib.cloud/cli/${VERSION}/libtv-windows-amd64.zip`;
const ZIP_SHA='01e3bdf36c77d224593eef8fbca822aaa98ad79af0094d81d37f4aabf4b42247';
const EXE_SHA='11aab860442a7f9f8da66732c20fe5d4fddf85af1e93a047db1c2249b49fa487';
const knownModelNames=new Map([['video:star-video2.5','Seedance 2.5']]);
const record=value=>value&&typeof value==='object'&&!Array.isArray(value);
const asModelText=value=>typeof value==='string'&&!/[\x00-\x1f]/.test(value)&&value.length<=160?value.trim():'';
function displayName(value,key){
 const name=asModelText(value);
 return name===key?'':name;
}
function catalogMatches(raw){
 if(!Array.isArray(raw?.matches)||!raw.matches.length)throw Error('LibTV 模型目录为空或返回格式异常，请重试');
 const models=new Map();
 for(const entry of raw.matches){
  const key=asModelText(entry?.modelKey),name=displayName(entry?.modelName,key);
  if(!key||key.startsWith('-')||!name||models.has(key)&&models.get(key).modelName!==name)throw Error('LibTV 模型目录返回格式异常，请重试');
  models.set(key,{modelKey:key,modelName:name});
 }
 return [...models.values()];
}
// The pinned CLI 1.2.0 returns these built-in catalogs with exit code 0
// when its online config is unavailable. Fingerprint full IDs and names
// so a smaller, genuinely changed online catalog can still be accepted.
const builtinCatalogDigests={
 image:'5671fd739671f807658bb2b1177c30c989b38910eabc63ec1fb3d861d7213d43',
 video:'b65f396547d4ff82bf4aef103bcafdd8f868edf55bc1f72b763079efbce97dd1',
};
function verifyOnlineCatalog(raw,kind){
 const rows=catalogMatches(raw);
 const entries=rows.map(({modelKey,modelName})=>[modelKey,modelName]).sort();
 if(builtinCatalogDigests[kind]===digest(JSON.stringify(entries))){
  throw Object.assign(networkFailure('FETCH_FAILED'),{catalogFallback:true});
 }
}
const networkStage=(args)=>{
 if(args[0]==='upload')return '上传参考素材';
 if(args[0]==='download')return '下载生成结果';
 if(args[0]==='node'&&args.includes('--run'))return '提交生成';
 if(args[0]==='node'&&args[1]==='create')return '创建画布节点';
 return {account:'读取账号',model:'读取模型',project:'读取或建立画布',node:'读取画布节点',login:'连接账号'}[args[0]]||'连接官方服务';
};
function parseCLIJSON(text){
 if(text&&typeof text==='object')return text;
 const lines=String(text||'').trim().split(/\r?\n/).filter(Boolean);
 try{return JSON.parse(String(text));}catch{}
 for(let i=lines.length-1;i>=0;i--)try{return JSON.parse(lines[i]);}catch{}
 throw Error('LibTV 未返回可识别的结果，请查看对应官方画布');
}
function loginURL(text){
 for(const match of String(text).matchAll(/https:\/\/[^\s<>"']+/g))try{
  const u=new URL(match[0]),callback=new URL(u.searchParams.get('callback_url'));
  if(u.origin==='https://www.liblib.tv'&&u.pathname==='/zh'&&u.searchParams.size===1&&!u.hash&&!u.username&&!u.password&&!callback.search&&!callback.hash&&callback.protocol==='http:'&&callback.hostname==='127.0.0.1'&&callback.port&&callback.pathname==='/callback'&&!callback.username&&!callback.password)return u.href;
 }catch{}
 return null;
}
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function libtvNodes(raw,nodeId){
 const candidates=Array.isArray(raw)?raw:raw?.matches||raw?.nodes||raw?.data?.nodes||[raw?.node||raw];
 return candidates.filter(row=>!nodeId||row?.nodeKey===nodeId||row?.id===nodeId||candidates.length===1&&!row?.nodeKey&&!row?.id);
}
function libtvResultURLs(raw,nodeId){
 const urls=new Set();
 for(const node of libtvNodes(raw,nodeId)){
  const data=node?.data||node;
  for(const item of [node,data,...(Array.isArray(data?.results)?data.results:[])]){
   for(const value of [item?.url,item?.urls,item?.resultUrls])for(const url of Array.isArray(value)?value:[value]){
    if(typeof url==='string'&&/^https:\/\//i.test(url))urls.add(url);
   }
  }
 }
 return [...urls];
}
const {sha256File}=require('./file-digest.cjs');
async function installBinary(root,fetchFn=fetch,external){
 const tools=path.join(root,'tools'),dest=path.join(tools,VERSION,'libtv.exe');
 const signal=operationSignal(AbortSignal.timeout(180000),external);
 try{if(await sha256File(dest,{signal})===EXE_SHA)return dest;}catch(error){if(error.code!=='ENOENT')throw error;}
 if(process.platform!=='win32'||process.arch!=='x64')throw Error('当前 LibTV 连接器支持 Windows x64');
 await fs.promises.mkdir(tools,{recursive:true});
 const actualTools=await fs.promises.realpath(tools),stage=await fs.promises.mkdtemp(path.join(actualTools,'install-'));
 const zip=path.join(stage,'official.zip'),temporary=dest+'.'+crypto.randomUUID()+'.tmp';
 try{
  const response=await fetchFn(ZIP_URL,{redirect:'error',signal});
  if(!response.ok||!response.body)throw Error('LibTV 官方连接器下载失败，请检查网络后重试');
  const {Readable,Transform}=require('node:stream'),{pipeline}=require('node:stream/promises');
  const hash=crypto.createHash('sha256');let size=0;
  await pipeline(Readable.fromWeb(response.body),new Transform({transform(chunk,encoding,done){
   size+=chunk.length;if(size>100*1024*1024)return done(Error('LibTV 官方连接器校验失败，未安装或执行'));
   hash.update(chunk);done(null,chunk);
  }}),fs.createWriteStream(zip,{flags:'wx'}),{signal});
  if(hash.digest('hex')!==ZIP_SHA)throw Error('LibTV 官方连接器校验失败，未安装或执行');
  const powershell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
   await promisify(execFile)(powershell,['-NoProfile','-NonInteractive','-Command','Expand-Archive -LiteralPath $env:XZ_LIBTV_ZIP -DestinationPath $env:XZ_LIBTV_STAGE -Force'],{windowsHide:true,env:{...process.env,XZ_LIBTV_ZIP:zip,XZ_LIBTV_STAGE:stage},timeout:120000,signal});
  const extracted=path.join(stage,'libtv-win-x64','libtv.exe');
   if(await sha256File(extracted,{signal})!==EXE_SHA)throw Error('LibTV 程序校验失败，未执行');
  await fs.promises.mkdir(path.dirname(dest),{recursive:true});
  await fs.promises.copyFile(extracted,temporary,fs.constants.COPYFILE_EXCL);
  await require('./atomic-json.cjs').renameWithRetry(temporary,dest);
  return dest;
 }finally{
  await fs.promises.rm(temporary,{force:true}).catch(()=>{});
  if(require('./workspace-file.cjs').isChildPath(actualTools,stage))await fs.promises.rm(stage,{recursive:true,force:true}).catch(()=>{});
 }
}
function cliFailure(text, operation){
 if(operation==='download'){const diagnostic=downloadDiagnostic(text);if(diagnostic)return diagnostic;}
 if(operation==='upload'&&/\bENOENT\b|no such file or directory|找不到.*文件/i.test(text))return Error('参考文件已移动或当前电脑无法读取，请从项目素材重新载入');
 const code=codeFromCLI(text);
 if(code!=='HTTP_429'&&operation==='node'&&require('./libtv-slot-store.cjs').isInsufficient(text))return Object.assign(Error('LibTV 当前空间积分不足'),{code:'LIBTV_QUOTA'});
 const authStatus=code==='HTTP_401'||code==='HTTP_403';
 if(authStatus||/unauthorized|未登录|登录.*失效/i.test(text))return Object.assign(Error('LibTV 登录失效或账号无权限，请重新连接'),{code:'LIBTV_AUTH'});
 if(code){
  const candidate=/\b(?:host|hostname)\s*:\s*['"]([a-z0-9.-]+)['"]/i.exec(text)?.[1]||/attempted address(?:es)?:\s*([a-z0-9.-]+)(?::443|,|\s|\))/i.exec(text)?.[1];
  return networkFailure(code,{host:candidate&&acceptsHost(candidate)?candidate:''});
 }
 return Error(/schema|parameter|参数|model|模型/i.test(text)?'LibTV 拒绝了模型参数，请刷新模型与参数后核对':'LibTV 命令未完成，请检查网络、账号或原画布任务');
}
function spawnCLI(binary,args,{configDir,cwd,cacheDir,authToken,onStderr,beforeRun,signal,children,networkEnv={}}){
 if(args.join(' ').length>28000)throw Error('LibTV 本机命令长度超限，请缩短当前镜头提示词或参考路径');
 const env={...process.env,...networkEnv};for(const key of Object.keys(env))if(env[key]==null)delete env[key];for(const k of Object.keys(env))if(/^LIBTV_/i.test(k))delete env[k];env.LIBTV_CONFIG_DIR=configDir;env.LIBTV_DISABLE_REPORT='1';if(authToken)env.LIBTV_TOKEN=authToken;
 if(cacheDir){fs.mkdirSync(cacheDir,{recursive:true});env.TEMP=env.TMP=env.TMPDIR=cacheDir;}
 for(const k of ['LIBTV_LOGIN_WEB_URL','LIBTV_LOGIN_WEB_PATH','LIBTV_ACCESS_KEY','LIBLIB_ACCESS_KEY','LIBLIB_SECRET_KEY','NODE_OPTIONS'])delete env[k];
 return new Promise((resolve,reject)=>{
  signal?.throwIfAborted();
  beforeRun?.();
  const child=spawn(binary,args,{cwd,env,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']});children.add(child);
  child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
  let stdout='',errorText='',oversize=false;const abort=()=>child.kill();
  if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
  child.stdout.on('data',b=>{stdout+=b.toString('utf8');if(stdout.length>32*1024*1024){oversize=true;child.kill();}});
  child.stderr.on('data',b=>{const chunk=b.toString('utf8');errorText=(errorText+chunk).slice(-16000);onStderr?.(chunk);});
  child.on('error',error=>{
   if(['EAGAIN','EBUSY'].includes(error.code)){
    return reject(Object.assign(networkFailure('FETCH_FAILED'),{launchNotSent:args.includes('--run')}));
   }
   reject(Error('LibTV 连接器无法启动，请重新安装连接器'));
  });
  child.on('close',code=>{children.delete(child);signal?.removeEventListener('abort',abort);
   if(signal?.aborted)return reject(Error('本地等待已停止，官方任务可能仍在运行；请查询原画布，不要重复生成'));
   if(oversize)return reject(Error('LibTV 原画布节点响应超过读取大小限制'));
   if(code!==0){try{const terminal=parseCLIJSON(stdout);if(args.includes('--run')&&[3,4].includes(Number(terminal.status)))return resolve(terminal);if(args[0]==='node'&&args.length===4&&args[2]==='-p'&&referenceNodeState(terminal,args[3],args[1])==='missing')return resolve(terminal);}catch{}const error=cliFailure(errorText,args[0]);
    // The pinned CLI emits this line in its load step, before its paid submit.
    if(args.includes('--run')&&/(?:^|\n)拉取画布失败(?:[\s：:[［]|$)/.test(errorText))error.launchNotSent=true;
    return reject(error);}
   if(args[0]==='download')return resolve({ok:true});
   try{resolve(parseCLIJSON(stdout));}catch{if(args[0]==='login'||args[0]==='logout')resolve({ok:true});else reject(Error('LibTV 返回格式暂无法识别，请查看官方画布'));}
  });
 });
}
function audioExtension(bytes, ref, mime=''){
 if(bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WAVE')return 'wav';
 if(bytes.subarray(0,3).toString()==='ID3')return 'mp3';
 if(bytes.subarray(0,4).toString()==='OggS')return 'ogg';
 if(bytes.subarray(0,4).toString()==='fLaC')return 'flac';
 if(bytes.subarray(4,8).toString()==='ftyp')return 'm4a';
 const ext=({'audio/wav':'wav','audio/x-wav':'wav','audio/mpeg':'mp3','audio/mp4':'m4a',
  'audio/aac':'aac','audio/ogg':'ogg','audio/flac':'flac'})[mime||ref.mime];
 const filename=String(ref.filename||ref.url||'').split(/[?#]/,1)[0];
 return ext||/\.(wav|mp3|m4a|aac|ogg|flac)$/i.exec(filename)?.[1]?.toLowerCase();
}
function referenceError(alias,error){
 const code=uploadErrorCode(error?.networkCode||error?.code);
 const suffix=Number.isSafeInteger(error?.uploadBytes)?' 本次待传 '+(error.uploadBytes/1048576).toFixed(2)+' MiB。':'';
 const elapsed=Number.isSafeInteger(error?.uploadElapsedMs)?' 已等待 '+Math.ceil(error.uploadElapsedMs/1000)+' 秒。':'';
 const attempts=error?.uploadAttempt>1?'（已尝试 '+error.uploadAttempt+' 次）':'';
 const messages={
  LIBTV_AUTH:'LibTV 登录失效或账号无权限，请重新连接',
  REFERENCE_UNREADABLE:'当前电脑没有可读取的素材，请在原电脑同步项目文件或重新选择原文件',
  REFERENCE_INVALID_IMAGE:'参考图片内容无效或不完整，请重新选择原图',
  UPLOAD_FILE_TOO_LARGE:'参考素材体量超过单素材上传预算 '+(UPLOAD_MAX_FILE_BYTES/1048576).toFixed(1)+' MiB。',
  LIBTV_UPLOAD_LIMIT:'本机临时素材已达容量上限，请等待其他上传后重试',
  UPLOAD_RESULT_UNKNOWN:'参考上传结果未知，请核对原画布',
  UPLOAD_RECEIPT_UNKNOWN:'无法确认原参考节点，已保留上传记录，请核对原画布',
 };
 const safeNetwork=error?.networkCode&&uploadErrorCode(error.networkCode)?'上传参考素材时失败：'+networkFailure(error.networkCode).message:'';
 const detail=safeNetwork||messages[code]||(error?.message===stopped().message?stopped().message:'无法读取或确认素材，请检查连接后重试');
 return Object.assign(Error(alias+' 准备失败，未提交生成。'+detail+attempts+suffix+elapsed),{
  beforeSubmission:true,...(error?.networkCode?{code:'LIBTV_NETWORK',networkCode:error.networkCode}:{}),
  ...(code?{uploadErrorCode:code}:{}),
 });
}
function createReferenceScheduler(){
 let active=0;
 const waiting=new Set();
 function advance(){
  while(active<REFERENCE_CONCURRENCY&&waiting.size){
   const next=waiting.values().next().value;
   waiting.delete(next);active++;next();
  }
 }
 return async (signal,work)=>{
  signal.throwIfAborted();
  await new Promise((resolve,reject)=>{
   const admit=()=>{signal.removeEventListener('abort',abort);resolve();};
   const abort=()=>{waiting.delete(admit);reject(signal.reason);};
   waiting.add(admit);signal.addEventListener('abort',abort,{once:true});advance();
  });
  try{signal.throwIfAborted();return await work();}
  finally{active--;advance();}
 };
}
async function processReferencePhase(entries,signal,abort,withReferenceSlot,work){
 let next=0,firstError;
 const stop=(item,error)=>{
  if(!firstError){firstError=referenceError(item.alias,signal.aborted?stopped():error);abort.abort(firstError);}
 };
 async function worker(){
  while(!signal.aborted&&next<entries.length){
   const item=entries[next++];
   try{await withReferenceSlot(signal,async()=>{
    try{await work(item);}catch(error){stop(item,error);}
   });}catch(error){stop(item,error);}
  }
 }
 await Promise.all(Array.from({length:Math.min(REFERENCE_CONCURRENCY,entries.length)},worker));
 if(firstError)throw firstError;
 if(signal.aborted)throw stopped();
}
function createLibTVService({root,safeStorage,runCLI,commandSpacing=runCLI?0:140,ensureBinary,openExternal,fetchFn=fetch,readReference,network,clock=Date.now,onCredentialError=()=>{},
  loginTimeout=180_000,readAttemptTimeout=READ_ATTEMPT_TIMEOUT,queryAttemptTimeout=60_000,downloadAttemptTimeout=120_000,validateDownloadMedia,
 retryDelays=PREPARE_RETRY_DELAYS,resultRetryDelays=runCLI?retryDelays:[2500,6000,12000,20000,30000],
 uploadClock={},uploadRetryDelays,prepareReferenceImage,readReferenceUploadPreferences,reuseAcrossShots=false}={}){
 const networkSettingsFile=path.join(root,'network-settings.json');
 let settings={mode:'system',proxyUrl:''};
 try{settings=normalizeLibTVNetworkOptions(JSON.parse(fs.readFileSync(networkSettingsFile,'utf8')));}catch{}
 const createTransport=()=>createLibTVNetwork({getSettings:()=>settings});
 let transport=network||(runCLI?null:createTransport()),lifetime=new AbortController(),settingsWrite=Promise.resolve(),changingNetwork=false;
 const diagnostics=new Map();
 const uploadScheduler=createLibTVUploadScheduler({...uploadClock,retryDelays:uploadRetryDelays,spacingMs:0});
 const referenceCache=createLibTVReferenceCache(path.join(root,'reference-index'));
 const sharedUploads=createSharedReferenceUploads(path.join(root,'reference-transfers'));
 const uploadDiagnostics=createLibTVUploadDiagnostics(path.join(root,'upload-diagnostics'));
 const stageReference=createReferenceStaging({readReference,prepareReferenceImage,audioExtension});
 const reservedNodes=new Set();
 const children=new Set(),preparations=new Set(),withReferenceSlot=createReferenceScheduler(),withMetadataSlot=createReferenceScheduler();let installer;
 async function binary(signal){
  if(ensureBinary)return untilAbort(ensureBinary(),signal);
  if(!installer){
   const entry={controller:new AbortController(),users:0,done:false};
   const requestedRoute=settings;
   entry.work=installBinary(root,(url,options)=>fetchFn(url,options,requestedRoute),entry.controller.signal).then(file=>{entry.done=true;return file;},error=>{
    if(installer===entry)installer=null;
    throw error;
   });
   installer=entry;
  }
  const entry=installer;entry.users++;
  try{return await untilAbort(entry.work,signal);}finally{
   if(!--entry.users&&!entry.done&&installer===entry){installer=null;entry.controller.abort(stopped());}
  }
 }
 const credentialFailure=error=>{try{onCredentialError(error);}catch{}};
 const vault=require('./libtv-slot-store.cjs').createSlotStore(root,safeStorage,credentialFailure);
 const {ownerKey,session,seal,unseal}=vault,sessions=vault.contexts;
 const authorizations=new Map();
 const issuedLoginPorts=path.join(root,'authorization-ports.json');
 function reserveCallback(url){
  // 1.2.0 identifies its callback by an ephemeral port and a fixed /callback path.
  // Never give a second authorization the endpoint of a previously displayed link.
  const port=new URL(new URL(url).searchParams.get('callback_url')).port;
  const used=fs.existsSync(issuedLoginPorts)?JSON.parse(fs.readFileSync(issuedLoginPorts,'utf8')):[];
  if(used.includes(port))return false;
  used.push(port);require('./atomic-json.cjs').atomicWriteSync(issuedLoginPorts,JSON.stringify(used));return true;
 }
 function clearMetadata(scope,prefix='',completedOnly=false){
  for(const [key,entry] of scope.metadata||[]){
   if(key.startsWith(prefix)&&(!completedOnly||entry.expiresAt!==null&&!entry.borrowers)){scope.metadata.delete(key);entry.controller.abort(stopped());}
  }
 }
 async function metadataRead(scope,key,ttl,external,read){
  const signal=operationSignal(lifetime.signal,external);
  signal.throwIfAborted();
  const entries=scope.metadata??=new Map();
  let entry=entries.get(key);
  if(!entry||(entry.expiresAt!==null&&clock()>=entry.expiresAt)){
   const controller=new AbortController();
   entry={controller,expiresAt:null,borrowers:0};
   const pending=entry,readSignal=operationSignal(lifetime.signal,controller.signal);
   entry.work=Promise.resolve().then(()=>read(readSignal)).then(value=>{
    readSignal.throwIfAborted();
    pending.expiresAt=clock()+(typeof ttl==='function'?ttl(value):ttl);
    return value;
   }).catch(error=>{
    if(entries.get(key)===pending)entries.delete(key);
    throw error;
   });
   entries.set(key,entry);
  }
  entry.borrowers++;
  try{
   const value=await untilAbort(entry.work,signal);
   entry.controller.signal.throwIfAborted();
   return value;
  }finally{
   if(!--entry.borrowers&&entry.expiresAt===null&&entries.get(key)===entry){
    entries.delete(key);entry.controller.abort(stopped());
   }
  }
 }
 const commandGate=require('./libtv-command-gate.cjs').createLibTVCommandGate({spacing:commandSpacing});
 const launches=new Set();
 function launchKey(scope,task){
  return JSON.stringify([scope.key,scope.slotId,task.libtvIdentity,task.libtvProjectId,task.libtvNodeId,task.id,task.libtvLaunchAttemptId]);
 }
 function gatedCommand(id,args,options){
  const action=args.includes('--run')?'launch':args[0]==='upload'?'upload':args[0]==='download'?'transfer':options.verifyLaunch?'verify':'read';
  return commandGate.run(action,options.launchKey,options.signal,()=>commandOnce(id,args,options));
 }
 function refreshMetadata(id,signal,read){
  const scope=session(id);
  if(changingNetwork||scope.pendingLogin||scope.switching)throw Error('LibTV 账号或网络模式正在切换，请稍后重试');
  if(!scope.refreshes){
   // Existing readers can finish, but fresh readers cannot join or repopulate their old cache.
   scope.metadata=new Map();
   transport?.invalidate?.();
  }
  scope.refreshes=(scope.refreshes||0)+1;
  return Promise.resolve().then(()=>read(operationSignal(lifetime.signal,signal))).finally(()=>{scope.refreshes--;});
 }
 async function command(id,args,options={}){
  const signal=operationSignal(lifetime.signal,options.signal),request={...options,signal};
  const readOnly=args[0]==='model'||args[0]==='account'&&['info','list'].includes(args[1])||args[0]==='node'&&args.length===4&&args[2]==='-p';
  request.allowFallback=readOnly||args[0]==='download'||['node','project'].includes(args[0])&&args[1]==='create';
  if(!readOnly)return gatedCommand(id,args,request);
  const readMetadata=['model','account'].includes(args[0]);
  const run=()=>retryCommand(id,args,request,signal);
  return readMetadata?withMetadataSlot(signal,run):run();
 }
 async function retryCommand(id,args,request,signal){
  request.executable=await binary(signal);
  const largeCanvasRead=args[0]==='node';
  const deadline=AbortSignal.timeout(largeCanvasRead?180_000:READ_TIMEOUT);
  const budget=operationSignal(signal,deadline);
  try{
   for(let attempt=0;;attempt++){
    const perAttempt=AbortSignal.timeout(largeCanvasRead?queryAttemptTimeout:readAttemptTimeout);
    const attemptOptions={...request,signal:operationSignal(budget,perAttempt),attemptDeadline:perAttempt};
    try{return await gatedCommand(id,args,attemptOptions);}
    catch(error){
     if(budget.aborted||!canRetry(error))throw error;
     if(attempt===retryDelays.length){
      error.message+='（已尝试 '+(attempt+1)+' 次）';
      throw error;
     }
     request.retryRoute=error.routeHint;
     await delay(retryDelays[attempt],undefined,{signal:budget});
    }
   }
  }catch(error){
   if(signal.aborted)throw stopped();
   if(deadline.aborted){
    const timeout=networkFailure('ETIMEDOUT');
    timeout.message=networkStage(args)+'时失败：'+timeout.message;
    throw timeout;
   }
   throw error;
  }
 }
 async function commandOnce(id,args,options){
  const {signal,retryRoute}=options;
  if(signal.aborted)throw stopped();
  const s=session(id),upload=args[0]==='upload';
  const readsCatalog=args[0]==='model'&&args[1]==='search';
  let route,leased=false,channel,catalogCache;
  try{
    const exe=options.executable||await binary(signal);
    if(!runCLI&&!transport)transport=createTransport();
   channel=transport;
    route=await channel?.environment({upload,signal,retryRoute,allowFallback:options.allowFallback});
   if(signal.aborted)throw stopped();
   const cwd=path.join(s.dir,'work');fs.mkdirSync(cwd,{recursive:true});
   // A new process still reuses its disk catalog for five minutes. Give each
   // directory read (including retries) a separate temporary cache.
   if(readsCatalog)catalogCache=await fs.promises.mkdtemp(path.join(s.dir,'catalog-read-'));
   const cacheDir=catalogCache||path.join(s.dir,'cache',vault.rowFor(s)?.identity||'authorization');
   // Keep credentials sealed while proxy and TLS probes are pending.
   const authToken=args[0]==='download'?vault.downloadToken(s):null;
   const configDir=authToken?path.join(s.dir,'token-read'):s.dir;
   if(authToken)fs.mkdirSync(configDir,{recursive:true});else{
    unseal(s);if(!s.leases)s.idle=new Promise(resolve=>{s.resolveIdle=resolve;});
    s.leases++;leased=true;
   }
    if(signal.aborted)throw stopped();
   await options.beforeRunCheck?.();
   if(signal.aborted)throw stopped();
   if(runCLI)options.beforeRun?.();
   const result=await (runCLI?untilAbort(runCLI(args,{...options,configDir,cwd,authToken,cacheDir}),signal):spawnCLI(exe,args,{...options,configDir,cwd,authToken,cacheDir,children,networkEnv:route?.env}));
   if(signal.aborted)throw stopped();
   if(args[0]==='download')return {ok:true};
   const parsed=parseCLIJSON(result);
   if(readsCatalog)verifyOnlineCatalog(parsed,args[3]);
   return parsed;
  }catch(reason){
   if(signal.aborted&&!options.attemptDeadline?.aborted)throw args.includes('--run')?Error('LibTV 本地等待已停止，请查询原画布，不要重复生成'):stopped();
   const error=options.attemptDeadline?.aborted
    ? route?.timeoutFailure?.()||networkFailure('ETIMEDOUT')
    : route?.diagnose?.(reason)||reason;
   if(reason?.launchNotSent)error.launchNotSent=true;
   if(error?.code==='LIBTV_AUTH'){clearMetadata(s);s.verifiedNames?.clear();}
   if(error?.code==='LIBTV_NETWORK'){
    if(error.retryable===undefined)error.retryable=canRetry(error);
    if(!upload||canRetry(error))channel?.invalidate?.(error.routeHint);
    error.message=reason?.catalogFallback?'LibTV 官网模型目录暂未返回，连接器只返回了内置备用目录。':reason?.membershipCheck?reason.message:networkStage(args)+'时失败：'+error.message;
   }
   throw error;
  }finally{
    if(route?.routeReport)options.onRoute?.(route.routeReport());
   route?.dispose?.();
   if(leased&&!--s.leases){try{seal(s);}catch(error){credentialFailure(error);}finally{s.resolveIdle();s.resolveIdle=null;}}
   if(catalogCache)await fs.promises.rm(catalogCache,{recursive:true,force:true}).catch(()=>{});
  }
 }
 const hasCredential=s=>fs.existsSync(path.join(s.dir,'credentials.enc'))||fs.existsSync(path.join(s.dir,'credentials.json'));
 async function readIdentity(id,signal,onRoute){
  const data=await command(id,['account','info'],{signal,onRoute});
  const user=data?.user||{},account=data?.activeAccount||{};
  const validId=value=>typeof value==='string'&&value.trim().length>0&&value.length<=256||Number.isSafeInteger(value)&&value>=0;
  if(!validId(user.uuid||user.id))throw Error('LibTV 登录信息无法确认，请重新连接');
  if(!validId(account.accountId))throw Error('LibTV 未返回有效账号空间，请刷新账号后重试');
  const s=session(id),info={loggedIn:true,ownerKey:s.key,userKey:digest(String(user.uuid||user.id)),userName:String(user.nickname||'LibTV 用户').slice(0,80).replace(/(1\d{2})\d{4}(\d{4})/g,'$1****$2'),accountName:String(account.accountName||'个人空间').slice(0,100),accountId:String(account.accountId??''),identity:digest(JSON.stringify([user.uuid||user.id,account.accountId,data.teamId??0])),version:VERSION};
  // 1.2.0 passes through activeAccount. An explicit remaining-credit amount is the only admissible balance.
  const balance=account.remainingCredits??account.availableCredits??account.creditBalance;
  if(typeof balance==='number'&&Number.isFinite(balance)&&balance>=0)info.balance=balance;
  s.singlePersonal=data.accountsCount===1&&Number(data.teamId)===0&&data.teamId!=null;
  vault.remember(s,info);return info;
 }
 function identity(id,signal,onRoute){
  if(onRoute)return readIdentity(id,signal,onRoute);
  return metadataRead(session(id),'identity',IDENTITY_TTL,signal,readSignal=>readIdentity(id,readSignal));
 }
 async function authorizeTask(id,task,signal){if(task.libtvOwnerKey!==ownerKey(id))throw Error('此任务属于其他账号或空间，请连接原 LibTV 账号/空间恢复');const info=await identity(id,signal);if(task.libtvIdentity!==info.identity)throw Error('此任务属于其他账号或空间，请连接原 LibTV 账号/空间恢复');return info;}
 function modelDirectory(id,info,kind,signal){
  const scope=session(id);
  return metadataRead(scope,'names:'+info.identity+':'+kind,MODEL_TTL,signal,async readSignal=>{
   const found=await command(id,['model','search','--type',kind],{signal:readSignal});
   readSignal.throwIfAborted();
   const rows=catalogMatches(found),verified=scope.verifiedNames??=new Map(),now=clock();
   for(const [key,value] of verified)if(value.expiresAt<=now)verified.delete(key);
   for(const row of rows)verified.set(info.identity+':'+kind+':'+row.modelKey,{name:row.modelName,expiresAt:now+VERIFIED_NAME_TTL});
   return rows;
  });
 }
 async function schema(id,model,kind,signal,account,refreshDirectory=false){
  if(typeof model!=='string'||!model.trim()||model.startsWith('-'))throw Error('LibTV 模型编号无效');
  const info=account||await identity(id,signal);
  const scope=session(id);
  const {value}=await metadataRead(scope,'schema:'+info.identity+':'+kind+':'+model,row=>row.fallback?0:MODEL_TTL,signal,async readSignal=>{
   const raw=await command(id,['model',model],{signal:readSignal}),resolvedKind=kind||raw?.modality;
   const key=asModelText(raw?.modelKey||raw?.id);
   if(key!==model||!record(raw?.schema?.properties)||!['image','video'].includes(resolvedKind)||raw.modality&&raw.modality!==resolvedKind){
    throw Error('LibTV 模型参数无法确认，请刷新模型与参数');
   }
   const {min,max,step=1}=raw.schema.properties.duration||{};
   if((min!==undefined||max!==undefined)&&(![min,max,step].every(Number.isFinite)||min<=0||max<min||max>3600||step<=0||(max-min)/step>3600)){
    throw Error('LibTV 模型时长格式异常，请刷新模型与参数');
   }
   let name=displayName(raw.modelName,key)||displayName(raw.schema.metadata?.modelName,key)||displayName(raw.metadata?.modelName,key),fallback=false;
   if(!name||refreshDirectory){
    let directoryError;
    try{
     const current=(await modelDirectory(id,info,resolvedKind,readSignal)).find(row=>row.modelKey===key)?.modelName;
     name=current||name;
    }
    catch(error){if(readSignal.aborted||error.code==='LIBTV_AUTH'||error.retryable===false)throw error;directoryError=error;}
    if(!name){
     const previous=scope.verifiedNames?.get(info.identity+':'+resolvedKind+':'+key);
     name=(previous?.expiresAt>clock()?previous.name:null)||knownModelNames.get(resolvedKind+':'+key);
     if(!name)throw Error('LibTV 模型名称无法确认'+(directoryError?'：'+directoryError.message:'，请刷新模型与参数')+'，未提交生成');
     fallback=true;
     clearMetadata(scope,'names:'+info.identity+':'+resolvedKind,true);
    }
   }
   const core=await import('../core/libtv.js');return {value:core.libtvModel({...raw,modelKey:key,modelName:name},resolvedKind),fallback};
  });
  return value;
 }
 async function query(id,task,{signal:external,verifyLaunch=false}={}){const signal=operationSignal(lifetime.signal,external);signal.throwIfAborted();await authorizeTask(id,task,signal);return command(id,['node',task.libtvNodeId,'-p',task.libtvProjectId],{signal,verifyLaunch});}
 function taskUrl(task){return 'https://www.liblib.tv/canvas?projectId='+encodeURIComponent(task.libtvProjectId);}
 function projectState(id,info){
  const file=path.join(session(id).dir,'projects-'+info.identity+'.json');let value={selectedId:'',projects:[]};
  if(fs.existsSync(file)){try{value=JSON.parse(fs.readFileSync(file,'utf8'));if(!Array.isArray(value.projects)||typeof value.selectedId!=='string')throw Error();}catch{throw Error('LibTV 项目记录读取失败，原文件已保留，请先核对本机资料');}}
  return {file,value};
 }
 function saveProjects(file,value){const temporary=file+'.'+crypto.randomUUID()+'.tmp';fs.writeFileSync(temporary,JSON.stringify(value),{mode:0o600});fs.renameSync(temporary,file);}
 const projectResult=raw=>raw.projectMeta?.uuid||raw.projectUuid||raw.uuid||raw.data?.projectMeta?.uuid||raw.data?.projectUuid;
 async function ensureProject(id,info,{name='行舟影视 · 默认项目',signal,force=false}={}){
  const s=session(id),prior=s.projectWriter||Promise.resolve();
  const turn=prior.catch(()=>{});
  const work=turn.then(async()=>{
   signal?.throwIfAborted();
   const {file,value}=projectState(id,info),selected=value.projects.find(p=>p.id===value.selectedId);
   if(!force&&selected)return selected;
   const raw=await command(id,['project','create',name],{signal}),projectId=projectResult(raw);
   if(typeof projectId!=='string'||!projectId)throw Error('LibTV 画布创建未确认，请到官网核对，未提交生成');
   const row={id:projectId,name,createdAt:Date.now(),url:taskUrl({libtvProjectId:projectId})};value.projects.push(row);value.selectedId=row.id;saveProjects(file,value);return row;
  });
  s.projectWriter=work;
  // A cancelled waiter may leave the queue without cancelling its predecessor.
  try{await untilAbort(turn,signal);}catch(error){work.catch(()=>{});throw error;}
  return work;
 }
 async function changeProject(id,action,selection){const s=session(id);if(s.runs||s.leases||s.pendingLogin||s.switching)throw Error('任务正在准备或提交，请完成后再切换 LibTV 项目');s.switching=true;try{const info=await identity(id);assertSpace(info,selection);return await action(info);}finally{s.switching=false;}}
 const projectName=name=>{const clean=String(name||'').trim();if(!clean||clean.length>80)throw Error('项目名称需为1至80个字');return clean;};
 function projectIdOf(value){let id=String(value||'').trim();if(id.startsWith('https://')){const u=new URL(id);if(u.origin!=='https://www.liblib.tv'||u.pathname!=='/canvas')throw Error('请填写 LibTV 官方画布链接或项目编号');id=u.searchParams.get('projectId')||'';}if(!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,255}$/.test(id))throw Error('LibTV 项目编号无效');return id;}
  async function cancelConnectionTest(id){
   if(id===undefined){await Promise.all([...diagnostics.keys()].map(cancelConnectionTest));return;}
   const active=diagnostics.get(id);
   active?.controller.abort(stopped());
   await active?.work;
  }
  function testConnection(id,{signal:external}={}){
   const existing=diagnostics.get(id);
   if(existing)return existing.work;
   const controller=new AbortController(),timeout=AbortSignal.timeout(35000);
   const signal=AbortSignal.any([operationSignal(lifetime.signal,external),controller.signal,timeout]);
   const work=(async()=>{
    const steps=[];
    let stage='account',route='';
    const onRoute=report=>{
     const protocol=report?.route,source=report?.source;
     if(protocol==='direct')route='direct';
     else if(['http','https','socks4','socks5'].includes(protocol)&&['system-proxy','custom-proxy'].includes(source))route=source.split('-')[0]+'-'+protocol;
    };
    const fail=(code,detail,suggestion)=>({ok:false,steps:[...steps,{stage,ok:false,route,code,detail}],suggestion});
    if(!hasCredential(session(id)))return fail('NO_CREDENTIALS','本机尚未授权','请先连接 LibTV 账号');
    try{
     await identity(id,signal,onRoute);
     steps.push({stage,ok:true,route,code:'',detail:'账号可读取'});
     stage='models';route='';
     for(const kind of ['image','video']){
      const raw=await command(id,['model','search','--type',kind],{signal,onRoute});
      catalogMatches(raw);
     }
     return {ok:true,steps:[...steps,{stage,ok:true,route,code:'',detail:'图片和视频模型列表可读取'}],suggestion:''};
    }catch(error){
     if(signal.aborted)return timeout.aborted
      ?fail('ETIMEDOUT','连接测试超时','请检查当前代理或尝试直连')
      :fail('CANCELLED','连接测试已取消','');
     if(error?.code==='LIBTV_NETWORK'){
    if(error.retryable===undefined)error.retryable=canRetry(error);
      const raw=String(error.networkCode||'');
      const code=codeFromCLI(raw)||(/^(?:PROXY_HTTP|HTTP)_[45]\d{2}$/.test(raw)?raw:'NETWORK_ERROR');
      return fail(code,networkFailure(code).message,'请检查当前代理、网络模式或稍后重试');
     }
     return stage==='account'
      ?fail('ACCOUNT_UNAVAILABLE','无法验证 LibTV 授权','请核对本机授权后重新测试')
      :fail('MODELS_UNAVAILABLE','无法读取模型列表','请稍后重试并核对 LibTV 服务状态');
    }
   })().finally(()=>{if(diagnostics.get(id)?.controller===controller)diagnostics.delete(id);});
   diagnostics.set(id,{controller,work});
   return work;
  }
 function busy(scope){return scope.runs||scope.leases||scope.switching||scope.pendingLogin||scope.refreshes;}
 function assertSpace(info,task){
  if(task?.libtvIdentity&&task.libtvIdentity!==info.identity)throw Object.assign(Error('该任务属于原 LibTV 账号的「'+String(task.libtvSpaceName||'原空间').slice(0,100)+'」，请切回该空间后继续'),{code:'LIBTV_ORIGINAL_SPACE'});
 }
 function pinned(scope,info){
  return {libtvOwnerKey:info.ownerKey,libtvIdentity:info.identity,libtvSpaceName:info.accountName,...(vault.rowFor(scope)?{libtvSlotId:scope.slotId}:{})};
 }
 function publicAuth(id){
  const entry=authorizations.get(ownerKey(id));
  return {pendingLogin:!!entry?.work,loginBatchId:entry?.work?entry.batch:'',loginUrl:entry?.work?entry.url:'',loginError:entry?.error||'',loginNotice:entry?.notice||''};
 }
 function beginLogin(owner,target,autoOpen=false){
  const index=vault.indexFor(owner),targetScope=target?session(owner,{libtvSlotId:target}):null;
  const previous=authorizations.get(index.key);
  if(previous?.work)throw Error('已有 LibTV 授权等待确认，请先取消');
  if(targetScope&&busy(targetScope))throw Error('LibTV 任务运行中，请完成后再重新授权');
  const stage=vault.stage(owner),controller=new AbortController(),timeout=AbortSignal.timeout(loginTimeout),signal=AbortSignal.any([controller.signal,timeout,lifetime.signal]);
  const entry={batch:crypto.randomUUID(),controller,url:'',error:'',notice:''};
  authorizations.set(index.key,entry);stage.pendingLogin=true;
  const check=()=>{signal.throwIfAborted();if(authorizations.get(index.key)!==entry)throw stopped();};
  entry.work=(async()=>{
   if(targetScope)await cancelConnectionTest(targetScope);
   // Read and bind any unmigrated legacy identity before accepting a replacement.
   for(const row of index.slots.filter(row=>!row.userKey)){
    const old=vault.scope(index.key,row.slotId);
    if(vault.hasCredential(old)){vault.recoverStoredUser(old);if(!row.userKey)await identity(old,signal);}
   }
   check();
   for(let attempt=1;attempt<=5;attempt++){
    const listener=new AbortController();let buffer='',duplicate=false,linkError;
    try{
     await command(stage,['login','web'],{signal:operationSignal(signal,listener.signal),onStderr(chunk){
      if(signal.aborted||duplicate||entry.url||authorizations.get(index.key)!==entry)return;
      buffer=(buffer+chunk).slice(-16000);
      const url=loginURL(buffer);if(!url)return;
      try{
       if(!reserveCallback(url)){duplicate=true;listener.abort();return;}
       entry.url=url;if(autoOpen&&openExternal)Promise.resolve(openExternal(url)).catch(()=>{});
      }catch{linkError=Error('授权链接状态无法保存，请检查本机资料目录后重试');listener.abort();}
     }});
    }catch(error){if(linkError)throw linkError;if(!duplicate)throw error;}
    check();if(!duplicate&&entry.url)break;
    if(attempt===5||!duplicate)throw Error('本机回环授权链接未能建立，请重新连接');
   }
   const info=await identity(stage,signal);check();
   const prior=index.slots.find(row=>row.userKey===info.userKey);
   if(targetScope&&prior?.slotId!==targetScope.slotId)throw Error('检测到浏览器登录的是另一个 LibTV 账号，未替换原账号；请切回原账号浏览器重试，或使用「新增账号」连接该账号');
   const dest=vault.scope(index.key,prior?.slotId||(index.slots.length?crypto.randomUUID():'primary'));
   if(busy(dest))throw Error('该 LibTV 账号正在运行任务，请完成后再刷新授权');
   dest.switching=true;
   try{
    let next=info;
    if(prior?.accountId&&prior.accountId!==info.accountId){
     await command(stage,['account','use',String(prior.accountId)],{signal});clearMetadata(stage);
     next=await identity(stage,signal);check();
     if(next.userKey!==info.userKey||next.accountId!==prior.accountId)throw Error('原 LibTV 空间无法核验，请核对官网空间后重试');
    }
    check();
    if(!fs.existsSync(path.join(stage.dir,'credentials.enc')))throw Error('官方授权未返回可保存的凭据，请重试');
    require('./atomic-json.cjs').atomicWriteSync(path.join(dest.dir,'credentials.enc'),fs.readFileSync(path.join(stage.dir,'credentials.enc')));
    dest.pendingSeal=null;dest.downloadWatermarks?.clear();clearMetadata(dest);dest.verifiedNames?.clear();vault.remember(dest,next);
    entry.notice=prior?'已刷新原 LibTV 账号授权':'已连接 LibTV 账号';
    return dest;
   }finally{dest.switching=false;}
  })().catch(error=>{
   entry.error=timeout.aborted?'LibTV 授权已超时，请重新复制授权链接；浏览器需能访问本机回环地址':controller.signal.aborted?'':error.message;
   throw error;
  }).finally(()=>{entry.work=null;entry.url='';stage.pendingLogin=false;vault.cleanup(stage);});
  entry.work.catch(()=>{});return entry;
 }
 async function claim(owner,task,{signal,allowReconnectedSlot=false}={}){
  const key=ownerKey(owner);
  if(task.libtvOwnerKey&&task.libtvOwnerKey!==key)throw Error('该任务属于其他行舟账号');
  if(!task.libtvIdentity||!task.libtvNodeId||!task.libtvProjectId)throw Error('缺少原任务 LibTV 身份、画布或节点，请核对原画布或放弃旧结果');
  let scope;
  const originalSlot=task.libtvSlotId&&vault.slots(owner).find(row=>row.libtvSlotId===task.libtvSlotId);
  if(task.libtvSlotId&&!allowReconnectedSlot)scope=session(owner,task);
  else if(originalSlot?.libtvIdentity===task.libtvIdentity)scope=session(owner,originalSlot);
  else{
   const available=vault.slots(owner);
   let matches=available.filter(row=>row.libtvIdentity===task.libtvIdentity);
   if(!matches.length){
    let unavailable;
    // Migrate a previously uninspected slot without choosing it on a name match.
    for(const row of available.filter(row=>!row.libtvIdentity)){
     try{await identity(session(owner,row),signal);}
     catch(error){
      signal?.throwIfAborted();
      if(!allowReconnectedSlot)throw error;
      unavailable??=error;
     }
    }
    matches=vault.slots(owner).filter(row=>row.libtvIdentity===task.libtvIdentity);
    if(!matches.length&&unavailable)throw unavailable;
   }
   if(matches.length===1)scope=session(owner,matches[0]);
   else if(!available.length&&task.libtvOwnerKey===key&&!allowReconnectedSlot)scope=session(owner);
   else if(originalSlot&&allowReconnectedSlot){
    throw Object.assign(Error('该任务属于原 LibTV 账号的「'+String(task.libtvSpaceName||'原空间').slice(0,100)+'」，请切回该空间后继续'),{code:'LIBTV_ORIGINAL_SPACE'});
   }else throw Object.assign(Error('未找到唯一匹配的原 LibTV 账号与空间，请连接原账号并切回原空间后恢复'),{code:'LIBTV_ORIGINAL_ACCOUNT'});
  }
  const info=await identity(scope,signal);assertSpace(info,task);
  return pinned(scope,info);
 }
 async function status(owner,selection){
  const slot=session(owner,selection),index=vault.indexFor(slot),auth=publicAuth(owner);
  if(auth.pendingLogin)return {...auth,ownerKey:slot.key,defaultSlotId:index.defaultSlotId,slots:vault.slots(owner),configured:vault.hasCredential(slot),loggedIn:false,version:VERSION};
  const info=await base.status(slot),known=vault.slots(owner);
  const row=known.find(item=>item.libtvSlotId===slot.slotId);
  const {userKey,...publicInfo}=info;
  return {...row,...publicInfo,...(!row?{quota:{state:'disconnected'}}:{}),defaultSlotId:index.defaultSlotId,slots:known,...publicAuth(owner)};
 }
 function recordQuota(scope,task,result,currentRun,order){
  if(task.libtvRunStarted===false||!Number.isFinite(order))return;
  const nodes=libtvNodes(result,task.libtvNodeId);
  for(const row of nodes){
   const info=row?.data?.taskInfo||row?.taskInfo||row;
   const state=String(info?.status??'').toLowerCase();
   if(['3','failed','error','4'].includes(state)){
    if([info?.failedReason,info?.failReason,row?.error?.message,row?.message].some(value=>typeof value==='string'&&require('./libtv-slot-store.cjs').isInsufficient(value))){
     vault.quota(scope,task.libtvIdentity,true,order);
     return true;
    }
    return;
   }
   if(currentRun&&['2','success','completed'].includes(state)||libtvResultURLs(row).some(url=>!(task.libtvInitialUrls||[]).includes(url))){
    vault.quota(scope,task.libtvIdentity,false,order);
   }
  }
 }
 function multiAccountAPI(){
  const wrapTask=method=>async(owner,task,...args)=>{
   const selection=await claim(owner,task,args.at(-1)||{});
   const scope=session(owner,selection);
   const guarded={...task,...selection};
   if(scope.switching)throw Error('LibTV 空间正在切换，请稍后恢复');
   scope.runs++;
   try{
    const result=await base[method](scope,guarded,...args);
    if(method==='query')recordQuota(scope,guarded,result,false,Date.parse(task.createdAt));
    return result;
   }finally{scope.runs--;}
  };
  return {
   ...base,claim,status,
   async pin(owner,request={},options={}){const scope=session(owner,request),info=await identity(scope,options.signal);assertSpace(info,request);return pinned(scope,info);},
   async recoverUnconfirmedNode(owner,task,{signal:external}={}){
    if(task.libtvOwnerKey!==ownerKey(owner)||!task.libtvIdentity||!task.libtvProjectId||
       task.libtvNodeLabel!=='行舟影视-'+task.kind+'-'+task.id)throw Error('无法确认原画布节点归属');
    const scope=session(owner,task),signal=operationSignal(lifetime.signal,external);
    const info=await identity(scope,signal);assertSpace(info,task);
    const data=await command(scope,['node',task.libtvNodeLabel,'-p',task.libtvProjectId],{signal});
    const rows=libtvNodes(data).filter(row=>row.nodeType===task.kind&&
      [row.nodeName,row.name,row.label,row.data?.name,row.data?.label].includes(task.libtvNodeLabel)&&responseNodeId(row));
    if(rows.length!==1)return null;
    return {libtvNodeId:responseNodeId(rows[0]),jobId:responseNodeId(rows[0])};
   },
   projects:(owner,opts)=>base.projects(session(owner,opts),opts),
   createProject:(owner,name,opts)=>base.createProject(session(owner,opts),name,opts),
   useProject:(owner,value,name,opts)=>base.useProject(session(owner,opts),value,name,opts),
   accounts:(owner,opts)=>base.accounts(session(owner,opts)),
   async useAccount(owner,accountId,opts){const scope=session(owner,opts);await base.useAccount(scope,accountId,opts);return status(owner,opts);},
   models:(owner,opts)=>base.models(session(owner,opts),opts),
   async schema(owner,model,kind,signal,opts){const scope=session(owner,opts),info=await identity(scope,signal);assertSpace(info,opts);return schema(scope,model,kind,signal,info);},
   refreshModelSchema:(owner,model,kind,opts)=>base.refreshModelSchema(session(owner,opts),model,kind,opts),
   testConnection:(owner,opts)=>testConnection(session(owner,opts),opts),
   cancelConnectionTest:(owner,opts)=>cancelConnectionTest(owner===undefined?undefined:session(owner,opts)),
   prepare:(owner,input)=>base.prepare(session(owner,input),input),
   query:wrapTask('query'),download:wrapTask('download'),acknowledgeLaunch(owner,task){base.acknowledgeLaunch(session(owner,task),task);},
   async run(owner,task,options){
    const scope=session(owner,task),order=Date.parse(task.createdAt)||clock();
    const work=base.run(scope,task,options);
    launches.add(work);
    try{
     const result=await work;
     if(recordQuota(scope,{...task,libtvRunStarted:true},result,true,order))throw Object.assign(Error('当前空间积分不足'),{code:'LIBTV_QUOTA'});
     return result;
    }catch(error){
     if(error.code==='LIBTV_QUOTA'){
      vault.quota(scope,task.libtvIdentity,true,order);
      error.message=(vault.rowFor(scope)?.remark||vault.rowFor(scope)?.userName||'LibTV 账号')+' · '+(task.libtvSpaceName||'原空间')+'积分不足，可手动切换其他账号';
     }
     throw error;
    }finally{launches.delete(work);}
   },
   async login(owner){const scope=session(owner);if(busy(scope))throw Error('LibTV 任务运行中，请完成后再授权');const entry=beginLogin(owner,null,true);await entry.work;return status(owner);},
   async startLogin(owner,opts={}){beginLogin(owner,opts.libtvSlotId);return {...publicAuth(owner),slots:vault.slots(owner),defaultSlotId:vault.indexFor(owner).defaultSlotId,ownerKey:ownerKey(owner)};},
   async cancelLogin(owner,opts={}){
    const entry=authorizations.get(ownerKey(owner));
    if(entry?.work&&opts.loginBatchId===entry.batch){entry.controller.abort(stopped());await entry.work.catch(()=>{});}
    return status(owner);
   },
   async logout(owner,opts={}){
    const slot=session(owner,opts),index=vault.indexFor(owner);
    if(publicAuth(owner).pendingLogin)throw Error('请先完成或取消授权后再断开');
    await base.logout(slot);if(index.defaultSlotId===slot.slotId)index.defaultSlotId=vault.slots(owner)[0]?.libtvSlotId||'';vault.store(index);return status(owner);
   },
   async slotAction(owner,opts){
    const index=vault.indexFor(owner);
    if(opts.action==='openLogin'){
     const auth=publicAuth(owner);
     if(!auth.loginUrl||auth.loginBatchId!==opts.loginBatchId)throw Error('授权链接已过期，请重新连接');
     await openExternal(auth.loginUrl);return auth;
    }
    if(!opts.libtvSlotId)throw Error('请选择 LibTV 账号');
    const scope=session(owner,opts),row=vault.rowFor(scope);
    if(opts.action==='default')index.defaultSlotId=scope.slotId;
    else if(opts.action==='rename'){
     if(typeof opts.remark!=='string'||opts.remark.length>40||/[\x00-\x1f]/.test(opts.remark))throw Error('备注最多 40 个字');row.remark=opts.remark.trim();
    }else if(opts.action==='clearQuota'){
     if(!opts.libtvIdentity||row.identity!==opts.libtvIdentity)throw Error('当前 LibTV 空间已变化，请刷新');
     vault.quota(scope,row.identity,false,clock(),true);
    }else throw Error('未知 LibTV 账号操作');
    vault.store(index);return status(owner,{libtvSlotId:scope.slotId});
   }
  };
 }
 const base={
   networkSettings:()=>({...settings}),
   saveNetworkSettings(input){
    return settingsWrite=settingsWrite.catch(()=>{}).then(async()=>{
     const next=normalizeLibTVNetworkOptions(input);
     if(next.mode===settings.mode&&next.proxyUrl===settings.proxyUrl)return {...settings};
     if([...sessions.values()].some(s=>s.runs||s.pendingLogin||s.switching))throw Error('请在 LibTV 任务完成后再切换网络模式');
    changingNetwork=true;
    try{
     await Promise.all([...diagnostics.keys()].map(cancelConnectionTest));
     try{await writeJsonAtomic(networkSettingsFile,next);}catch{throw Error('无法保存本机 LibTV 网络设置');}
     settings=next;transport?.invalidate?.();
     for(const scope of sessions.values())clearMetadata(scope);
     return {...settings};
    }finally{changingNetwork=false;}
    });
   },
   testConnection,cancelConnectionTest,
   async status(id){const s=session(id);if(s.pendingLogin)return{loggedIn:false,pendingLogin:true,ownerKey:s.key,message:'请在浏览器完成 LibTV 授权'};if(!hasCredential(s))return{loggedIn:false,ownerKey:s.key,message:s.loginError||'尚未连接 LibTV',version:VERSION};try{const info=await identity(id),{value}=projectState(id,info);return {...info,configured:true,running:s.runs>0||Boolean(s.switching),currentProject:value.projects.find(p=>p.id===value.selectedId)||null};}catch(e){return{loggedIn:false,configured:true,ownerKey:s.key,message:e.message,version:VERSION};}},
  async projects(id,opts){const info=await identity(id);assertSpace(info,opts);const {value}=projectState(id,info);return {...value,identity:info.identity};},
  async createProject(id,name,opts){return changeProject(id,info=>ensureProject(id,info,{name:projectName(name),force:true}),opts);},
  async useProject(id,value,name,opts){return changeProject(id,async info=>{
   const projectId=projectIdOf(value),{file,value:state}=projectState(id,info);
   // Explicit -p checks the current account's access without changing CLI cwd
   // bindings, uploading media, or starting paid generation.
   await command(id,['node','list','-p',projectId]);
   let row=state.projects.find(p=>p.id===projectId);if(!row){row={id:projectId,name:name?projectName(name):projectId,url:taskUrl({libtvProjectId:projectId}),createdAt:Date.now()};state.projects.push(row);}state.selectedId=projectId;saveProjects(file,state);return row;
  },opts);},
   async logout(id){await cancelConnectionTest(id);const s=session(id);if(busy(s))throw Error('LibTV 正在运行或授权，请完成后再断开');
    for(const name of ['credentials.json','credentials.enc'])require('./libtv-slot-store.cjs').unlink(path.join(s.dir,name));
    s.pendingSeal=null;s.downloadWatermarks?.clear();clearMetadata(s);
   },
  async accounts(id){await identity(id);const raw=await command(id,['account','list']);return(raw.accounts||[]).map(a=>({accountId:String(a.accountId),accountName:String(a.accountName),isActive:!!a.isActive}));},
   async useAccount(id,accountId,opts){await cancelConnectionTest(id);const s=session(id);if(s.runs||s.leases||s.pendingLogin||s.switching)throw Error('任务运行中，请完成后再切换 LibTV 空间');s.switching=true;clearMetadata(s);try{assertSpace(await identity(id),opts);const choices=await this.accounts(id);if(!choices.some(a=>a.accountId===String(accountId)))throw Error('请选择当前 LibTV 账号可用空间');await command(id,['account','use',String(accountId)]);clearMetadata(s);return await identity(id);}finally{s.switching=false;}},
  async models(id,{signal}={}){
   return refreshMetadata(id,signal,async active=>{
    const info=await identity(id,active);
    const list=async kind=>(await modelDirectory(id,info,kind,active)).map(m=>({id:m.modelKey,name:m.modelName,kind}));
    return {...info,imageModels:await list('image'),videoModels:await list('video')};
   });
  },
  schema,
  async refreshModelSchema(id,model,kind,{signal}={}){
   return refreshMetadata(id,signal,active=>schema(id,model,kind,active,undefined,true));
  },
  async prepare(id,input){
   if(input.libtvOwnerKey!==ownerKey(id))throw Error('此 LibTV 配置缺少当前账号绑定或属于其他行舟账号，请重新连接');
   const alwaysOriginal=typeof input.libtvAlwaysOriginal==='boolean'?input.libtvAlwaysOriginal:readReferenceUploadPreferences?.().alwaysOriginal===true;
   if(!input.references?.length&&(input.firstFramePath||input.firstFrameUrl)){
    input={...input,references:[{kind:'image',...(input.firstFramePath?{filePath:input.firstFramePath}:{url:input.firstFrameUrl})}]};
   }
   const counts={image:0,audio:0,video:0};
   const references=(input.references||[]).map((ref,index)=>{
    if(!Object.hasOwn(counts,ref?.kind))throw Error('LibTV 参考类型无效');
    return {ref,index,alias:'@'+ref.kind+(++counts[ref.kind])};
   });
   const scope=session(id);
   if(changingNetwork||scope.pendingLogin||scope.switching)throw Error('LibTV 账号或网络模式正在切换，请稍后生成');
   scope.runs++;
   const abort=new AbortController(),active=operationSignal(lifetime.signal,input.signal);
   const operation=AbortSignal.any([active,abort.signal]),now=uploadClock.now||clock;
   const began=now(),preflight=createLibTVUploadDeadline(REFERENCE_PREFLIGHT_MS,uploadClock);
   const early=AbortSignal.any([operation,preflight.signal]);
   let deadline,signal=early,creating=false;
   const dir=path.join(scope.dir,'references',crypto.randomUUID()),files=new Map(),claims=new Set(),summary=[];
   const finished=Promise.withResolvers();preparations.add(finished.promise);
   const report=progress=>{try{input.onLibTVProgress?.(progress);}catch{}};
   let completed=0,reused=0,pendingBytes=0,waitingReuse=0;
   const total=references.length;
   const reportUpload=(extra={})=>{if(!signal.aborted)report({stage:'uploading',completed,total,reused,pendingBytes,waitingReuse:waitingReuse>0,elapsedMs:Math.max(0,now()-began),...extra});};
   function claimNode(nodeId,canvas){
    if(reuseAcrossShots)return true;
    const key=JSON.stringify([scope.key,canvas,nodeId]);
    if(reservedNodes.has(key))return false;
    claims.add(key);reservedNodes.add(key);
    return true;
   }
   try{
    report({stage:'checking'});
    const info=await identity(id,early);
    assertSpace(info,input);
    if(input.libtvSlotId||vault.slots(id).length>1){
     const allowed=await modelDirectory(id,info,input.kind,early);
     if(!allowed.some(row=>row.modelKey===input.model))throw Error('所选模型在当前 LibTV 账号空间不可用，请重新选择模型');
    }
    const model=await schema(id,input.model,input.kind,early,info);
    const core=await import('../core/libtv.js'),params=core.libtvGenerationParams(model,input);
    early.throwIfAborted();
    const stage=async({ref,index})=>{
     try{files.set(index,await stageReference(ref,path.join(dir,String(index)),early,alwaysOriginal));}
     catch(error){
      if(!early.aborted)uploadDiagnostics.recordAttempt({kind:ref.kind,pendingBytes:error?.uploadBytes,errorCode:uploadErrorCode(error?.code)||'REFERENCE_UNREADABLE'});
      throw error;
     }
    };
    await processReferencePhase(references.filter(item=>item.ref.kind==='audio'),early,abort,withReferenceSlot,stage);
    await processReferencePhase(references.filter(item=>item.ref.kind!=='audio'),early,abort,withReferenceSlot,stage);
    const project=await ensureProject(id,info,{signal:early}),projectId=project.id;
    const positions=new Map();
    for(const item of references){
     const file=files.get(item.index),base={owner:scope.key,identity:info.identity,canvas:projectId,kind:item.ref.kind,strategy:file.strategy,digest:file.digest};
     const positionKey=referenceKey({...base,occurrence:0}),occurrence=positions.get(positionKey)||0;
     positions.set(positionKey,occurrence+1);
     item.material={...base,occurrence};
     const previous=referenceCache.get(item.material);
     item.cached=previous&&(reuseAcrossShots||!previous.attached)?previous:null;
     if(!item.cached)pendingBytes+=file.bytes;
    }
    const uniqueMissing=references.filter(item=>!item.cached).map(item=>files.get(item.index).bytes);
    preflight.dispose();
    deadline=createLibTVUploadDeadline(Math.max(0,Math.min(uploadPreparationBudget(uniqueMissing),UPLOAD_PREPARATION_MAX_MS-(now()-began))),uploadClock);
    signal=AbortSignal.any([operation,deadline.signal]);
    const ids=new Array(total);
    const scopeKey=JSON.stringify([scope.key,info.identity,scope.slotId]);
    const executable=total?await binary(signal):null;
    if(total)reportUpload();
    await processReferencePhase(references,signal,abort,(_signal,work)=>work(),async item=>{
     const {ref,index,material}=item,file=files.get(index);
     const facts={kind:ref.kind,originalBytes:file.originalBytes,pendingBytes:file.bytes,slimmed:file.slimmed};
     let nodeId,wasReused=false,measurements;
     const latest=referenceCache.get(material);
     const cached=latest&&(reuseAcrossShots||!latest.attached)?latest:null;
     if(cached&&claimNode(cached.nodeId,projectId)){
      const evidence=await command(id,['node',cached.nodeId,'-p',projectId],{signal});
      const status=referenceNodeState(evidence,projectId,cached.nodeId);
      if(status==='missing'){
       referenceCache.remove(material,cached.nodeId);
       if(item.cached)pendingBytes+=file.bytes;
      }else if(status==='found'){
       nodeId=cached.nodeId;wasReused=true;
       if(!item.cached)pendingBytes=Math.max(0,pendingBytes-file.bytes);
      }else throw Object.assign(Error('无法确认原参考节点，已保留上传记录，请到原画布核对'),{code:'UPLOAD_RECEIPT_UNKNOWN'});
     }else if(item.cached)pendingBytes+=file.bytes;
     async function upload(key){
      let releaseFile;
      const joined=sharedUploads.join(key,file.filePath,signal,async({filePath,signal:uploadSignal,report:notify})=>{
       const current=await uploadScheduler.run({
        scope:scopeKey,bytes:file.bytes,signal:uploadSignal,
        onAttempt:notify,onRetry:notify,
        onResult:result=>{
         if(result.errorCode)uploadDiagnostics.recordAttempt({...facts,...result,reused:false,errorCode:uploadErrorCode(result.errorCode)||'UPLOAD_FAILED'});
         else measurements=result;
        },
        async upload({signal:attemptSignal,timeoutSignal,retryRoute,onRoute}){
         const result=await gatedCommand(id,['upload','参考-'+(index+1),'-p',projectId,'-t',ref.kind,'--resource',filePath],
          {signal:attemptSignal,executable,attemptDeadline:timeoutSignal,retryRoute,onRoute,allowFallback:true});
         const uploadedNodeId=responseNodeId(result);
         if(!uploadedNodeId)throw Object.assign(Error('参考上传结果未知，请核对原画布'),{code:'UPLOAD_RESULT_UNKNOWN'});
         return uploadedNodeId;
        },
       });
       referenceCache.confirm(material,current);
       return current;
      },progress=>reportUpload({attempt:progress.attempt}),()=>releaseFile?.());
      if(!joined.shared)releaseFile=file.move();
      else{waitingReuse++;reportUpload();}
      try{return {nodeId:await joined.result,shared:joined.shared};}
      finally{if(joined.shared)waitingReuse--;}
     }
     if(!nodeId){
      let current=await upload(referenceKey(material));
      if(!claimNode(current.nodeId,projectId)){
       current=await upload(referenceKey(material)+':'+path.basename(dir));
       if(!claimNode(current.nodeId,projectId))throw Object.assign(Error('LibTV 参考节点无法独立挂接'),{code:'UPLOAD_RECEIPT_UNKNOWN'});
      }
      nodeId=current.nodeId;
      wasReused=current.shared;
      pendingBytes=Math.max(0,pendingBytes-file.bytes);
     }
     ids[index]=nodeId;
     if(wasReused)reused++;
     summary[index]={...facts,...measurements,reused:wasReused,pendingBytes:wasReused?0:file.bytes};
     completed++;
     reportUpload();
    });
    if(new Set(ids).size!==ids.length)throw Error('LibTV 参考节点发生重复，未提交生成');
    report({stage:'creating'});
    const label='行舟影视-'+input.kind+'-'+(input.id||crypto.randomUUID());
    const args=['node','create',label,'-p',projectId,'-t',input.kind,'--prompt',params.prompt];
    for(const [key,value] of Object.entries(params))if(key!=='prompt')args.push('-s',key+'='+(typeof value==='object'?JSON.stringify(value):String(value)));
    for(const [index,key] of ids.entries()){
     args.push('--left',key);
     referenceCache.markAttached(references[index].material,key);
    }
    creating=true;
    const creation={...pinned(scope,info),libtvProjectId:projectId,libtvNodeLabel:label,libtvCanvasUrl:taskUrl({libtvProjectId:projectId})};
    input.onNodeCreating?.(creation);
    let created,nodeId;
    try{
     created=await command(id,args,{signal});nodeId=responseNodeId(created);
     if(!nodeId)throw Error('LibTV 返回格式暂无法识别');
    }catch(error){
     throw Object.assign(Error('LibTV 节点创建结果未确认，未提交生成。请核对原画布'),{
      beforeSubmission:true,libtvCreatePending:creation,
     });
    }
    const task={...pinned(scope,info),libtvProjectId:projectId,libtvProjectName:project.name,libtvNodeId:nodeId,
     libtvCanvasUrl:taskUrl({libtvProjectId:projectId}),libtvInitialUrls:libtvResultURLs(created,nodeId),jobId:nodeId};
    input.onNodeCreated?.(task);
    const baseline=await command(id,['node',nodeId,'-p',projectId],{signal});
    return {...task,libtvInitialUrls:libtvResultURLs(baseline,nodeId)};
   }catch(error){
    if(error?.uploadErrorCode)report({stage:'uploading',completed,total,reused,pendingBytes,errorCode:error.uploadErrorCode,elapsedMs:Math.max(0,now()-began)});
    if(!creating&&(deadline?.signal.aborted||preflight.signal.aborted)&&!active.aborted)throw Object.assign(Error('LibTV 准备超时，未提交生成。请检查网络和参考素材后重试'),{beforeSubmission:true});
    if(signal.aborted&&!error?.beforeSubmission)throw Object.assign(stopped(),{beforeSubmission:true});
    throw error;
   }finally{
    preflight.dispose();deadline?.dispose();
    uploadDiagnostics.recordSummary(summary);
    for(const key of claims)reservedNodes.delete(key);
    await Promise.allSettled([...files.values()].map(file=>file.dispose()));
    await fs.promises.rmdir(dir).catch(()=>{});
    scope.runs--;
    preparations.delete(finished.promise);finished.resolve();
   }
  },
  async run(id,task,{signal:external,beforeRun,beforeRunCheck}={}){
   const signal=operationSignal(lifetime.signal,external),s=session(id);
   let launched=false;
   s.runs++;
   try{
    if(changingNetwork||s.pendingLogin||s.switching)throw Error('LibTV 账号或网络模式正在切换，请稍后重试');
    await authorizeTask(id,task,signal);
    return await command(id,['node',task.libtvNodeId,'-p',task.libtvProjectId,'--run'],{signal,launchKey:launchKey(id,task),beforeRunCheck,beforeRun(){
     beforeRun?.();
     launched=true;
    }});
   }catch(error){
    if(!launched)error.beforeSubmission=true;
    throw error;
   }finally{s.runs--;}
  },
  query,
  acknowledgeLaunch(id,task){commandGate.acknowledge(launchKey(id,task));},
  async download(id,task,destDir,{signal:external}={}){
   const signal=operationSignal(lifetime.signal,external);
   signal.throwIfAborted();
   const scope=session(id);
   if(scope.pendingLogin||scope.switching)throw Error('LibTV 账号正在切换，请稍后恢复原结果');
   scope.runs++;
   try{
    const info=await authorizeTask(id,task,signal);
    scope.downloadWatermarks??=new Map();
    return await downloadResult({
     task,destDir,signal,retryDelays:resultRetryDelays,attemptTimeout:downloadAttemptTimeout,validate:validateDownloadMedia,
     recheck:()=>query(id,task,{signal}),
     preferredWatermark:scope.downloadWatermarks.get(info.identity),
     onWatermarkConfirmed:value=>scope.downloadWatermarks.set(info.identity,value),
     async command(args,options){
      const now=Date.now(),start=Math.max(now,scope.nextDownloadAt||0);
      scope.nextDownloadAt=start+250;
      if(start>now)await delay(start-now,undefined,{signal:options.signal});
      return command(id,args,options);
     },
    });
   }finally{scope.runs--;}
  },
  async close(){
   const auth=[...authorizations.values()].filter(entry=>entry.work);for(const entry of auth)entry.controller.abort(stopped());
   const tests=[...diagnostics.values()].map(entry=>entry.work);
   const preparing=[...preparations],pendingRuns=[...launches];
   const installation=installer&&!installer.done?installer:null;
   if(installation){installer=null;installation.controller.abort(stopped());}
   lifetime.abort(stopped());lifetime=new AbortController();const oldTransport=transport;transport=null;
   for(const s of sessions.values()){clearMetadata(s);s.downloadWatermarks?.clear();s.nextDownloadAt=0;}
   const exiting=new Promise(resolve=>{
    if(!children.size)return resolve();
    const remaining=new Set(children);
    const timer=setTimeout(()=>{for(const child of remaining){try{child.kill('SIGKILL');}catch{}}},1000);
    for(const child of remaining){child.once('close',()=>{remaining.delete(child);if(!remaining.size){clearTimeout(timer);resolve();}});try{child.kill();}catch{}}
   });
   const leases=[...sessions.values()].map(s=>s.idle).filter(Boolean);
   // Begin stopping connections immediately; any slow transport can finish
   // independently once the child has released its credential lease.
   const connection=Promise.resolve().then(()=>oldTransport?.close?.()).catch(error=>credentialFailure(error));
   const phases=await Promise.allSettled([exiting,installation?.work.catch(()=>{}),...leases,...tests,...preparing,...pendingRuns.map(work=>work.catch(()=>{})),...auth.map(entry=>entry.work.catch(()=>{}))]);
   await sharedUploads.drain();
   const results=await Promise.allSettled([
    ...[...sessions.values()].map(s=>Promise.resolve().then(()=>{if(!s.leases)seal(s);})),
   ]);
   const failure=[...phases,...results].find(result=>result.status==='rejected');
   void connection;
   if(failure)throw failure.reason;
  },
  hasRunning:()=>[...sessions.values()].some(s=>s.runs>0||s.leases>0||s.pendingLogin||s.switching),
 };
 return multiAccountAPI();
}
module.exports={createLibTVService,parseCLIJSON,loginURL,installBinary,libtvNodes,libtvResultURLs,spawnCLI,cliFailure};
