const fsp=require('node:fs/promises');
const path=require('node:path');
const {fork,execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {pathToFileURL}=require('node:url');
const {tmpdir}=require('node:os');
const {setTimeout:delay}=require('node:timers/promises');
const run=promisify(execFile);
const file=async value=>(await fsp.stat(value).catch(()=>null))?.isFile()||false;

async function inspectOpenFilm(location,execPath){
 if(!location||!path.isAbsolute(location))return null;
 try{
  const absolute=await fsp.realpath(location);
  const selected=(await fsp.stat(absolute)).isDirectory()?absolute:path.dirname(absolute);
  const packageDir=path.basename(absolute).toLowerCase()==='openfilm.mjs'?path.dirname(selected):selected;
  const resources=path.join(selected,'resources');
  for(const root of [path.join(resources,'app.asar.unpacked','node_modules','openfilm'),packageDir]){
   const parser=path.join(root,'plugins','film','lib','film-doc.mjs'),server=path.join(root,'studio','server','server.mjs');
   const [pkg,bundled,hasParser,hasStudio]=await Promise.all([
    fsp.readFile(path.join(root,'package.json'),'utf8').then(JSON.parse).catch(()=>null),
    file(path.join(resources,'runtime','node',process.platform==='win32'?'node.exe':'node')),file(parser),
    file(path.join(root,'studio','ui','dist','index.html')),
   ]);
   if(pkg?.name!=='openfilm'||!/^0\.5\.\d+(?:[-+][\w.-]+)?$/.test(pkg.version)||!hasParser||!hasStudio||!await file(server))continue;
   return {location:absolute,root,version:pkg.version,parser,server,resources:bundled?resources:'',
    executable:bundled?path.join(resources,'runtime','node',process.platform==='win32'?'node.exe':'node'):execPath};
  }
 }catch{}
 return null;
}

async function discoverOpenFilm({preferredPath,env=process.env,execPath=process.execPath}={}){
 if(preferredPath)return inspectOpenFilm(preferredPath,execPath);
 const candidates=[env.XINGZHOU_OPENFILM_EXECUTABLE,env.XINGZHOU_OPENFILM_ROOT,
  ...[env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA&&path.join(env.LOCALAPPDATA,'Programs'),
   env.SystemDrive&&env.SystemDrive+'/',process.platform==='win32'?'D:/':null].filter(Boolean).map(base=>path.join(base,'OpenFilm')),
  ...(env.PATH||'').split(path.delimiter).filter(path.isAbsolute).map(base=>path.join(base,'OpenFilm.exe')),
 ];
 for(const candidate of candidates){const found=await inspectOpenFilm(candidate,execPath);if(found)return found;}
 if(process.platform!=='win32')return null;
 const roots=['HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'];
 for(const root of roots){
  const {stdout}=await run('reg.exe',['query',root,'/s'],{windowsHide:true,timeout:4500,maxBuffer:4000000}).catch(()=>({stdout:''}));
  for(const row of stdout.split(/\r?\n\s*\r?\n/u)){
   if(!/^\s*DisplayName\s+REG_SZ\s+OpenFilm(?:\s+[\d.]+)?\s*$/imu.test(row))continue;
   const matches=[...row.matchAll(/^\s*(InstallLocation|DisplayIcon)\s+REG(?:_SZ|_EXPAND_SZ)\s+([^\r\n]+)/gimu)];
   for(const [,kind,value] of matches){
    const file=value.trim().replace(/%([^%]+)%/g,(_,key)=>env[key]||'');
    const target=kind.toLowerCase()==='displayicon'?/^(?:"([^"]+\.exe)"|([^,]+\.exe))/iu.exec(file)?.slice(1).find(Boolean):file;
    const found=await inspectOpenFilm(target,execPath);if(found)return found;
   }
  }
 }
 return null;
}

function localOrigin(value){
 try{const address=new URL(value);return address.origin===value&&address.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(address.hostname)&&Boolean(address.port);}
 catch{return false;}
}

function runtimeEnv(installation,home,projectDir){
 // Only operating-system values are inherited. Provider credentials stay in the host.
 const allowed=/^(?:path|systemroot|windir|systemdrive|comspec|pathext|temp|tmp|tmpdir|lang|lc_.+|processor_.+|number_of_processors)$/i;
 const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>allowed.test(name)));
 const pathName=Object.keys(env).find(name=>/^path$/i.test(name))||'PATH';
 if(installation.resources)env[pathName]=[path.join(installation.resources,'runtime','ffmpeg'),env[pathName]].filter(Boolean).join(path.delimiter);
 return {...env,ELECTRON_RUN_AS_NODE:'1',HOME:home,USERPROFILE:home,APPDATA:path.join(home,'AppData','Roaming'),LOCALAPPDATA:path.join(home,'AppData','Local'),
  OPENFILM_HOME:home,OPENFILM_SHARED_HOME:home,OPENFILM_LIBRARY:path.join(home,'library'),OPENFILM_EXPORTS:path.join(projectDir,'.film','exports'),
  OPENFILM_NO_BROWSER:'1',OPENFILM_NO_UPDATE_CHECK:'1',...(installation.resources?{PLAYWRIGHT_BROWSERS_PATH:path.join(installation.resources,'runtime','ms-playwright')}:{}),
 };
}

async function startEditingStudio({installation,projectDir,ask=async()=>{throw Error('请选择剪辑模型');},signal}){
 signal?.throwIfAborted();
 const directory=await fsp.realpath(projectDir);
 const home=await fsp.mkdtemp(path.join(tmpdir(),'xz-film-studio-'));
 const stage=path.join(home,'editing-studio-worker.cjs');
 const controllers=new Map();
 let child,closed=false,stopping;
 const stop=()=>stopping??=(async()=>{
  closed=true;
  for(const control of controllers.values())control.abort();
  if(child?.connected)child.send({type:'close'},()=>{});
  if(child)await Promise.race([exit,delay(1800,undefined,{ref:false})]);
  if(child?.pid&&child.exitCode===null&&child.signalCode===null){
   if(process.platform==='win32')await run('taskkill.exe',['/pid',String(child.pid),'/t','/f'],{windowsHide:true,timeout:2500}).catch(()=>child.kill());
   else{try{process.kill(-child.pid,'SIGKILL');}catch{child.kill('SIGKILL');}}
   await Promise.race([exit,delay(500,undefined,{ref:false})]);
  }
  signal?.removeEventListener('abort',abort);
  await fsp.rm(home,{recursive:true,force:true,maxRetries:2}).catch(()=>{});
 })();
 const abort=()=>void stop();
 let exit;
 try{
  await fsp.copyFile(path.join(__dirname,'editing-studio-worker.cjs'),stage);
  signal?.throwIfAborted();
  child=fork(stage,[installation.server],{execPath:installation.executable,execArgv:[],
   cwd:directory,env:runtimeEnv(installation,home,directory),windowsHide:true,detached:process.platform!=='win32',
   stdio:['ignore','ignore','ignore','ipc'],
  });
  exit=new Promise(resolve=>{child.once('close',resolve);child.once('error',resolve);});
  signal?.addEventListener('abort',abort,{once:true});
  const studio=await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>done(Error('等待 OpenFilm Studio 启动超时')),15000);
   function ended(){done(Error('OpenFilm Studio 已停止'));}
   function done(error,value){
    clearTimeout(timer);child.off('close',ended);child.off('error',ended);child.off('message',message);
    if(error)reject(error);else resolve(value);
   }
   function message(row){
    if(row?.type==='ready')done(null,row);
    if(row?.type==='failed')done(Error(row.message||'OpenFilm Studio 启动失败'));
   }
   child.on('message',message);child.once('close',ended);child.once('error',ended);
  });
  if(studio.version!==installation.version||!localOrigin(studio.origin)||!localOrigin(studio.filmOrigin)||
   (studio.pluginOrigin&&!localOrigin(studio.pluginOrigin))||!/^[a-f0-9]{48}$/i.test(studio.key))throw Error('OpenFilm Studio 返回了不受支持的会话');
  child.on('message',message=>{
   if(closed)return;
   const {id,text,images,model}=message||{};
   if(message?.type==='cancel-model'){controllers.get(id)?.abort();return;}
   if(message?.type!=='model'||!/^[-a-f0-9]{36}$/i.test(id)||controllers.has(id))return;
   const controller=new AbortController();
   controllers.set(id,controller);
   const send=row=>{if(child.connected&&!closed)child.send({type:'model-response',id,...row},()=>{});};
   Promise.resolve().then(()=>{
    if(typeof text!=='string'||!text.trim()||text.length>400000||controllers.size>4)throw Error('剪辑模型请求超出范围');
    return ask({text,images,model,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(180000)])});
   }).then(answer=>send({text:String(answer)}),error=>send({error:/^(?:所选模型已从行舟 API 接口移除，请重新选择|请在行舟 API 接口中选择可用的全局文本模型)$/.test(error?.message)?error.message:'剪辑模型暂未完成，请核对行舟的模型设置后重试'}))
    .finally(()=>controllers.delete(id));
  });
  async function request(route,{method='GET',body,authenticated=true,requestSignal,timeout=15000}={}){
   if(closed||!/^\/api\//.test(route))throw Error('OpenFilm 会话已关闭');
   const address=new URL(route,studio.origin);
   if(address.origin!==studio.origin)throw Error('OpenFilm 接口地址无效');
   const signals=[AbortSignal.timeout(timeout),signal,requestSignal].filter(Boolean);
   const response=await fetch(address,{method,redirect:'error',signal:AbortSignal.any(signals),
    headers:{...(authenticated?{'x-studio-key':studio.key}:{}),...(body===undefined?{}:{'content-type':'application/json'})},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),
   });
   const value=await response.json().catch(()=>null);
   if(!response.ok||!value)throw Error(String(value?.error||'OpenFilm 接口请求失败（'+response.status+'）').slice(0,350));
   return value;
  }
  const health=await request('/api/health',{authenticated:false});
  if(health.product!=='openfilm-studio'||health.version!==installation.version)throw Error('无法确认 OpenFilm Studio 版本');
  const opened=await request('/api/open',{method:'POST',body:{path:directory,fallback:0,now:false}});
  const id=opened.project?.id,url=new URL(opened.url);
  if(!/^[\w-]+$/.test(String(id||''))||await fsp.realpath(opened.project.path)!==directory||
   url.origin!==studio.origin||url.pathname!=='/open'||url.searchParams.get('key')!==studio.key||
   url.searchParams.get('to')!=='/projects/'+encodeURIComponent(id))throw Error('OpenFilm 未打开当前剪辑工程');
  const projectRoute='/api/plugins/film/projects/'+encodeURIComponent(id)+'/';
  void exit.then(()=>stop()).catch(()=>{});
  return {id,pid:child.pid,directory,url:url.href,origins:[studio.origin,studio.filmOrigin,studio.pluginOrigin].filter(Boolean),stop,
   request,projectRequest:(operation,options)=>request(projectRoute+operation,options)};
 }catch(error){await stop();throw error;}
}

const loadFilmParser=installation=>import(pathToFileURL(installation.parser).href);
module.exports={discoverOpenFilm,inspectOpenFilm,startEditingStudio,loadFilmParser,runtimeEnv};
