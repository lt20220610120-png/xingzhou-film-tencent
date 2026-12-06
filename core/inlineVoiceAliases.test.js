import test from'node:test';import assert from'node:assert/strict';import{inlineVoiceAliases,voiceSettingSlots}from'./inlineVoiceAliases.js';
const prompt='【基础设定】\n人物：时江晚，林秋雨。\n音色：时江晚，成年女声，清亮偏冷；林秋雨，成年女声，柔和偏急；时江晚内心OS为同一女声，气声压低。\n限制：禁止字幕。\n【连续台词】\nD01｜林秋雨｜现场对白：你好。';
const cards=[{uid:'shi',name:'时江晚',alias:'@audio2'},{uid:'lin',name:'林秋雨',alias:'@audio1'}];
test('audio aliases follow the name in each voice clause; shared OS uses the original identity',()=>{const out=inlineVoiceAliases(prompt,cards);assert.match(out,/时江晚（参考@audio2），成年女声，清亮偏冷；/);assert.match(out,/林秋雨（参考@audio1），成年女声，柔和偏急；/);assert.match(out,/时江晚（参考@audio2）内心OS为同一女声，气声压低。/);assert.equal(out.replace(/（参考@audio\d+）/g,''),prompt);assert.equal(inlineVoiceAliases(out,cards),out);assert.doesNotMatch(out,/【人物正常对白音色参考】/);assert.equal(voiceSettingSlots(prompt,cards).length,3);});
test('audio aliases use independent voice subject positions, preserving punctuation and upgrading legacy duplicates',()=>{
 const source='[基础信息]\r\n人物：林秋雨，提及梁素棠。\r\n音色: 梁素棠,语气客气（缓；慢），提到时江晚 (参考@audio3); 林秋雨（参考@audio1），语气急（参考@audio1）\r\n时江晚、林秋雨: 声音放低（参考@audio2 @audio1）。\r\n限制：禁止字幕。\r\n[镜头]\r\n音色：时江晚，压低（参考@audio2）。';
 const expected='[基础信息]\r\n人物：林秋雨，提及梁素棠。\r\n音色: 梁素棠（参考@audio3）,语气客气（缓；慢），提到时江晚 ; 林秋雨（参考@audio1），语气急\r\n时江晚（参考@audio2）、林秋雨（参考@audio1）: 声音放低。\r\n限制：禁止字幕。\r\n[镜头]\r\n音色：时江晚，压低（参考@audio2）。';
 const voices=[...cards,{uid:'liang',characterName:'梁素棠',name:'梁素棠音色',alias:'@audio3'}];
 let edited=source;
 const compiled=inlineVoiceAliases(source,voices,{onPromptEdit:({start,end,text})=>{edited=edited.slice(0,start)+text+edited.slice(end);}});
 assert.equal(compiled,expected);
 assert.equal(edited,expected);
 assert.equal(inlineVoiceAliases(compiled,voices),expected);
});
test('voice matching leaves a different manually anchored audio alias and does not attach to a prefix or other fields',()=>{
 const source='【基础设定】\n人物：时江晚、林秋雨。\n音色：时江晚妈妈语气沉；林秋雨（参考@audio4），语气急。';
 assert.equal(inlineVoiceAliases(source,cards),source);
});
test('no voice field is invented; silent cast and ambiguous ages are not guessed',()=>{assert.equal(inlineVoiceAliases('【基础设定】\n人物：时江晚。',cards),'【基础设定】\n人物：时江晚。');assert.equal(inlineVoiceAliases(prompt,[{uid:'young',name:'时江晚',ageStage:'童年',alias:'@audio1'},{uid:'old',name:'时江晚',ageStage:'老年',alias:'@audio2'}]),prompt);});
import{compileVoiceBinding}from'./voiceBinding.js';import{storyboardSourcePrompt}from'./promptAssetUsage.js';
test('explicit voice clauses supply existing scene identities without adding text or duplicate OS media',()=>{const entry={id:'e',sceneId:'1-1',prompt};const snapshot={voiceCards:cards.map(c=>({...c,sceneIds:['1-1'],reference:{id:c.uid,kind:'audio',filePath:'D:/'+c.uid+'.wav'}}))};const result=compileVoiceBinding(snapshot,entry,{speakers:[]},{prompt,references:[]});assert.equal(result.references.length,2);assert.equal(result.prompt.replace(/（参考@audio\d+）/g,''),prompt);assert.doesNotMatch(result.prompt,/【人物正常对白音色参考】/);});
test('only provenance-proven compiled cloud content is treated as generated, genuine user changes remain distinct',()=>{const raw='original',compiled='original（参考@audio1）';assert.equal(storyboardSourcePrompt({content:compiled,generationConfig:{bindingSourcePrompt:raw,bindingCompiledPrompt:compiled}}),raw);assert.equal(storyboardSourcePrompt({content:compiled+' manual',generationConfig:{bindingSourcePrompt:raw,bindingCompiledPrompt:compiled}}),compiled+' manual');});
