import test from 'node:test';import assert from 'node:assert/strict';
import * as v from './voiceBinding.js';
import {parsePromptBook,mergeEpisodeMedia} from './promptBook.js';
import {beginImportedBinding,importedSnapshot,importedDecision} from './importedArtBinding.js';
import {compileEntryBinding,applyBindingAi} from './promptArtBinding.js';
const entry={id:'p',sceneId:'1-1',prompt:'小林站在门口。小王：快进来！小林（心声）：别怕。'};
const snapshot={voiceCards:[{uid:'v1',name:'小林',sceneIds:['1-1'],reference:{id:'a',kind:'audio',filePath:'D:/a.wav'}},{uid:'v2',name:'小王',sceneIds:['1-1'],reference:{id:'b',kind:'audio',filePath:'D:/b.wav'}}]};
test('speech binding only emits the actual speaker and excludes silent visible character',()=>{
 const decision=v.applyVoiceBinding(snapshot,entry,{},[{voiceUid:'v2',evidence:'小王：快进来！',kind:'dialogue'}]);
 const out=v.compileVoiceBinding(snapshot,entry,decision,{prompt:entry.prompt,references:[]});assert.deepEqual(out.references.map(r=>r.id),['b']);assert.match(out.prompt,/小王.*@audio1/);
 assert.throws(()=>v.applyVoiceBinding(snapshot,entry,{},[{voiceUid:'v1',evidence:'小林（心声）：别怕。',kind:'dialogue'}]),/正常对白/);
});
test('mixed folder association compiles only chosen audio and keeps unused audio in the folder',()=>{
 let book=mergeEpisodeMedia(parsePromptBook('【1-1-1】【基础信息】\n人物：小王\n场景：无\n道具：无\n【连续台词】\n小王：快进来！','音频测试','b'),{},{'1-1':[{id:'i',name:'小王',category:'character',kind:'image',filePath:'D:/i.png'},{id:'a',name:'小王',kind:'audio',filePath:'D:/a.wav'},{id:'b',name:'路人',kind:'audio',filePath:'D:/b.wav'}]});
 book=beginImportedBinding(book,'u');book.importedBinding.metadata.i={name:'小王',category:'character',confirmed:true};
 const s=importedSnapshot(book),e=s.entries[0],d=importedDecision(s,e);assert.equal(s.voiceCards.length,2);
 const chosen=applyBindingAi(s,e,d,{needs:d.needs.map(n=>({...n,reason:'实际入镜'})),speakers:[{voiceUid:'audio:a',evidence:'小王：快进来！',kind:'dialogue'}]});
 const out=compileEntryBinding(s,e,{...chosen,confirmed:true});assert.deepEqual(out.references.map(r=>r.id),['i','a']);assert.equal(book.sceneMedia['1-1'].length,3);
});
test('an imported canonical voice filename supplies the speaking identity and the same head tag as a project voice',()=>{
 let book=mergeEpisodeMedia(parsePromptBook('【1-1-1】【基础信息】\n人物：无\n场景：无\n道具：无\n音色：小王，语气急。\n【连续台词】\n小王：快进来！','音频测试','b'),{},{'1-1':[{id:'a',name:'小王音色.wav',kind:'audio',filePath:'D:/小王音色.wav'}]});
 book=beginImportedBinding(book,'u');
 const imported=importedSnapshot(book),source=imported.entries[0];
 const speakers=v.declaredPromptSpeakers(imported,source);
 assert.deepEqual(speakers.map(row=>row.voiceUid),['audio:a']);
 const result=v.compileVoiceBinding(imported,source,{speakers},{prompt:source.prompt,references:[]});
 assert.equal(result.references[0].name,'小王音色.wav');
 assert.match(result.prompt,/音色：小王（参考@audio1），语气急。/);
});
test('voices require explicit model decision, valid scene identity and exact evidence',()=>{
 const quote='小王：你能听到我的心声？';assert.equal(v.applyVoiceBinding(snapshot,{...entry,prompt:quote},{},[{voiceUid:'v2',evidence:quote,kind:'dialogue'}]).speakers.length,1);
 assert.throws(()=>v.applyVoiceBinding(snapshot,entry,{},undefined),/讲话/);
 assert.throws(()=>v.applyVoiceBinding(snapshot,entry,{},[{voiceUid:'v2',evidence:'不存在',kind:'dialogue'}]),/原文/);
 const other={...snapshot,voiceCards:snapshot.voiceCards.map(v=>({...v,sceneIds:['2-1']}))};assert.throws(()=>v.applyVoiceBinding(other,entry,{},[{voiceUid:'v2',evidence:'小王：快进来！',kind:'dialogue'}]),/音色/);
 assert.equal(v.compileVoiceBinding(snapshot,entry,{speakers:[]},{prompt:entry.prompt,references:[]}).references.length,0);
});
test('voice preview retains text-declared identities and available media while a sample awaits adoption',()=>{
 const prompt='【基础设定】\n音色：小王，语气急；小林，语气平静。';
 const source={...entry,prompt};
 const voiceCards=[{...snapshot.voiceCards[0],pendingAudio:true},snapshot.voiceCards[1]];
 const visual={id:'image',kind:'image',url:'https://fixture.invalid/image.png'};
 const base={prompt,references:[visual]},decision={speakers:[]};
 const preview=v.compileVoiceBinding({voiceCards},source,decision,base,{preview:true});
 assert.deepEqual(preview.references.map(r=>r.id),['image','b']);
 assert.deepEqual(preview.voiceBindings.map(r=>[r.voiceUid,r.pendingAudio]),[['v2',false],['v1',true]]);
 assert.deepEqual(preview.pendingMedia,['小林音色尚未生成并采用']);
 assert.equal(preview.prompt,'【基础设定】\n音色：小王（参考@audio1），语气急；小林，语气平静。');
 assert.throws(()=>v.compileVoiceBinding({voiceCards},source,decision,base),/小林音色尚未生成并采用/);
 const adopted=v.compileVoiceBinding(snapshot,source,decision,base);
 assert.deepEqual(adopted.references.map(r=>r.id),['image','b','a']);
 assert.equal(adopted.prompt,'【基础设定】\n音色：小王（参考@audio1），语气急；小林（参考@audio2），语气平静。');
});
test('an adopted adult sample does not stand in for a recognized pending child stage',()=>{
 const prompt='【基础设定】\n音色：小王（年幼），语气急。';
 const source={...entry,prompt},adult={...snapshot.voiceCards[1],ageStage:'default'},child={...adult,uid:'child',ageStage:'child',pendingAudio:true};
 const preview=v.compileVoiceBinding({voiceCards:[adult,child]},source,{speakers:[]},{prompt,references:[]},{preview:true});
 assert.deepEqual(preview.voiceBindings.map(row=>row.voiceUid),['child']);
 assert.equal(preview.prompt,prompt);
 assert.deepEqual(preview.references,[]);
});
test('a stale voice decision does not remove the other voice or visual media from preview',()=>{
 const prompt='【基础设定】\n音色：小王，语气急。\n【连续台词】\n小王：快进来！';
 const source={...entry,prompt},base={prompt,references:[{id:'image',kind:'image'}]};
 const decision={speakers:[{voiceUid:'missing',evidence:'小王：快进来！',kind:'dialogue'},{voiceUid:'v2',evidence:'小王：快进来！',kind:'dialogue'}]};
 const preview=v.compileVoiceBinding(snapshot,source,decision,base,{preview:true});
 assert.deepEqual(preview.references.map(r=>r.id),['image','b']);
 assert.match(preview.prompt,/音色：小王（参考@audio1），语气急/);
 assert.equal(preview.pendingMedia.length,1);
 assert.throws(()=>v.compileVoiceBinding(snapshot,source,decision,base),/音色不属于本场/);
});
