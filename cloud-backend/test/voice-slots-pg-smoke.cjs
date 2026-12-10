const assert = require('node:assert/strict');
const {createHash, randomUUID} = require('node:crypto');
const {once} = require('node:events');
const {readFile} = require('node:fs/promises');
const {createServer: createHttpServer} = require('node:http');
const {Pool} = require('pg');
const {createRepository} = require('../src/postgres-repository.cjs');
const {createServer} = require('../src/server.cjs');

function wave(amplitude) {
  const count = 800;
  const bytes = Buffer.alloc(44 + count * 2);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(16000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++) bytes.writeInt16LE(i % 2 ? amplitude : -amplitude, 44 + i * 2);
  return bytes;
}

async function bind(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

async function close(server) {
  if (!server?.listening) return;
  const closed = once(server, 'close');
  server.close();
  server.closeAllConnections();
  await closed;
}

function objectStore() {
  const objects = new Map();
  const http = createHttpServer((request, response) => {
    const item = objects.get(new URL(request.url, 'http://127.0.0.1').pathname.slice(1));
    if (!item) { response.writeHead(404); return response.end(); }
    const {bytes, mime, advertisedSize = bytes.length} = item;
    const match = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range || '');
    const first = Number(match?.[1] || 0);
    const last = Math.min(Number(match?.[2] ?? bytes.length - 1), bytes.length - 1);
    if (first > last) { response.writeHead(416); return response.end(); }
    const data = bytes.subarray(first, last + 1);
    response.writeHead(match ? 206 : 200, {
      'content-type': mime, 'content-length': !match && request.method === 'HEAD' ? advertisedSize : data.length,
      ...(match ? {'content-range': `bytes ${first}-${last}/${advertisedSize}`} : {}),
    });
    response.end(request.method === 'HEAD' ? undefined : data);
  });
  return {objects, http};
}

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const child = {name: '小禾', characterName: '小禾', ageStage: 'child', manual: true, sceneIds: ['1-1']};
const elder = {...child, ageStage: 'elder', sceneIds: ['1-2']};

async function run() {
  const socket = process.env.VOICE_TEST_PG_SOCKET || '';
  const database = process.env.VOICE_TEST_PG_DATABASE || '';
  assert.match(socket, /^\/tmp\/xz-voice-242\.[A-Za-z0-9]+\/socket$/, 'Use the private Unix socket of a throwaway instance');
  assert.match(database, /^xz_voice_test_[a-z0-9_]+$/, 'Use an empty test database');
  const pool = new Pool({host: socket, port: 5432, database, user: 'voice_smoke', connectionTimeoutMillis: 5000});
  const store = objectStore();
  let gateway;
  try {
    const probe = await pool.query("select current_database() as db, inet_server_addr() as address, to_regclass('public.app_users') as users");
    assert.deepEqual(probe.rows, [{db: database, address: null, users: null}]);
    const migration = await readFile(require.resolve('../migrations/20261210-collab-voice-slots.sql'), 'utf8');
    const schema = await readFile(require.resolve('../schema.sql'), 'utf8');
    await pool.query(schema.replaceAll('\r\n', '\n').replace(migration.replaceAll('\r\n', '\n').trim(), ''));
    assert.equal((await pool.query("select to_regclass('public.collab_voice_slots') as slots")).rows[0].slots, null);
    await pool.query(migration);
    await pool.query(migration);
    const repo = createRepository('', {pool});
    async function account(username, exempt = true) {
      const user = await repo.createUser({username, displayName: username, email: `${username}@example.invalid`,
        passwordHash: 'synthetic', role: 'director', isAdmin: false, isProducer: false});
      if (exempt) await pool.query("insert into software_license_exemptions(user_id,reason) values($1,'synthetic')", [user.id]);
      return {...user, token: await repo.createSession(user.id, randomUUID())};
    }
    const [owner, editor, outsider, unlicensed] = await Promise.all([
      account('voice_owner'), account('voice_editor'), account('voice_outsider'), account('voice_read_only', false),
    ]);
    const origin = await bind(store.http);
    const signDownload = ({objectKey}) => ({objectKey, url: `${origin}/${objectKey}`});
    const cosSigner = {signDownload, signDelete: input => ({...signDownload(input), method: 'DELETE', authorization: 'isolated'}),
      signUpload: ({objectKey, contentType}) => ({
      ...signDownload({objectKey}), contentType, authorization: 'isolated', expiresAt: Date.now() + 60_000,
    })};
    gateway = createServer({API_SECRET: 'synthetic', DATABASE_URL: 'postgres://127.0.0.1/unused'}, {repository: repo, cosSigner, mailer: null});
    const baseUrl = await bind(gateway);
    let projectId;
    async function project(user = owner, genre = '') {
      const id = randomUUID();
      await pool.query('insert into collab_projects(id,name,owner_id,genre) values($1,$2,$3,$4)', [id, 'Synthetic voice project', user.id, genre]);
      return id;
    }
    async function addMember(id, user) {
      await pool.query("insert into collab_members(project_id,user_id,username,role) values($1,$2,$3,'collaborator')", [id, user.id, user.username]);
    }
    async function call(action, body = {}, user = owner, status = 200) {
      const response = await fetch(`${baseUrl}/api/gateway`, {method: 'POST', redirect: 'error',
        headers: {'content-type': 'application/json', authorization: `Bearer ${user.token}`},
        body: JSON.stringify({action, projectId, ...body})});
      const reply = await response.json();
      if (status !== null) assert.equal(response.status, status, `${action}: ${JSON.stringify(reply)}`);
      return status === null ? {status: response.status, body: reply} : reply;
    }
    const change = (key, operation, expectedRevision, extra = {}) => ({key, operation, expectedRevision, operationId: randomUUID(), ...extra});
    const edit = (payload, user, status) => call('voice-slot-update', payload, user, status);
    const list = (user, otherId = projectId) => call('voice-slots-list', {projectId: otherId}, user);
    const slot = async (key, user) => (await list(user)).slots.find(row => row.key === key);
    async function beginUpload(key, bytes, user = owner, extra = {}) {
      const {filename = 'same.wav', mime = 'audio/wav', advertisedSize, ...metadata} = extra;
      const candidateId = randomUUID();
      const grant = await call('voice-slot-upload-url', {key, candidateId, filename, mime}, user);
      store.objects.set(grant.objectKey, {bytes, mime, advertisedSize});
      return {key, candidateId, objectKey: grant.objectKey, sourceId: `candidate:${candidateId}`, identity: child, ...metadata};
    }
    const register = (upload, user, status) => call('voice-slot-register', upload, user, status);
    async function audioHash(mediaId, user) {
      const {url} = await call('voice-slot-audio', {mediaId}, user);
      return hash(Buffer.from(await (await fetch(url, {redirect: 'error'})).arrayBuffer()));
    }
    async function legacyMedia(note, user = owner, objectKey = `projects/${projectId}/audio/${randomUUID()}.wav`) {
      const id = randomUUID();
      if (!store.objects.has(objectKey)) store.objects.set(objectKey, {bytes: wave(19), mime: 'audio/wav'});
      await pool.query("insert into collab_media(id,project_id,kind,object_path,filename,mime,note,user_id,username) values($1,$2,'audio',$3,'same.wav','audio/wav',$4,$5,$6)", [id, projectId, objectKey, note, user.id, user.username]);
      return id;
    }
    const failures = [];
    async function verify(name, work) {
      projectId = await project();
      await addMember(projectId, editor);
      try { await work(); console.log(`PASS ${name}`); }
      catch (error) { failures.push(name); console.error(`FAIL ${name}`, error); }
    }

    await verify('two collaborators read all candidates by stable identity across rename and same-name age stages', async () => {
      const first = await beginUpload('manual:first', wave(34), owner);
      const second = await beginUpload('manual:first', wave(82), editor);
      const different = await beginUpload('manual:elder', wave(34), editor, {identity: elder});
      const replies = await Promise.all([register(first, owner), register(second, editor), register(different, editor)]);
      assert(replies.every(reply => reply.slot));
      const before = await slot(first.key, editor);
      assert.equal(before.candidates.length, 2);
      assert.equal((await slot(different.key, owner)).identity.ageStage, 'elder');
      const adoption = change(first.key, 'adopt', before.revision, {candidateId: second.candidateId});
      const {slot: adopted} = await edit(adoption, editor);
      assert.equal(adopted.adoptedId, second.candidateId);
      await edit(change(first.key, 'identity', adopted.revision, {identity: {...child, name: '小禾改名'}}), owner);
      const after = await slot(first.key, editor);
      assert.equal(after.identity.name, '小禾改名');
      assert.deepEqual(new Set(after.candidates.map(row => row.id)), new Set([first.candidateId, second.candidateId]));
      assert.equal(after.adoptedId, second.candidateId);
      assert.equal(await audioHash(second.candidateId, owner), hash(wave(82)));
      assert.equal(await audioHash(different.candidateId, owner), hash(wave(34)));
      assert(!JSON.stringify(after).includes('projects/'), 'Shared state must omit storage paths and signed URLs');
    });

    await verify('atomic CAS, idempotent receipt, fallback, tombstones and same-object independent audio', async () => {
      const key = '小禾::child';
      const first = await beginUpload(key, wave(31), owner);
      const second = await beginUpload(key, wave(47), editor);
      await register(first);
      await register(second, editor);
      const revision = (await slot(key)).revision;
      const adoption = change(key, 'adopt', revision, {candidateId: first.candidateId});
      const competing = change(key, 'adopt', revision, {candidateId: second.candidateId});
      const results = await Promise.all([edit(adoption, owner, null), edit(competing, editor, null)]);
      assert.deepEqual(results.map(row => row.status).sort(), [200, 409]);
      const winning = results[0].status === 200 ? adoption : competing;
      const winningUser = results[0].status === 200 ? owner : editor;
      const decided = await slot(key, editor);
      assert.equal((await edit(winning, winningUser)).slot.revision, decided.revision);
      await edit({...winning, candidateId: randomUUID()}, winningUser, 409);
      const chosen = decided.adoptedId === first.candidateId ? first : second;
      const remaining = chosen === first ? second : first;
      const independent = await legacyMedia('参考素材 独立音效', editor, chosen.objectKey);
      const {slot: fallback} = await edit(change(key, 'delete', decided.revision, {candidateId: chosen.candidateId}), editor);
      assert.equal(fallback.adoptedId, remaining.candidateId);
      await call('voice-slot-audio', {mediaId: chosen.candidateId}, owner, 404);
      assert(store.objects.has(chosen.objectKey));
      const {body: media} = await call('media-list', {}, editor, null);
      assert(JSON.stringify(media).includes(independent));
      const {slot: empty} = await edit(change(key, 'delete', fallback.revision, {candidateId: remaining.candidateId}), owner);
      assert.deepEqual([empty.key, empty.state, empty.adoptedId, empty.candidates.length], [key, 'empty', null, 0]);
      const replay = await register({...chosen, legacyAdopted: true}, winningUser, null);
      assert([200, 409].includes(replay.status));
      assert.deepEqual((await slot(key)).candidates, []);
      assert.deepEqual((await slot(key)).adoptedId, null);
    });

    await verify('outside, cross-project, unlicensed, locked, recycle and revoked access remain denied', async () => {
      const key = '小禾::child';
      const owned = await beginUpload(key, wave(20));
      await register(owned);
      await addMember(projectId, unlicensed);
      await call('voice-slots-list', {}, outsider, 403);
      await edit(change(key, 'identity', 1, {identity: child}), outsider, 403);
      await edit(change(key, 'identity', 1, {identity: child}), unlicensed, 403);
      const other = await project(outsider);
      await call('voice-slot-audio', {projectId: other, mediaId: owned.candidateId}, outsider, 404);
      await call('voice-slot-register', {...owned, projectId: other}, outsider, 400);
      const locked = await project(owner, '[PROJECT_LOCKED]');
      const recycled = await project(owner, '[RECYCLE_UNTIL:tomorrow]');
      for (const id of [locked, recycled]) {
        await edit(change(key, 'identity', 0, {projectId: id, identity: child}), owner, 403);
      }
      assert.equal(await audioHash(owned.candidateId, editor), hash(wave(20)));
      await pool.query('delete from collab_members where project_id=$1 and user_id=$2', [projectId, editor.id]);
      await call('voice-slot-audio', {mediaId: owned.candidateId}, editor, 403);
    });

    await verify('historical adoption, ambiguous recovery, two-device conflict and late migration after confirmed delete', async () => {
      const key = '小禾::child';
      const old = await legacyMedia(`分镜音频 [voice:${key}:one]`);
      const ambiguous = await Promise.all([legacyMedia('分镜音频 [voice:小禾::elder:a]'), legacyMedia('分镜音频 [voice:小禾::elder:b]')]);
      const unknown = await legacyMedia('分镜音频 [未知]');
      const independent = await legacyMedia('参考素材 独立音效');
      const historical = await list(editor);
      assert.equal(historical.slots.find(row => row.key === key).state, 'historical');
      assert.equal(historical.slots.find(row => row.key === key).adoptedId, old);
      assert.deepEqual(new Set(historical.unclaimed.map(row => row.id)), new Set([...ambiguous, unknown]));
      assert.equal(await audioHash(ambiguous[0], editor), hash(wave(19)));
      await call('voice-slot-audio', {mediaId: independent}, owner, 404);
      const first = await beginUpload(key, wave(81), owner, {legacyAdopted: true});
      const second = await beginUpload(key, wave(97), editor, {legacyAdopted: true});
      assert.equal((await register(first)).slot.adoptedId, first.candidateId);
      const {slot: conflict} = await register(second, editor);
      assert.equal(conflict.state, 'conflict');
      assert.deepEqual(new Set(conflict.candidates.map(row => row.id)), new Set([first.candidateId, second.candidateId]));
      assert.equal(await audioHash(first.candidateId, editor), hash(wave(81)));
      assert.equal(await audioHash(second.candidateId, owner), hash(wave(97)));
      const {slot: chosen} = await edit(change(key, 'adopt', conflict.revision, {candidateId: first.candidateId}));
      const {slot: fallback} = await edit(change(key, 'delete', chosen.revision, {candidateId: first.candidateId}));
      const {slot: empty} = await edit(change(key, 'delete', fallback.revision, {candidateId: second.candidateId}));
      const late = await beginUpload(key, wave(81), editor, {sourceId: first.sourceId, legacyAdopted: true});
      await register(late, editor);
      assert.equal((await slot(key, editor)).revision, empty.revision);
      assert.equal((await slot(key, editor)).adoptedId, null);
    });

    await verify('mixed-version storyboard edits and snapshots preserve empty voice slot positions', async () => {
      const refs = [
        {id: 'independent-first', kind: 'audio'},
        {id: 'voice-slot:role-a', kind: 'audio', voiceSlotKey: 'role-a', projectId},
        {id: 'independent-last', kind: 'audio'},
      ];
      const row = {id: 'shot', label: '1-1-1', content: '保持 @audio1 @audio2 @audio3', generationConfig: {references: refs}};
      const episode = {id: 'episode', title: '第一集', episodeNumber: 1, content: '1-1 房间 日 内', storyboardPrompts: [row], prompts: []};
      await pool.query('update collab_projects set episodes=$2 where id=$1', [projectId, JSON.stringify([episode])]);
      const refsFromOldClient = [refs[0], refs[2]];
      const body = {episodeId: episode.id, shotId: row.id, editPolicy: 'direct', ackOnly: true};
      const oldPatch = await call('storyboard-patch', {...body, updates: {content: '旧端编辑 @audio1 @audio2 @audio3',
        generationConfig: {profileId: 'legacy', references: refsFromOldClient}}}, editor);
      assert.deepEqual(oldPatch.storyboardReceipt.shot.generationConfig.references, refs);
      assert.equal(oldPatch.storyboardReceipt.shot.content, '旧端编辑 @audio1 @audio2 @audio3');
      await call('storyboard-patch', {...body, updates: {generationConfig: {references: [refs[2], refs[0]]}}}, editor, 409);
      const oldSnapshot = {...episode, storyboardPrompts: [{...row, content: '旧端恢复 @audio2',
        generationConfig: {references: refsFromOldClient}}]};
      await call('project-update', {scope: 'storyboard', updates: {episodes: [oldSnapshot]}}, editor);
      const shared = (await call('project-get', {}, editor)).episodes[0].storyboardPrompts[0];
      assert.equal(shared.content, '旧端恢复 @audio2');
      assert.deepEqual(shared.generationConfig.references, refs);
      await call('storyboard-patch', {...body, storyboardVoiceProtocol: 1, updates: {generationConfig: {references: refsFromOldClient}}}, editor);
      assert.deepEqual((await call('project-get', {}, editor)).episodes[0].storyboardPrompts[0].generationConfig.references, refsFromOldClient);
    });

    await verify('old reference delete removes the metadata without removing active or tombstoned voice bytes', async () => {
      const key = 'manual:object';
      const registered = await beginUpload(key, wave(120));
      const {slot: initial} = await register(registered);
      const {slot: adopted} = await edit(change(key, 'adopt', initial.revision, {candidateId: registered.candidateId}));
      let independent = await legacyMedia('参考素材 独立音效', editor, registered.objectKey);
      const remove = mediaId => call('media-delete', {mediaId, purpose: 'reference-upload'}, editor);
      assert.equal((await remove(independent)).remove, undefined);
      assert.equal((await pool.query('select id from collab_media where id=$1', [independent])).rowCount, 0);
      assert.equal(await audioHash(registered.candidateId, editor), hash(wave(120)));
      await edit(change(key, 'delete', adopted.revision, {candidateId: registered.candidateId}));
      independent = await legacyMedia('参考素材 独立音效', editor, registered.objectKey);
      assert.equal((await remove(independent)).remove, undefined);
      assert(store.objects.has(registered.objectKey));
    });

    await verify('only verified short audio containers are registered', async () => {
      const key = 'manual:format-check';
      const audio = await readFile(require.resolve('./fixtures/voice-smoke-audio-only.m4a'));
      const video = await readFile(require.resolve('./fixtures/voice-smoke-video-track.mp4'));
      const aac = await beginUpload(key, audio, owner, {filename: 'fixture.m4a', mime: 'audio/mp4'});
      const camouflaged = await beginUpload(key, video, owner, {filename: 'fixture.m4a', mime: 'audio/mp4'});
      const corrupt = await beginUpload(key, Buffer.from('this is not WAV audio'));
      const oversized = await beginUpload(key, wave(22), owner, {advertisedSize: 64 * 1024 * 1024 + 1});
      await register(aac);
      const attempts = await Promise.all([camouflaged, corrupt, oversized].map(upload => register(upload, owner, null)));
      assert(attempts.every(attempt => attempt.status >= 400 && attempt.status < 500), JSON.stringify(attempts));
      assert.deepEqual((await slot(key)).candidates.map(row => row.id), [aac.candidateId]);
      assert.equal(await audioHash(aac.candidateId, editor), hash(audio));
    });

    await verify('first sharing keeps all candidates and empty manual roles after interrupted upload', async () => {
      const id = randomUUID();
      const request = {projectId: id, requestId: randomUUID(), invitation: {username: editor.username, role: 'collaborator'}};
      const pending = await call('project-local-share-prepare', request);
      assert.equal(pending.pending, true);
      const key = '小禾::child';
      const samples = [{id: 'voice-candidate-a', mediaId: randomUUID()}, {id: 'voice-candidate-b', mediaId: randomUUID()}];
      const media = [];
      for (const [index, sample] of samples.entries()) {
        const name = `voice-${index}.wav`;
        const grant = await call('media-upload-url', {projectId: id, localShareRequestId: request.requestId,
          kind: 'audio', filename: name, mime: 'audio/wav'});
        store.objects.set(grant.objectKey, {bytes: wave(30 + index), mime: 'audio/wav'});
        media.push({id: sample.mediaId, kind: 'audio', filename: name, mime: 'audio/wav', objectKey: grant.objectKey,
          note: `分镜音频 [voice:${key}:${sample.id}]`});
      }
      const names = {[key]: {association: child, candidates: samples, confirmed: samples[1]}, 'manual:empty': {manual: elder}};
      const pendingShare = {...request, revision: pending.revision, storyboardVoiceProtocol: 1, assets: [],
        project: {name: 'Synthetic first share', episodes: [], analysis_progress: {_sharedVoiceProfiles: names}}};
      await call('project-local-share', {...pendingShare, media: [media[0]]}, owner, 409);
      await call('voice-slots-list', {projectId: id}, editor, 403);
      const partial = store.objects.get(media[1].objectKey);
      store.objects.delete(media[1].objectKey);
      await call('project-local-share', {...pendingShare, media}, owner, 409);
      store.objects.set(media[1].objectKey, partial);
      const resumed = await call('project-local-share-prepare', request);
      assert.equal(resumed.revision, pending.revision);
      await call('project-local-share', {...pendingShare, media});
      await call('project-local-share', {...pendingShare, media});
      const view = await list(editor, id);
      const shared = view.slots.find(row => row.key === key);
      assert.equal(shared.adoptedId, samples[1].mediaId);
      assert.deepEqual(new Set(shared.candidates.map(row => row.id)), new Set(samples.map(sample => sample.mediaId)));
      const empty = view.slots.find(row => row.key === 'manual:empty');
      assert.deepEqual([empty.identity.manual, empty.state, empty.candidates.length], [true, 'empty', 0]);
      const read = await call('project-get', {projectId: id}, editor);
      assert.equal(read.analysis_progress?._sharedVoiceProfiles, undefined);
      projectId = id;
      const removeAlias = async () => {
        const reference = await legacyMedia('参考素材 first-share alias', editor, media[1].objectKey);
        const result = await call('media-delete', {mediaId: reference, purpose: 'reference-upload'}, editor);
        assert.equal(result.remove, undefined);
      };
      await removeAlias();
      await edit(change(key, 'delete', shared.revision, {candidateId: shared.adoptedId}), editor);
      await removeAlias();
    });

    assert.deepEqual(failures, [], 'Voice slot PostgreSQL cases failed');
  } finally {
    await close(gateway);
    await close(store.http);
    await pool.end();
  }
}

if (process.env.NODE_TEST_CONTEXT && !process.env.VOICE_TEST_PG_SOCKET) {
  require('node:test')('voice slots against isolated PostgreSQL', {skip: 'Run with a private PostgreSQL socket'}, run);
} else {
  run().catch(error => { console.error(error); process.exitCode = 1; });
}
