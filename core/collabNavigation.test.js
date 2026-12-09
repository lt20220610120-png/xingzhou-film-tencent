import test from 'node:test';
import assert from 'node:assert/strict';
import {readCollabNavigation,rememberCollabNavigation,restoredCollabEpisode,readStoryboardNavigation,restoredStoryboardEpisode} from './collabNavigation.js';
test('episode and scene survive section remount, isolated per account and project',()=>{
 const values=new Map(),storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)},scope={accountId:'a',projectId:'p',section:'art-review'};
 rememberCollabNavigation(scope,{episodeNumber:4,scenes:{4:'4-2'}},storage);
 assert.deepEqual(readCollabNavigation(scope,storage),{episodeNumber:4,scenes:{4:'4-2'}});
 assert.deepEqual(readCollabNavigation({...scope,projectId:'other'},storage),{});
 assert.deepEqual(readCollabNavigation({...scope,accountId:'b'},storage),{});
 assert.equal(restoredCollabEpisode(4,[{episodeNumber:1},{episodeNumber:4}]),4);
 assert.equal(restoredCollabEpisode(4,[{episodeNumber:7}]),7);
});
test('unavailable or corrupt storage does not interrupt navigation',()=>{
 const scope={projectId:'p',section:'art-review'};
 assert.deepEqual(readCollabNavigation(scope,{getItem:()=>'{broken'}),{});
 assert.doesNotThrow(()=>rememberCollabNavigation(scope,{episodeNumber:3},{getItem(){throw Error();},setItem(){throw Error();}}));
});

test('storyboard position keeps waiting through an empty load and finds the scene episode after refreshed IDs',()=>{
 const saved={episodeId:'cached-ep12',episodeNumber:12,sceneId:'12-2'};
 const episodes=[{id:'ep1',episodeNumber:1},{id:'ep12',episodeNumber:12}];
 assert.equal(restoredStoryboardEpisode(saved,[]),undefined);
 assert.equal(restoredStoryboardEpisode(saved,episodes),episodes[1]);
 assert.equal(restoredStoryboardEpisode(saved,[episodes[0]]),undefined);
 assert.equal(restoredStoryboardEpisode({episodeNumber:null},episodes),undefined);
 assert.equal(restoredStoryboardEpisode({episodeNumber:2,episodeId:'deleted'},[{id:'a'},{id:'different'}]),undefined);
 assert.equal(restoredStoryboardEpisode({...saved,episodeId:'ep1'},episodes),episodes[0]);
});

test('storyboard versions inherit the old position until explicitly chosen and can remember the wall independently',()=>{
 const entries=new Map(),storage={getItem:key=>entries.get(key),setItem:(key,value)=>entries.set(key,value)};
 const original={accountId:'a',projectId:'p',section:'storyboard'},alternate={...original,versionId:'edition:qa'};
 rememberCollabNavigation(original,{episodeNumber:1,sceneId:'1-1'},storage);
 assert.equal(readStoryboardNavigation(alternate,storage).episodeNumber,1);
 rememberCollabNavigation(alternate,{episodeNumber:12,sceneId:'12-2'},storage);
 assert.equal(readStoryboardNavigation(alternate,storage).sceneId,'12-2');
 assert.equal(readStoryboardNavigation(original,storage).sceneId,'1-1');
 rememberCollabNavigation(alternate,{episodeNumber:null,sceneId:null},storage);
 assert.equal(readStoryboardNavigation(alternate,storage).episodeNumber,null);
 assert.deepEqual(readStoryboardNavigation({...alternate,accountId:'b'},storage),{});
});
