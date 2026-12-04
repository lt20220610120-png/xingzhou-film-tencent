const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const SITE='https://www.ustori.com',STRUCTURE='/static/main-BbiT6Ux-.js',MAX_BODY=1024*1024,PORT=18764;
const RETIRED='原 Like 域名已停用，需迁移至 UStori';
const STRUCTURE_CHANGED='UStori 网页结构或参数可能已调整，未提交生成，请核对。';
const projectPattern=/^\/projects\/([a-f0-9]{24})\/?$/;
const validIdentity=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const isLegacy=b=>{try{return new URL(b?.projectUrl).origin==='https://likeai.pro';}catch{return false;}};
const shortId=value=>typeof value==='string'&&/^[\w.-]{1,128}$/.test(value);
const unique=(value,check)=>Array.isArray(value)?[...new Set(value.filter(check))]:[];
function models(value){
 const output=new Map();
 for(const row of Array.isArray(value)?value.slice(0,10):[]){
  if(!row||!shortId(row.id)||!['Seedance 2.5 flash','Seedance 2.5'].includes(row.name))continue;
  const ratios=unique(row.aspectRatios,r=>typeof r==='string'&&/^\d{1,3}:\d{1,3}$/.test(r));
  const formats=unique(row.resolutions,r=>typeof r==='string'&&/^\d{2,4}p$/.test(r));
  const durationByResolution=Object.fromEntries(formats.map(res=>[res,unique(row.durationByResolution?.[res],n=>Number.isInteger(n)&&n>=4&&n<=30).sort((a,b)=>a-b)]).filter(([,v])=>v.length));
  const resolutions=Object.keys(durationByResolution),durations=[...new Set(Object.values(durationByResolution).flat())].sort((a,b)=>a-b);
  const {image:maxImages,video:maxVideos,audio:maxAudios,total:maxTotalRefs}=row.maxReferences||{};
  if(!ratios.length||!durations.length||![maxImages,maxVideos,maxAudios].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=100))continue;
  output.set(row.id,{id:row.id,name:row.name,kind:'video',ratios,durations,resolutions,durationByResolution,maxImages,maxVideos,maxAudios,
   ...(Number.isSafeInteger(maxTotalRefs)&&maxTotalRefs>=0&&maxTotalRefs<=300?{maxTotalRefs}:{})});
 }
 return [...output.values()];
}
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const fail=(message,status=400)=>Object.assign(Error(message),{status,beforeSubmission:true});
function projectUrl(value){
 let url;try{url=new URL(String(value));}catch{throw fail('UStori 项目网址无效');}
 if(url.origin==='https://likeai.pro')throw fail(RETIRED,409);
 if(url.origin!==SITE||url.username||url.password||!projectPattern.test(url.pathname))throw fail('请填写 UStori 的具体项目画布网址');
 return SITE+url.pathname.replace(/\/$/,'');
}
function createLikeConnector({root,getOwner,safeStorage,port=PORT,now=Date.now,readReference,allowedRoots=()=>[],waitMs=600000,allowVideoSubmission=false}={}){
 fs.mkdirSync(root,{recursive:true});const stateFile=path.join(root,'connections.json'),credentialFile=path.join(root,'browser-token.enc');
 let state;try{state=JSON.parse(fs.readFileSync(stateFile,'utf8'));if(state.version!==1)throw Error();}catch(e){if(e.code!=='ENOENT'&&fs.existsSync(stateFile))throw fail('UStori 连接记录无法读取，原记录已保留',503);state={version:1,bindings:[],jobs:[]};}
 const persist=()=>{const tmp=stateFile+'.tmp';fs.writeFileSync(tmp,JSON.stringify(state),{mode:0o600});fs.renameSync(tmp,stateFile);};
 let token;if(safeStorage&&!safeStorage.isEncryptionAvailable())throw fail('系统凭据加密不可用，暂不能配对浏览器',503);
 if(fs.existsSync(credentialFile))token=safeStorage?safeStorage.decryptString(fs.readFileSync(credentialFile)):fs.readFileSync(credentialFile,'utf8');
 else{token=crypto.randomBytes(32).toString('hex');fs.writeFileSync(credentialFile,safeStorage?safeStorage.encryptString(token):token,{mode:0o600});}
 const owner=()=>{const id=getOwner?.();if(typeof id!=='string'||!id)throw fail('请先登录行舟账号',401);return hash(id).slice(0,32);};
 const pages=new Map(),requests=new Map(),assets=new Map();let code=null,pairFailures=[],pairedAt=0,server,startPromise,listenerPort;
 const livePages=()=>[...pages.values()].filter(p=>p.seen>now()-95000);
 const bindingFor=id=>{const b=state.bindings.find(b=>b.id===id&&b.ownerKey===owner());if(!b)throw fail('当前账号没有这个画布绑定',403);return b;};
 const matchesPage=(p,b,model,writing)=>p.url===b.projectUrl&&p.canvasId===b.canvasId&&p.accountId===b.accountId&&
  p.structure===STRUCTURE&&p.ready&&(!writing||p.canWrite&&(!model||p.models.some(x=>x.id===model)));
 const pageFor=(b,{model,writing=true,paid=false}={})=>livePages().find(p=>matchesPage(p,b,model,writing)&&(!paid||p.protocol===3));
 function requirePage(b,options){
  if(isLegacy(b))throw fail(RETIRED,409);
  const page=pageFor(b,options);
  if(page)return page;
  const changed=livePages().find(p=>p.url===b.projectUrl&&p.canvasId===b.canvasId&&p.ready);
  if(changed?.accountId!==undefined&&changed.accountId!==b.accountId)throw fail('UStori 网页账号已变化，请切回原账号。',409);
  if(changed&&options?.writing!==false&&!changed.canWrite)throw fail('目标 UStori 画布只读，未提交生成。',409);
  if(options?.paid&&livePages().some(p=>matchesPage(p,b,options.model,true)))throw fail('请在浏览器扩展管理页重新加载 UStori 连接扩展，再提交生成。',409);
  if(changed&&options?.model)throw fail('当前 UStori 画布已无所选型号，未提交生成。',409);
  throw fail('请打开已绑定的 UStori 画布并核对网页结构。',409);
 }
 const publicJob=j=>({id:j.id,status:j.status,nodeId:j.nodeId,taskId:j.taskId,url:j.url,message:j.message,canvasUrl:j.projectUrl});
 const jobCurrent=j=>j.ownerKey===owner();
 function queue(command,binding){const paid=command.op==='submitVideo';const page=requirePage(binding,{model:command.model,writing:paid,paid});const id=crypto.randomUUID();let resolve;const promise=new Promise(r=>resolve=r);const request={id,command,binding,pageId:page.id,ownerKey:binding.ownerKey,resolve,promise,createdAt:now(),delivered:false};requests.set(id,request);return request;}
 function finishRequest(id,result){const r=requests.get(id);if(!r)return;requests.delete(id);if(r.jobId)assets.delete(r.jobId);r.resolve(result);}
 async function wait(request,signal){let timer,abort;const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve({ok:false,uncertain:request.delivered,error:request.delivered?'画布尚未确认，请先到原画布核对；不会自动重复生成':'网页未接收任务，未提交生成'}),waitMs);abort=()=>resolve({ok:false,uncertain:request.delivered,error:'操作已停止，请先核对原画布'});signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();});const result=await Promise.race([request.promise,timeout]);clearTimeout(timer);signal?.removeEventListener('abort',abort);finishRequest(request.id,result);return result;}
 function cleanPages(){for(const[id,p]of pages)if(p.seen<now()-180000)pages.delete(id);for(const[id,b]of assets)if(b.createdAt<now()-1800000)assets.delete(id);}
 const api={
  async start(){if(startPromise)return startPromise;startPromise=new Promise((resolve,reject)=>{server=http.createServer(handle);server.once('error',e=>{startPromise=null;reject(fail(e.code==='EADDRINUSE'?'本机 UStori 连接端口被占用，请关闭旧版连接或重启行舟':'本机 UStori 连接服务启动失败',503));});server.listen(port,'127.0.0.1',()=>{listenerPort=server.address().port;resolve(listenerPort);});});return startPromise;},
  async stop(){for(const r of requests.values())r.resolve({ok:false,uncertain:r.delivered,error:'行舟连接服务已关闭，请核对原画布'});requests.clear();assets.clear();pages.clear();if(server?.listening)await new Promise(resolve=>server.close(resolve));server=null;startPromise=null;},
  status(){
   const key=owner();cleanPages();
   return {submissionEnabled:allowVideoSubmission,listening:!!server?.listening,paired:pairedAt>0||state.paired===true,extensionConnected:livePages().length>0,ownerKey:key,
    extensionNeedsReload:livePages().some(p=>p.protocol===2)&&!livePages().some(p=>p.protocol===3),
    pages:livePages().map(({id,url,canvasId,canvasName,ready,canWrite,models,error})=>({id,url,canvasId,canvasName,ready,canWrite,models,error})),
    bindings:state.bindings.filter(b=>b.ownerKey===key).map(b=>{
     const page=pageFor(b);
     return {...b,legacy:isLegacy(b),...(page?{models:page.models}:{}),connected:!!page};
    })};
  },
  pairing(){owner();code={value:crypto.randomInt(10000000,99999999).toString(),expiresAt:now()+600000};return {code:code.value,expiresAt:code.expiresAt};},
  bind({projectUrl:url,canvasId,pageId,name}){
   const key=owner();url=projectUrl(url);
   const page=livePages().find(p=>p.id===pageId&&p.url===url&&p.canvasId===canvasId&&p.ready&&p.canWrite);
   if(!page)throw fail('请先在浏览器打开该 UStori 项目的可编辑画布。');
   if(!page.models.length)throw fail(STRUCTURE_CHANGED,409);
   const existing=state.bindings.find(b=>b.ownerKey===key&&b.projectUrl===url&&b.canvasId===canvasId&&b.accountId===page.accountId);
   if(existing){existing.models=page.models;persist();return {...existing,connected:true};}
   const b={id:crypto.randomUUID(),ownerKey:key,projectUrl:url,canvasId,canvasName:page.canvasName,accountId:page.accountId,
    name:String(name||`UStori · ${page.canvasName||'画布'}`).slice(0,120),models:page.models};
   state.bindings.push(b);persist();return {...b,connected:true};
  },
  async submit(input){
   if(input.signal?.aborted)throw fail('本次操作已取消，未提交生成');
   const b=bindingFor(input.likeBindingId);
   if(isLegacy(b))throw fail(RETIRED,409);
   if(input.likeOwnerKey!==b.ownerKey)throw fail('UStori 连接属于另一个行舟账号，请重新绑定',403);
   if(!allowVideoSubmission)throw fail('UStori 候选版等待官网画布核验，可连接和查看模型，生成未提交。',409);
   if(typeof input.id!=='string'||!input.id)throw fail('缺少本次任务身份');
   const old=state.jobs.find(j=>j.id===input.id);
   if(old){if(!jobCurrent(old)||old.bindingId!==b.id)throw fail('任务不属于当前绑定',403);return publicJob(old);}
   const page=requirePage(b,{model:input.model,paid:true});
   const chosen=page.models.find(row=>row.id===input.model);
   if(input.kind!=='video'||!chosen||!chosen.ratios.includes(input.ratio)||!chosen.durationByResolution[input.resolution]?.includes(input.duration)){
    throw fail('画幅、时长或分辨率不在当前 UStori 网页型号范围内');
   }
   if(typeof input.prompt!=='string'||!input.prompt.trim()||input.prompt.length>200000)throw fail('视频提示词无效');
   const refs=input.references||[];
   if(!Array.isArray(refs)||refs.some(r=>!['image','audio','video'].includes(r.kind))||
    refs.filter(r=>r.kind==='image').length>chosen.maxImages||refs.filter(r=>r.kind==='audio').length>chosen.maxAudios||
    refs.filter(r=>r.kind==='video').length>chosen.maxVideos||(chosen.maxTotalRefs!=null&&refs.length>chosen.maxTotalRefs))throw fail('参考素材类型或数量超限');
   for(const ref of refs){if(ref.filePath){const resolved=fs.realpathSync(ref.filePath);if(!allowedRoots().some(root=>{const relative=path.relative(fs.realpathSync(root),resolved);return relative&&!relative.startsWith('..')&&!path.isAbsolute(relative);}))throw fail('参考文件必须位于当前行舟资料目录，请重新导入');const stat=fs.statSync(resolved);if(!stat.isFile()||stat.size>100*1024*1024)throw fail('参考素材过大或不可读取');}else if(!/^https:\/\//i.test(ref.url||''))throw fail('参考素材地址无效');}
   const j={id:input.id,ownerKey:b.ownerKey,bindingId:b.id,projectUrl:b.projectUrl,canvasId:b.canvasId,accountId:b.accountId,model:input.model,status:'prepared',createdAt:now()};state.jobs.push(j);persist();assets.set(j.id,{refs,createdAt:now()});const request=queue({op:'submitVideo',jobId:j.id,model:input.model,prompt:input.prompt,params:{aspect_ratio:input.ratio,duration:input.duration,resolution:input.resolution},references:refs.map((r,index)=>({kind:r.kind,index,name:path.basename(r.name||r.filePath||'reference')}))},b);request.jobId=j.id;request.signal=input.signal;
   const response=await wait(request,input.signal);if(!jobCurrent(j))throw Object.assign(Error('行舟账号已切换，原任务记录已保留'),{beforeSubmission:!request.delivered,likeCanvasUrl:j.projectUrl});if(!response.ok){j.status=response.uncertain?'uncertain':'failed';j.message=String(response.error||'UStori 任务未确认').slice(0,500);persist();throw Object.assign(Error(j.message),{beforeSubmission:!response.uncertain,likeJobId:j.id,likeCanvasUrl:j.projectUrl});}Object.assign(j,response.result,{status:response.result.status||'submitted'});persist();return publicJob(j);
  },
  async query(input){const j=state.jobs.find(j=>j.id===input.likeJobId||j.id===input.id);if(!j||!jobCurrent(j))throw fail('当前账号没有这个 UStori 任务',403);if(['success','failed'].includes(j.status))return publicJob(j);const b=bindingFor(j.bindingId);if(isLegacy(b)){j.message=RETIRED+'。旧任务请按原项目编号核对。';return publicJob({...j,status:'uncertain'});}const r=queue({op:'taskStatus',jobId:j.id,nodeId:j.nodeId,taskId:j.taskId},b),response=await wait(r,input.signal);if(!jobCurrent(j))throw fail('账号已切换',403);if(response.ok){Object.assign(j,response.result);persist();}else j.message=response.error;return publicJob(j);},
  async download(job,dir){const result=await api.query(job);if(result.status!=='success'||!result.url)throw Error('UStori 原任务尚未返回视频，请刷新原任务');const {downloadToFile}=require('./media-service.cjs');return {filePath:await downloadToFile(result.url,dir,'mp4',{signal:job.signal}),url:result.url};},
  port:()=>listenerPort,
 };
 async function json(req){let size=0;const chunks=[];for await(const part of req){size+=part.length;if(size>MAX_BODY)throw fail('连接消息过大',413);chunks.push(part);}try{return JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');}catch{throw fail('连接消息格式无效');}}
 async function handle(req,res){const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));};try{if(req.headers.host!==`127.0.0.1:${listenerPort}`)throw fail('连接来源无效',403);const origin=req.headers.origin;if(origin&&!/^chrome-extension:\/\/[a-p]{32}$/.test(origin))throw fail('仅允许配对的浏览器扩展连接',403);if(origin){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');}res.setHeader('Access-Control-Allow-Headers','Authorization,Content-Type');res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');res.setHeader('Access-Control-Allow-Private-Network','true');if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}const u=new URL(req.url,'http://127.0.0.1');if(req.method==='POST'&&u.pathname==='/pair'){const p=await json(req);pairFailures=pairFailures.filter(t=>t>now()-60000);if(pairFailures.length>=5)throw fail('配对尝试过多，请稍后再试',429);if(!code||code.expiresAt<=now()||p.code!==code.value){pairFailures.push(now());throw fail('配对码无效或已过期',403);}owner();code=null;pairedAt=now();state.paired=true;persist();return send(200,{token});}
   if(req.headers.authorization!==`Bearer ${token}`)throw fail('扩展未配对，请在行舟生成配对码',403);owner();
   if(req.method==='POST'&&u.pathname==='/poll'){
    const p=await json(req);
    if(![2,3].includes(p.version))throw fail('请在浏览器扩展管理页重新加载 UStori 连接组件。',426);
    if(!Array.isArray(p.pages)||p.pages.length>30)throw fail('网页状态无效');
    cleanPages();
    const seenIds=new Set(p.pages.map(page=>page?.id));
    for(const id of pages.keys())if(!seenIds.has(id))pages.delete(id);
    for(const row of p.pages){
     if(!row||typeof row.id!=='string'||!/^\d+:[\w-]{1,96}$/.test(row.id))continue;
     let url;
     try{url=projectUrl(row.url);}catch{
      if(typeof row.url==='string'&&/^https:\/\/www\.ustori\.com\/all-projects\/?(?:[?#].*)?$/.test(row.url))
       pages.set(row.id,{id:row.id,ready:false,models:[],error:'当前在 UStori 项目列表页，请先进入具体项目并打开目标画布。',seen:now()});
      continue;
     }
     const ready=row.ready===true&&row.structure===STRUCTURE&&validIdentity(row.accountId)&&shortId(row.canvasId);
     pages.set(row.id,{id:row.id,url,canvasId:ready?row.canvasId:undefined,canvasName:String(row.canvasName||'').slice(0,100),
      accountId:ready?row.accountId:undefined,structure:row.structure,protocol:p.version,ready,canWrite:ready&&row.canWrite===true,
      models:ready?models(row.models):[],error:ready?'':STRUCTURE_CHANGED,seen:now()});
    }
    const commands=[],busyPages=new Set([...requests.values()].filter(r=>r.delivered).map(r=>r.pageId));
    for(const r of requests.values()){
     if(r.delivered||r.ownerKey!==owner()||!seenIds.has(r.pageId)||busyPages.has(r.pageId)||r.signal?.aborted||r.createdAt+waitMs<=now())continue;
     const page=pages.get(r.pageId);
     const paid=r.command.op==='submitVideo';
     if(!page||paid&&page.protocol!==3||!matchesPage(page,r.binding,r.command.model,paid))continue;
     busyPages.add(r.pageId);r.delivered=true;
     if(r.jobId){const j=state.jobs.find(j=>j.id===r.jobId);j.status='uncertain';persist();}
     const {projectUrl,canvasId,accountId}=r.binding;
     commands.push({id:r.id,pageId:r.pageId,projectUrl,projectId:projectPattern.exec(new URL(projectUrl).pathname)[1],
      canvasId,accountId,deadline:r.createdAt+waitMs,...r.command});
    }
    return send(200,{commands});
   }
   if(req.method==='POST'&&['/node','/authorize'].includes(u.pathname)){
    const p=await json(req),r=requests.get(p.id);
    if(!r||!r.delivered||r.command.op!=='submitVideo'||r.command.jobId!==p.jobId||r.signal?.aborted||
       r.ownerKey!==owner()||r.createdAt+waitMs<=now()||!shortId(p.nodeId))throw fail('本次提交授权已结束，请核对原画布',409);
    const page=pages.get(r.pageId);
    if(!page||page.protocol!==3||!matchesPage(page,r.binding,r.command.model,true))throw fail('UStori 项目、画布或网页账号已变化，未提交生成',409);
    const job=state.jobs.find(j=>j.id===p.jobId);
    if(u.pathname==='/node'){
     if(job.nodeId&&job.nodeId!==p.nodeId)throw fail('原节点已变化，未提交生成',409);
     job.nodeId=p.nodeId;persist();
    }else{
     if(job.nodeId!==p.nodeId||job.authorized)throw fail('原节点或本次单次授权无效，请核对原画布',409);
     job.authorized=true;persist();
    }
    return send(200,{ok:true});
   }
   if(req.method==='POST'&&u.pathname==='/reply'){const p=await json(req),r=requests.get(p.id);if(!r||!r.delivered||r.ownerKey!==owner())throw fail('连接任务不存在或账号已变化',409);const result=p.result||{};const existing=state.jobs.find(j=>j.id===r.command.jobId);if((result.nodeId&&existing?.nodeId&&result.nodeId!==existing.nodeId)||(result.taskId&&existing?.taskId&&result.taskId!==existing.taskId))throw fail('回执与原节点不匹配',409);if(p.ok){if(!['submitted','running','success','failed','uncertain'].includes(result.status))throw fail('任务状态无效');for(const key of ['nodeId','taskId','message'])if(result[key]!==undefined&&typeof result[key]!=='string')throw fail('任务回执无效');if(result.url){const url=new URL(result.url);if(url.protocol!=='https:'||url.username||url.password)throw fail('视频结果地址无效');}}finishRequest(p.id,{ok:p.ok===true,result:Object.fromEntries(['status','nodeId','taskId','url','message'].filter(key=>result[key]!==undefined).map(key=>[key,result[key]])),uncertain:p.uncertain!==false,error:String(p.error||'').slice(0,500)});return send(200,{ok:true});}
   if(req.method==='GET'&&u.pathname==='/asset'){const request=requests.get(u.searchParams.get('id'));const j=state.jobs.find(j=>j.id===u.searchParams.get('jobId')),bundle=j&&assets.get(j.id),index=Number(u.searchParams.get('index'));if(!j||!jobCurrent(j)||request?.jobId!==j.id||!request.delivered||request.signal?.aborted||request.createdAt+waitMs<=now()||!pages.has(request.pageId)||!matchesPage(pages.get(request.pageId),request.binding,request.command.model,true)||!bundle||bundle.createdAt<now()-1800000||!Number.isInteger(index)||!bundle.refs[index])throw fail('本次参考素材已失效，请重新核对任务',404);const ref=bundle.refs[index];bundle.cache||={};const result=bundle.cache[index]||(readReference?await readReference(ref):ref.filePath?{bytes:await fs.promises.readFile(ref.filePath),mime:({'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.wav':'audio/wav','.mp3':'audio/mpeg','.mp4':ref.kind==='audio'?'audio/mp4':'video/mp4','.mov':'video/quicktime','.webm':'video/webm','.m4a':'audio/mp4','.aac':'audio/aac','.ogg':'audio/ogg','.flac':'audio/flac'})[path.extname(ref.filePath).toLowerCase()]||'application/octet-stream'}:await require('./media-network.cjs').readMediaBytes(ref.url));if(result.bytes.length>100*1024*1024)throw fail('单个参考素材超过100MB');bundle.cache[index]=result;const offset=Number(u.searchParams.get('offset')||0);if(!Number.isSafeInteger(offset)||offset<0||offset>result.bytes.length)throw fail('素材读取位置无效');const chunk=result.bytes.subarray(offset,offset+384*1024);if(offset+chunk.length>=result.bytes.length)delete bundle.cache[index];res.writeHead(200,{'Content-Type':result.mime||'application/octet-stream','Content-Length':chunk.length,'X-Total-Length':result.bytes.length,'Cache-Control':'no-store'});return res.end(chunk);}
   throw fail('连接操作不存在',404);
  }catch(e){if(!res.headersSent)send(e.status||500,{error:e.status?e.message:'本机连接暂不可用，请重新检查'});else res.end();}}
 return api;
}
module.exports={createLikeConnector,PORT,STRUCTURE};
