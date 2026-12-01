const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cfg = require('./cloud-config.public.cjs');
// Endpoint unit tests must not discover or contact the developer's live adapters.
const os=require('node:os');
const originalInterfaces=os.networkInterfaces;
test.before(()=>{os.networkInterfaces=()=>({});});
test.after(()=>{os.networkInterfaces=originalInterfaces;});

// 事故背景：xingzhoufilm.cn 备案未完成期间被腾讯云拦截，
// Electron/Node 的 TLS 连接被 RST，客户端写死单一域名 => 每次退出后都登录不上。
test('公开配置提供多个候选端点，且含 IP 兜底', () => {
  assert.ok(Array.isArray(cfg.ENDPOINTS), 'ENDPOINTS 必须存在');
  assert.ok(cfg.ENDPOINTS.length >= 2, '至少要有主端点与兜底端点');
  assert.ok(cfg.gatewayUrls().every((u) => u.endsWith('/api/gateway')));
  assert.ok(cfg.ENDPOINTS.some((u) => /\d+\.\d+\.\d+\.\d+/.test(u)), '必须有 IP 兜底端点');
  assert.ok(cfg.ENDPOINTS.every((u) => u.startsWith('https://')), '所有端点都必须使用 HTTPS');
  assert.equal(cfg.IP_TLS_CERT_FINGERPRINT.length, 64, 'IP 备用证书必须固定指纹');
  assert.match(fs.readFileSync(path.join(__dirname, cfg.IP_TLS_CA_FILE), 'utf8'), /BEGIN CERTIFICATE/);
});

test('gateway 在首个端点网络失败时自动回退到下一个端点', async () => {
  const svc = require('./cloud-access-service.cjs');
  const realFetch = global.fetch;
  const tried = [];
  global.fetch = async (url) => {
    tried.push(url);
    if (tried.length === 1) { const e = new Error('fetch failed'); e.cause = { code: 'ECONNRESET' }; throw e; }
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
  };
  try {
    const out = await svc.gateway('session', {}, 'tok');
    assert.deepEqual(out, { ok: true });
    assert.ok(tried.length >= 2, '第一个端点失败后必须尝试下一个');
  } finally { global.fetch = realFetch; }
});

test('响应正文读取时 terminated 也会回退到下一个端点', async () => {
  const svc = require('./cloud-access-service.cjs');
  const realFetch = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    if (calls === 1) return { ok: true, status: 200, text: async () => { const error = new TypeError('terminated'); error.cause = { code: 'UND_ERR_SOCKET' }; throw error; } };
    return { ok: true, status: 200, text: async () => JSON.stringify({ recovered: true }) };
  };
  try {
    assert.deepEqual(await svc.gateway('project-get', { projectId: 'p' }, 'tok'), { recovered: true });
    assert.ok(calls >= 2);
  } finally { global.fetch = realFetch; }
});

test('collab-service 复用带回退的 gateway，不再各自写死域名', () => {
  const src = fs.readFileSync(path.join(__dirname, 'collab-service.cjs'), 'utf8');
  assert.match(src, /sharedGateway/);
  assert.doesNotMatch(src, /async function gateway\(/);
});

test('云端暂时不可用时 session 不删除本地 Token', async () => {
  const svc = require('./cloud-access-service.cjs');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'xz-session-'));
  fs.writeFileSync(path.join(dir, 'cloud-session.json'), JSON.stringify({ token: 'keep-me' }));
  const realFetch = global.fetch;
  const https = require('node:https'), realRequest = https.request;
  // An outage must cover both fetch and the native IP fallback, without contacting production.
  https.request = () => { const request = new (require('node:events').EventEmitter)(); request.write = () => {}; request.end = () => queueMicrotask(() => request.emit('error', Object.assign(new Error('offline'), {code:'ECONNRESET'}))); request.destroy = error => queueMicrotask(() => request.emit('error', error)); return request; };
  global.fetch = async () => { const e = new Error('fetch failed'); e.cause = { code: 'ECONNRESET' }; throw e; };
  try {
    await assert.rejects(svc.createCloudAccessService(dir).session(), {code:'CLOUD_SESSION_UNAVAILABLE'});
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'cloud-session.json'), 'utf8')).token, 'keep-me');
  } finally { global.fetch = realFetch; https.request = realRequest; fs.rmSync(dir, { recursive: true, force: true }); }
});
