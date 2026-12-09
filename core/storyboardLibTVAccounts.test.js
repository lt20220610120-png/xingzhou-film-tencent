import test from 'node:test';
import assert from 'node:assert/strict';
import {
  storyboardLibTVAccountsKey, readStoryboardLibTVAccounts, writeStoryboardLibTVAccounts,
  setStoryboardLibTVTop, setStoryboardLibTVShot, applyStoryboardLibTVAccount, storyboardLibTVShot,
} from './storyboardLibTVAccounts.js';

const shot = (episodeId, sceneId, shotId) => ({episodeId, sceneId, shotId});
const first = shot('e1', '1-1', 's1');
const second = shot('e1', '1-1', 's2');
const anotherScene = shot('e1', '1-2', 's3');
const anotherEpisode = shot('e2', '2-1', 's4');

test('later wider applications clear earlier explicit choices; new cards inherit the active scope', () => {
  let choices = setStoryboardLibTVTop({}, 'toolbar');
  choices = applyStoryboardLibTVAccount(choices, {...first, target:'scene', slotId:'B'});
  choices = setStoryboardLibTVShot(choices, first, 'C');
  assert.equal(storyboardLibTVShot(choices, first), 'C');
  assert.equal(storyboardLibTVShot(choices, second), 'B');
  assert.equal(storyboardLibTVShot(choices, anotherScene), '');
  choices = applyStoryboardLibTVAccount(choices, {...first, target:'episode', slotId:'D'});
  assert.equal(storyboardLibTVShot(choices, first), 'D');
  assert.equal(storyboardLibTVShot(choices, anotherScene), 'D');
  assert.equal(storyboardLibTVShot(choices, anotherEpisode), '');
  choices = setStoryboardLibTVShot(choices, anotherEpisode, 'B');
  choices = applyStoryboardLibTVAccount(choices, {target:'project', slotId:''});
  assert.equal(storyboardLibTVShot(choices, first), '');
  assert.equal(storyboardLibTVShot(choices, anotherEpisode), '');
  assert.equal(choices.top, 'toolbar');
});

test('recommended application leaves expressly skipped shots at their prior effective choices', () => {
  let choices = applyStoryboardLibTVAccount({}, {...first, target:'scene', slotId:'B'});
  choices = setStoryboardLibTVShot(choices, anotherScene, 'C');
  choices = applyStoryboardLibTVAccount(choices, {target:'project', slotId:'D', skipped:[first, anotherScene, anotherEpisode]});
  assert.equal(storyboardLibTVShot(choices, first), 'B');
  assert.equal(storyboardLibTVShot(choices, second), 'D');
  assert.equal(storyboardLibTVShot(choices, anotherScene), 'C');
  assert.equal(storyboardLibTVShot(choices, anotherEpisode), '');
  assert.equal(storyboardLibTVShot(choices, shot('e2', '2-1', 'new')), 'D');
});

test('stores toolbar and nested shot choices separately by login, project and storyboard version', () => {
  const store = new Map();
  const storage = {getItem:key=>store.get(key),setItem:(key,value)=>store.set(key,value)};
  const key = storyboardLibTVAccountsKey('person', 'project', 'first-version');
  let choices = setStoryboardLibTVTop({}, 'B');
  choices = applyStoryboardLibTVAccount(choices, {target:'project',slotId:'B'});
  choices = setStoryboardLibTVShot(choices, first, '');
  writeStoryboardLibTVAccounts(key, choices, storage);
  const restored = readStoryboardLibTVAccounts(key, storage);
  assert.equal(restored.top, 'B');
  assert.equal(storyboardLibTVShot(restored, first), '');
  assert.equal(storyboardLibTVShot(restored, second), 'B');
  for (const tuple of [['different-person','project','first-version'],['person','another-project','first-version'],['person','project','second-version']]) {
    assert.deepEqual(readStoryboardLibTVAccounts(storyboardLibTVAccountsKey(...tuple), storage), {});
  }
});
