import test from 'node:test';
import assert from 'node:assert/strict';
import {createCloudCache} from './cloudCache.js';
import {protectPreferenceStorage} from './preferenceStorage.js';

class LimitedStorage {
  #rows = new Map();

  limit = Infinity;
  writeError = '';
  removed = [];

  get size() {
    return [...this.#rows].reduce((size, [key, value]) => size + key.length + value.length, 0);
  }

  get length() { return this.#rows.size; }
  key(index) { return [...this.#rows.keys()][index] ?? null; }
  getItem(key) { return this.#rows.get(String(key)) ?? null; }

  setItem(key, value) {
    const oldValue = this.#rows.get(key);
    if (this.writeError) throw new DOMException('Storage write refused', this.writeError);
    if (this.size + String(value).length - (oldValue?.length ?? -key.length) > this.limit) {
      throw new DOMException('Storage is full', 'QuotaExceededError');
    }
    this.#rows.set(key, String(value));
  }

  removeItem(key) {
    this.removed.push(key);
    this.#rows.delete(key);
  }
}

const optionalKeys = [
  'xz-collab-navigation:user:project:storyboard',
  'xz-collab-navigation:user:project:art',
  'xz-collab-navigation:user:project:art-review',
  'xz-collab-navigation:user:project:prompt-version',
  'xz-storyboard-libtv-accounts:["user","project","legacy"]',
  'xz-collab-image-route:["user","project"]',
  'xz-generation-tools:["user","project"]',
];

const criticalKeys = [
  'xz-shot-draft:user:project:shot',
  'xz-asset-draft:user:project:asset',
  'xz-art-analysis-checkpoint:user:project',
  'xz-asset-image-recovery:user:project:asset',
  'xz-generation-drafts:user',
  'xz-libtv-authorization:user',
  'xz-cloud-snapshot:user:analysis-checkpoint',
  'xz-collab-cache-asset-draft',
];

function seedSnapshots(storage) {
  const keys = [
    ['xz-cloud-snapshot:user:another%2Fdir:assets-last', 30],
    ['xz-cloud-snapshot:user:project-oldest', 10],
    ['xz-cloud-snapshot:another:projects', 20],
  ];
  for (const [key, savedAt] of keys) {
    storage.setItem(key, JSON.stringify({savedAt,value:'s'.repeat(200)}));
  }
  return keys.map(([key]) => key);
}

for (const preference of optionalKeys) {
  test(preference + ' evicts only the oldest display snapshot, then persists', () => {
    const storage = new LimitedStorage();
    const [latest, oldest, next] = seedSnapshots(storage);
    for (const key of criticalKeys) storage.setItem(key, 'must remain exactly as written');
    storage.limit = storage.size;
    const restore = protectPreferenceStorage(storage, LimitedStorage.prototype);
    try {
      storage.setItem(preference, '{"episodeNumber":12,"sceneId":"12-2"}');
      assert.deepEqual(storage.removed, [oldest]);
    } finally {
      restore();
    }
    assert.equal(storage.getItem(preference), '{"episodeNumber":12,"sceneId":"12-2"}');
    assert.equal(storage.getItem(oldest), null);
    assert.ok(storage.getItem(latest));
    assert.ok(storage.getItem(next));
    for (const key of criticalKeys) assert.equal(storage.getItem(key), 'must remain exactly as written');
  });
}

test('a wholly unavailable store keeps only the latest protected preference in memory for this session', () => {
  const storage = new LimitedStorage();
  const preference = optionalKeys[0];
  const persisted = 'old saved position';
  const [latest, oldest, next] = seedSnapshots(storage);
  storage.setItem(preference, persisted);
  storage.writeError = 'QuotaExceededError';
  const restore = protectPreferenceStorage(storage, LimitedStorage.prototype);
  try {
    storage.setItem(preference, 'new scene');
    storage.setItem(preference, 'latest scene');
    assert.deepEqual(storage.removed, [oldest, next, latest]);
    assert.equal(storage.getItem(preference), 'latest scene');
    assert.equal(storage.getItem('xz-collab-navigation:another:project:storyboard'), null);
    assert.equal(storage.getItem('xz-collab-navigation:user:another-project:storyboard'), null);
    for (const key of criticalKeys) assert.throws(() => storage.setItem(key, 'failed data'), {name:'QuotaExceededError'});
    const otherStorage = new LimitedStorage();
    otherStorage.writeError = 'QuotaExceededError';
    assert.throws(() => otherStorage.setItem(preference, 'different storage instance'), {name:'QuotaExceededError'});
  } finally {
    restore();
  }
  assert.equal(storage.getItem(preference), persisted);
});

test('permission errors keep a preference in memory without evicting any display snapshot', () => {
  const storage = new LimitedStorage();
  const preference = optionalKeys[4];
  seedSnapshots(storage);
  const restore = protectPreferenceStorage(storage, LimitedStorage.prototype);
  try {
    storage.writeError = 'SecurityError';
    storage.setItem(preference, 'latest account');
    assert.equal(storage.getItem(preference), 'latest account');
    assert.deepEqual(storage.removed, []);
    storage.writeError = '';
    storage.setItem(preference, 'durable account');
    assert.equal(storage.getItem(preference), 'durable account');
  } finally {
    restore();
  }
  assert.equal(storage.getItem(preference), 'durable account');
});

test('a collaboration preference aggregating many card choices survives the old generic limit', () => {
  const storage = new LimitedStorage();
  const preference = optionalKeys[5];
  storage.writeError = 'QuotaExceededError';
  const value = JSON.stringify({cards:Array.from({length:1000}, (_, i) => ({
    assetId:'card-'+i, model:'image-provider', slot:'long-isolated-slot-identifier',
  }))});
  assert.ok(value.length > 65536);
  const restore = protectPreferenceStorage(storage, LimitedStorage.prototype);
  try {
    storage.setItem(preference, value);
    assert.equal(storage.getItem(preference), value);
    assert.throws(() => storage.setItem('xz-model:test', value), {name:'QuotaExceededError'});
  } finally {
    restore();
  }
});

test('many snapshots make room oldest first before encountering the browser quota', () => {
  const storage = new LimitedStorage();
  const early = createCloudCache(storage,'user',()=>1000);
  const recent = createCloudCache(storage,'other',()=>2000,'a/b');
  const data = 'synthetic snapshot '.repeat(48000);
  const structured = {episodes:['local'], sources:data};
  storage.limit = 5 * 1024 * 1024;
  for (const key of criticalKeys) storage.setItem(key,'keep');
  early.write('project-replaced',structured);
  assert.deepEqual(early.read('project-replaced'),structured);
  recent.write('assets-current',structured);
  assert.equal(early.read('project-replaced'),null);
  assert.deepEqual(recent.read('assets-current'),structured);
  const tooBig = data.repeat(3);
  recent.write('project-too-big',tooBig);
  assert.equal(recent.read('project-too-big'),null);
  recent.write('assets-current',tooBig);
  assert.deepEqual(recent.read('assets-current'),structured);
  for (const key of criticalKeys) assert.equal(storage.getItem(key),'keep');
});

test('a suffix outside the display cache contract cannot read, overwrite, or remove critical entries', () => {
  const storage = new LimitedStorage();
  const key = 'xz-cloud-snapshot:user:analysis-checkpoint';
  storage.setItem(key, 'critical outside display cache');
  const cache=createCloudCache(storage,'user',()=>1000);
  assert.equal(cache.read('analysis-checkpoint'),null);
  cache.write('analysis-checkpoint',{replace:false});
  assert.equal(storage.getItem(key),'critical outside display cache');
  assert.deepEqual(storage.removed,[]);
});

test('an optional cache rejected by native quota preserves the last usable snapshots', () => {
  const storage = new LimitedStorage();
  const cache = createCloudCache(storage,'user',()=>1000);
  cache.write('project-existing',{freshness:'last successful refresh'});
  storage.setItem('xz-art-analysis-checkpoint:user:project','non-rebuildable');
  storage.limit=storage.size;
  cache.write('project-existing',{freshness:'new refresh that exceeds quota'});
  cache.write('assets-new',{test:'new snapshot cannot fit'});
  assert.deepEqual(cache.read('project-existing'),{freshness:'last successful refresh'});
  assert.equal(storage.getItem('xz-cloud-snapshot:user:assets-new'),null);
  assert.deepEqual(storage.removed,[]);
  assert.equal(storage.getItem('xz-art-analysis-checkpoint:user:project'),'non-rebuildable');
});
