import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from './generationReferences.js';

test('project audio library includes all adopted identities regardless of scene, excludes pending and foreign voices',()=>{
 const media=[{id:'upload',kind:'audio',project_id:'p',filename:'环境.wav',url:'https://fixture/env.wav'},{id:'foreign',kind:'audio',projectId:'other',url:'https://fixture/foreign.wav'}];
 const voiceCards=[
  {uid:'voice:林',sceneIds:['2-9'],reference:{id:'voice:林:a',name:'林音色',kind:'audio',projectId:'p',filePath:'D:/林.wav'}},
  {uid:'voice:林::child',reference:{id:'voice:林::child:b',name:'林 · 年幼音色',kind:'audio',projectId:'p',url:'https://fixture/child.wav'}},
  {uid:'voice:pending',pendingAudio:true,reference:{id:'pending',kind:'audio',projectId:'p'}},
  {reference:{id:'other',kind:'audio',projectId:'other',url:'https://fixture/private.wav'}}
 ];
 const rows=library.projectAudioReferences?.(media,voiceCards,'p')||[];
 assert.deepEqual(rows.map(r=>r.id),['voice:林:a','voice:林::child:b','upload']);
 assert.equal(rows[0].filePath,'D:/林.wav');assert.equal(rows[1].name,'林 · 年幼音色');assert.equal(rows[2].name,'环境.wav');
 assert.equal(rows[0].adoptedVoice,true);
});

test('replacing adopted sample refreshes the identity once and keeps normal uploads',()=>{
 const media=[{id:'upload',kind:'audio',note:'普通音频',url:'https://fixture/upload.wav'}];
 const ref={id:'voice:林:new',kind:'audio',name:'林音色',projectId:'p',url:'https://fixture/new.wav'};
 const rows=library.projectAudioReferences?.(media,[{reference:ref},{reference:ref}],'p')||[];
 assert.deepEqual(rows.map(r=>r.id),['voice:林:new','upload']);
});

test('an adopted sample, its old media ID and its separately shared cloud copy are one playable checkbox',()=>{
 const ref={id:'voice:韩小芹:now',kind:'audio',projectId:'p',name:'韩小芹音色',mediaId:'shared'};
 const rows=[
  {id:'old-cloud',kind:'audio',projectId:'p',filename:'48952129-1855-4e9c-8c38-abac96848cc8_试音03.mp3',note:'分镜音频 [voice:韩小芹:now]',url:'https://fixture/current.mp3'},
  {id:'shared',kind:'audio',projectId:'p',filename:'韩小芹音色.mp3',url:'https://fixture/current2.mp3'},
  {id:'old-version',kind:'audio',projectId:'p',filename:'试音03.mp3',note:'分镜音频 [voice:韩小芹:old]',url:'https://fixture/old.mp3'},
  {id:'other-voice',kind:'audio',projectId:'p',filename:'试音03.mp3',note:'分镜音频 [voice:梁素棠:now]',url:'https://fixture/other.mp3'},
  {id:'legitimate',kind:'audio',projectId:'p',filename:'48952129-1855-4e9c-8c38-abac96848cc8_环境风声.wav',url:'https://fixture/legit.wav'},
  {id:'cache',kind:'audio',projectId:'p',filename:'48952129-1855-4e9c-8c38-abac96848cc8_环境风声.wav',url:'https://fixture/cache.wav'},
  {id:'native',kind:'audio',projectId:'p',filename:'环境风声.wav',url:'https://fixture/native.wav'},
 ];
 const selected=[{id:'old-cloud',kind:'audio'},{id:'cache',kind:'audio',name:'环境风声.wav'}];
 const list=library.projectAudioReferences(rows,[{reference:ref}],'p',selected);
 assert.deepEqual(list.map(row=>row.id),[ref.id,'old-version','other-voice','legitimate','cache','native']);
 assert.deepEqual(list.map(row=>row.filename),['韩小芹音色.mp3','韩小芹音色.mp3','梁素棠音色.mp3',rows[4].filename,'环境风声.wav','环境风声.wav']);
 assert.equal(library.mediaSource(list[0]),rows[1].url);
 assert.equal(list[0].adoptedVoice,true);
 assert.equal(library.matchesProjectAudioSelection(selected[0],list[0]),true);
 assert.equal(library.matchesProjectAudioSelection({id:'old-version',kind:'audio'},list[0]),false);
 assert.equal(library.matchesProjectAudioSelection({id:'voice:梁素棠:now',kind:'audio',url:rows[1].url},list[0]),false);
 const cloudOnly=library.projectAudioReferences([rows[0],{...rows[0],id:'second-copy'}],[],'p');
 assert.equal(cloudOnly.length,1);
 assert.equal(cloudOnly[0].name,'韩小芹音色');
 assert.equal(cloudOnly[0].adoptedVoice,true);
 assert.equal(library.matchesProjectAudioSelection({id:'second-copy',kind:'audio'},cloudOnly[0]),true);
});
