const http = require('node:http');
const { brotliCompress, constants, gzip, gunzipSync } = require('node:zlib');
const MAX_JSON_BYTES = 64 * 1024 * 1024;
const { readConfig } = require('./config.cjs');
const { createRepository } = require('./postgres-repository.cjs');
const { createMailer } = require('./mailer.cjs');
const { login, register, session, sendEmailCode, unlock, recover, tokenHash } = require('./auth.cjs');
const { handleAction } = require('./collab.cjs');
const { handleAdminAction } = require('./admin.cjs');
const { createCosSigner } = require('./cos.cjs');
const { handleMediaAction } = require('./media.cjs');
const {createRuntimeMonitor,cloudGatewayIncident}=require('./runtime-monitor.cjs');
const {openRuntimeIncidents,incidentFilters}=require('./runtime-incidents.cjs');

const PUBLIC_ACTIONS = new Set(['login', 'register', 'send-email-code', 'recover']);
const LARGE_PROJECT_COMPRESSION = {
  params: {[constants.BROTLI_PARAM_QUALITY]: 6, [constants.BROTLI_PARAM_LGWIN]: 24},
};
function acceptsEncoding(header, encoding) {
  return String(header || '').toLowerCase().split(',').some(item => {
    const [name, ...parameters] = item.trim().split(';');
    const quality = parameters.find(parameter => /^\s*q\s*=/.test(parameter));
    return name.trim() === encoding && (quality === undefined || Number(quality.split('=')[1]) > 0);
  });
}

function createServer(env = process.env, deps = {}) {
  const config = readConfig(env);
  const repository = deps.repository || createRepository(config.databaseUrl, {poolSize:config.poolSize});
  const licensing=repository.licenseState?require('./software-license-service.cjs').createLicenseService(repository):null;
  const licenseTraffic=new Map();
  const mailer = deps.mailer !== undefined ? deps.mailer : createMailer(env);
  const incidents=deps.runtimeIncidents||(env.RUNTIME_INCIDENT_DASHBOARD==='1'?openRuntimeIncidents({
    databaseUrl:config.databaseUrl,mailer,recipient:env.RUNTIME_INCIDENT_EMAIL,logger:deps.logger,
  }):null);
  const monitor=deps.runtimeMonitor||createRuntimeMonitor({dsn:env.RUNTIME_MONITOR_DSN,version:env.RUNTIME_MONITOR_VERSION,incidents});
  const cosSigner = deps.cosSigner !== undefined ? deps.cosSigner : createCosSigner(env);
  const smallMediaRelay = deps.smallMediaRelay || (cosSigner?.verifyProjectDownload && env.COS_SMALL_MEDIA_RELAY !== '0'
    ? require('./small-media-relay.cjs').createSmallMediaRelay({signer:cosSigner}) : null);
  const referenceStore=deps.referenceStore || (cosSigner?require('./generation-references.cjs').createGenerationReferenceStore({directory:env.GENERATION_REFERENCE_DIR||require('node:path').join(process.cwd(),'var','generation-references'),signer:cosSigner}):null);
  const imagePreview = deps.imagePreview || (env.COS_PREVIEW_ENABLED === '1' && cosSigner
    ? require('./image-preview.cjs').createImagePreview({host:cosSigner.host,
      directory:env.COS_PREVIEW_CACHE_DIR || require('node:path').join(process.cwd(),'var','image-previews')}) : null);
  const traffic = new Map(); let trafficSince=Date.now();
  const identity=require('./win-ai-identity.cjs').createWinAIIdentity({repository,clientSecret:env.WIN_AI_OAUTH_CLIENT_SECRET,lookup:deps.winAILookup||require('./win-ai-lookup.cjs').createWinAILookup(env)});
  const identityHttp=require('./win-ai-identity.cjs').createWinAIHttpHandler(identity);
  const webAuth=require('./win-ai-web-auth.cjs').createWinAIWebAuth({repository,identity,mailer});
  const protectedSkills=deps.protectedSkills||require('./protected-skills.cjs').createProtectedSkills({directory:env.PROTECTED_SKILLS_DIR});
  const server=http.createServer((request, response) => {
    if(request.url?.startsWith('/api/win-ai/web/')){void webAuth(request,response);return;}
    if(request.url?.startsWith('/api/win-ai/')){void identityHttp(request,response);return;}
    if(require('./update-download.cjs').serveUpdate(request,response,env.UPDATE_FILES_DIR||'/opt/xingzhou-updates'))return;
    if (request.method === 'GET' && request.url === '/healthz') {
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ ok: true, service: 'xingzhou-cloud-backend' }));
      return;
    }
    if (request.method === 'POST' && request.url === '/api/gateway') {
      let chunks = [], received = 0, tooLarge = false;
      request.on('data', (chunk) => {
        if (tooLarge) return;
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        chunks.push(bytes); received += bytes.length;
        if (received > MAX_JSON_BYTES) { tooLarge = true; chunks = []; }
      });
      request.on('end', async () => {
        if (tooLarge) {
          response.writeHead(413, { 'content-type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ error: '项目数据过大，请分批保存或精简后重试' }));
          return;
        }
        let rawBuffer = Buffer.concat(chunks), raw = '';
        try {
          if (String(request.headers['content-encoding'] || '').toLowerCase() === 'gzip') {
            rawBuffer = gunzipSync(rawBuffer, { maxOutputLength: MAX_JSON_BYTES });
          }
          raw = rawBuffer.toString('utf8');
        } catch {
          response.writeHead(413, { 'content-type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ error: '项目数据过大或压缩内容无效，请精简后重试' }));
          return;
        }
        let authenticated=false;
        const send = (result) => {
          const operation=authenticated&&cloudGatewayIncident(payload?.action,result.status);
          if(operation)monitor.cloud({operation,status:result.status});
          let data = Buffer.from(JSON.stringify(result.body));
          const rawBytes=data.length;
          // An opt-in POST protocol, not HTTP 304: authenticate and read current
          // data first, then omit an unchanged body. Older clients keep full JSON.
          if(result.status===200 && request.headers['x-xingzhou-snapshot']==='1'
            && ['project-get','project-list','director-project-get','director-project-list'].includes(payload?.action)) {
            const revision=require('node:crypto').createHash('sha256').update(data).digest('hex');
            const snapshot=request.headers['x-xingzhou-known-revision']===revision
              ? {revision,unchanged:true} : {revision,value:result.body};
            data=Buffer.from(JSON.stringify({_xzSnapshot:snapshot}));
          }
          const finish = (body, encoding) => {
            if (response.destroyed) return;
            response.writeHead(result.status, {
              'content-type': 'application/json; charset=utf-8',
              'content-length': body.length,
              'cache-control': 'no-store',
              vary: 'Accept-Encoding',
              ...(encoding ? { 'content-encoding': encoding } : {}),
            });
            response.end(body);
            if(env.TRAFFIC_METRICS_ENABLED==='1') {
              const name=String(payload?.action||'login').replace(/[^a-z-]/g,'').slice(0,50);
              const metric=traffic.get(name)||{requests:0,rawBytes:0,sentBytes:0};
              metric.requests++;metric.rawBytes+=rawBytes;metric.sentBytes+=body.length;traffic.set(name,metric);
              if(Date.now()-trafficSince>=60000) {
                (deps.logger||console).log('gateway_traffic',Object.fromEntries(traffic));traffic.clear();trafficSince=Date.now();
              }
            }
          };
          const encodings = request.headers['accept-encoding'];
          const gzipOrPlain = () => {
            if (data.length > 1024 && acceptsEncoding(encodings, 'gzip')) {
              gzip(data, (error, compressed) => error ? finish(data) : finish(compressed, 'gzip'));
            } else finish(data);
          };
          // A full project repeats prompt and asset records across versions.
          // The larger window can reuse those records without changing the JSON.
          if (result.status === 200 && payload?.action === 'project-get' && data.length >= 1024 * 1024
              && acceptsEncoding(encodings, 'br')) {
            brotliCompress(data, LARGE_PROJECT_COMPRESSION, (error, compressed) => {
              if (error) gzipOrPlain();
              else finish(compressed, 'br');
            });
          } else gzipOrPlain();
        };
        let payload;
        try { payload = JSON.parse(raw || '{}'); } catch { return send({ status: 400, body: { error: 'invalid_json' } }); }
        if(!payload||typeof payload!=='object'||Array.isArray(payload))return send({status:400,body:{error:'请求正文必须是 JSON 对象'}});
        const action = String(payload.action || 'session');
        const bearer = String(request.headers.authorization || '').replace(/^Bearer\s+/i, '');
        try {
          // Nginx appends the socket peer; earlier entries may be attacker supplied.
          const forwarded = String(request.headers['x-forwarded-for']||'').split(',').at(-1).trim();
          const remote = request.socket.remoteAddress||'unknown';
          const clientAddress = env.TRUST_PROXY==='1' && /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(remote) && forwarded ? forwarded : remote;
          const preAuthLicenseUser=licensing&&action.startsWith('license-')&&bearer?await repository.findBySession(tokenHash(bearer)):null;
          if(licensing&&(PUBLIC_ACTIONS.has(action)||action.startsWith('license-'))){
            const now=Date.now(),isChallenge=action==='license-challenge',isAuthenticated=Boolean(preAuthLicenseUser),group=isChallenge?'challenge':isAuthenticated?'user':'auth',key=(group==='user'?'user:'+preAuthLicenseUser.id:clientAddress)+':'+group;
            if(licenseTraffic.size>5000)for(const [k,v]of licenseTraffic)if(v.until<now)licenseTraffic.delete(k);
            let count=licenseTraffic.get(key);if(!count||count.until<now){count={n:0,until:now+60000};licenseTraffic.set(key,count);}
            if(++count.n>(group==='challenge'?600:group==='user'?600:120))return send({status:429,body:{error:'请求过于频繁，请一分钟后重试'}});
          }
          if(licensing&&action.startsWith('license-')){
            const u=preAuthLicenseUser;
            if(u?.banned)return send({status:403,body:{error:'账号已停用'}});
            return send({status:200,body:await licensing.publicAction(action,payload,bearer,u)});
          }
          if (action === 'login'||action==='register') {
            const key=licensing&&payload._licenseProof?await licensing.device(action,payload,''):null;
            if(licensing&&action==='register'&&(!key||!await repository.licensePending(payload._licenseActivation,key)))return send({status:403,body:{error:'请先验证有效卡密，再注册账号'}});
            if(action==='register'){
              if(!licensing)return send(await register(payload,repository));
              const created=await repository.registerAndRedeem(payload,key,payload._licenseActivation);
              return send({status:200,body:{token:created.token,account:require('./auth.cjs').publicAccount(created.user),license:await licensing.decision(created.user,key)}});
            }
            const establish=licensing?(u,t)=>licensing.establishSession(u,t,key,payload._licenseActivation):undefined;
            return send(await login(payload,repository,establish));
          }
          if (action === 'send-email-code') return send(await sendEmailCode(payload, repository, mailer));
          if (action === 'recover') return send(await recover(payload, repository));
          if (action === 'session') {const result=await session(bearer,repository);if(licensing&&result.status===200)await licensing.authorize(action,payload,bearer,result.body.account);return send(result);}

          const user = await repository.findBySession(tokenHash(bearer));
          if (!user) return send({ status: 401, body: { error: '请先登录账号' } });
          if (user.banned) return send({ status: 403, body: { error: '账号已被停用' } });
          authenticated=true;
          if(action==='runtime-incident'){
            if(monitor.enabled)monitor.client(payload.incident,user.id);
            return send({status:202,body:{ok:true}});
          }
          const license=licensing?await licensing.authorize(action,payload,bearer,user):null;
          if(action==='admin-runtime-incidents'){
            if(user.is_admin!==true)return send({status:403,body:{error:'需要管理员权限'}});
            const filters=incidentFilters(payload);
            try{
              if(!incidents)throw Error();
              return send({status:200,body:await incidents.list(filters)});
            }catch{return send({status:503,body:{error:'运行故障记录暂时无法读取，请刷新重试'}});}
          }
          if(licensing&&action.startsWith('admin-license-'))return send({status:200,body:await licensing.admin(action,payload,user)});
          if(Array.isArray(user.roles)&&user.roles.length===0&&!user.is_admin&&!user.is_producer&&!['logout','win-ai-entry','profile-update','unlock'].includes(action))return send({status:403,body:{error:'当前账号可使用 Win AI；影视工作权限需由管理员开通'}});
          if (action === 'logout') { await repository.deleteSession(tokenHash(bearer)); return send({ status: 200, body: { ok: true } }); }
          if (action === 'win-ai-entry') return send({status:200,body:{ticket:await identity.issue(tokenHash(bearer),payload.challenge),expiresIn:60}});
          if(action==='profile-update')return send(await require('./profile.cjs').updateProfile(payload,user,repository));
          if (action === 'unlock') return send(await unlock(payload, user, repository));
          if(['protected-skill-start','protected-skill-status','protected-skill-cancel'].includes(action))return send(await protectedSkills(action,payload,user));
          if(['generation-reference-upload-url','generation-reference-list','generation-reference-cleanup','generation-reference-uploaded','generation-reference-release'].includes(action)){
            if(!referenceStore)return send({status:503,body:{error:'临时素材服务尚未配置'}});
            const method=({'generation-reference-upload-url':'issue','generation-reference-list':'list','generation-reference-cleanup':'cleanup','generation-reference-uploaded':'uploaded','generation-reference-release':'release'})[action];
            try{return send({status:200,body:await (method==='list'?referenceStore.list(user):referenceStore[method](payload,user))});}catch(error){return send({status:error.status||503,body:{error:error.status?error.message:'临时素材服务暂不可用，请重试'}});}
          }
          if (action.startsWith('admin-')) return send(await handleAdminAction(action, payload, user, repository));
          if (action === 'media-read-small') {
            return send({status:200,body:smallMediaRelay ? await smallMediaRelay(payload,user,repository) : {route:'disabled'}});
          }
          if (action.startsWith('voice-slot')) return send(await require('./voice-slots-repository.cjs').handleVoiceAction(action,payload,user,repository,cosSigner,{readOnly:license?.allowed===false}));
          if (action.startsWith('media-')) return send(await handleMediaAction(action, payload, user, repository, cosSigner));
          return send(await handleAction(action, payload, user, repository, cosSigner, imagePreview,{readOnly:license?.allowed===false}));
        } catch (error) {
          if([400,401,403,404,409,410,413,422,423,429].includes(error?.status))return send({status:error.status,body:{error:error.message}});
          if(error?.code==='22P02'||error?.code==='22003')return send({status:400,body:{error:'编号或数值无效，请核对后重试'}});
          if(['asset-create','asset-update'].includes(action)&&error?.code==='23505')return send({status:409,body:{error:'这个项目已有同名资产，请更换名称'}});
          // Log only operation and database code, never prompts, tokens or SQL values.
          (deps.logger || console).error('gateway_failed', { action, code: error?.code || 'unknown' });
          const message = action === 'asset-update' ? '提示词保存失败，编辑内容仍保留，请稍后重试保存' : '云端服务暂时不可用，请稍后重试';
          return send({ status: 503, body: { error: message } });
        }
      });
      return;
    }
    response.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ error: 'not_found' }));
  });
  let referenceTimer;
  if(referenceStore){server.on('listening',()=>{const clean=()=>referenceStore.prune().catch(()=>{});clean();referenceTimer=setInterval(clean,10*60*1000);referenceTimer.unref();});server.on('close',()=>clearInterval(referenceTimer));}
  if(repository.pruneExpiredBusinessRecords){
    let maintenanceTimer, running=false;
    const clean=async()=>{
      if(running)return;
      running=true;
      try { await repository.pruneExpiredBusinessRecords(); }
      catch(error) { (deps.logger||console).error('business_record_cleanup_failed',{code:error.code||'unknown'}); }
      finally { running=false; }
    };
    server.on('listening',()=>{maintenanceTimer=setInterval(clean,10*60*1000);maintenanceTimer.unref();});
    server.on('close',()=>clearInterval(maintenanceTimer));
  }
  if(cosSigner?.signDelete&&repository.cleanupAssetImages){
    let cleanupTimer,running=false;
    const clean=async()=>{
      if (running) return;
      running=true;
      try { await repository.cleanupAssetImages(cosSigner); }
      catch(error) { (deps.logger||console).error('asset_image_cleanup_failed',{code:error.code||'unknown'}); }
      finally { running=false; }
    };
    server.on('listening',()=>{void clean();cleanupTimer=setInterval(clean,60000);cleanupTimer.unref();});
    server.on('close',()=>clearInterval(cleanupTimer));
  }
  if(incidents?.close){
    let timer;
    server.on('listening',()=>{timer=setInterval(()=>void incidents.prune().catch(()=>{}),60*60*1000);timer.unref();});
    server.on('close',()=>{clearInterval(timer);void incidents.close().catch(()=>{});});
  }
  server.runtimeMonitor=monitor;
  return server;
}

if (require.main === module) {
  const config = readConfig();
  const server=createServer(process.env);
  process.on('uncaughtExceptionMonitor',()=>server.runtimeMonitor.cloud({operation:'uncaught'}));
  server.listen(config.port, '0.0.0.0', () => {
    process.stdout.write(`xingzhou-cloud-backend listening on ${config.port}\n`);
  });
}

module.exports = { createServer };
