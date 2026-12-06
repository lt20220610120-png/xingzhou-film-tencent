import test from 'node:test';
import assert from 'node:assert/strict';
import * as sceneReferences from './storyboardSceneReferences.js';
import {removeGenerationReference,generationReferenceKey} from './automaticReferences.js';
import {rememberStoryboardRemoval,storyboardRecoveryBaseline,restoreStoryboardReferences} from './storyboardReferenceRecovery.js';
import {canRefreshStoryboardBinding,storyboardPromptValue,storyboardSaveUpdates} from './promptAssetUsage.js';
import {storyboardBatchItems} from './storyboardBatch.js';

const image=id=>({id,url:'https://fixture/'+id+'.png'});
const {storyboardSceneReferences,importStoryboardSceneReferences,fillStoryboardFoundationReferences,storyboardFoundationIssues}=sceneReferences;
const asset=(id,sceneIds=['1-1'])=>({id,projectId:'p',category:'prop',name:id,sceneIds,images:[image(id)]});
const fixture=()=>({projectId:'p',episode:1,scene:'1-1',assets:[{...asset('hero'),images:[image('old'),image('new')],adoptedImageId:'new'},asset('prop'),asset('elsewhere',['1-2']),{...asset('other-project'),projectId:'other'}, {...asset('unmade'),images:[]}],media:[
 {id:'upload',kind:'image',projectId:'p',episode:1,scene:'1-1',url:'https://fixture/upload.png'},
 {id:'numeric',kind:'video',projectId:'p',episode:1,scene:'1',url:'https://fixture/video.mp4'},
 {id:'episode-only',kind:'image',episode:1,url:'https://fixture/e.png'},
 {id:'other-scene',kind:'audio',episode:1,scene:'1-2',url:'https://fixture/a.wav'},
 {id:'other-episode',kind:'audio',episode:2,scene:'1',url:'https://fixture/b.wav'},
 {id:'foreign',kind:'image',projectId:'foreign',episode:1,scene:'1-1',url:'https://fixture/f.png'}],binding:{snapshot:{cards:[],voiceCards:[
 {sceneIds:['1-1'],name:'音色',reference:{id:'voice',kind:'audio',url:'https://fixture/voice.wav'}},
 {sceneIds:['1-1'],pendingAudio:true,reference:{id:'pending',kind:'audio',url:'https://fixture/pending.wav'}},
 {sceneIds:['1-2'],reference:{id:'wrong',kind:'audio',url:'https://fixture/wrong.wav'}}]}}});

test('scene import uses all scene inventory instead of per-prompt decisions, adopted pictures and ready voices only',()=>{
 const f=fixture();f.binding.snapshot.cards=[{assetId:'prop',sceneIds:['1-1'],entryIds:['another-prompt']}];
 assert.deepEqual(storyboardSceneReferences(f).map(r=>r.id),['hero','prop','upload','numeric','voice']);
 // Scene inventory remains usable even when this prompt's old edition is gone.
 assert.deepEqual(storyboardSceneReferences({...f,binding:{currentSnapshot:f.binding.snapshot},shot:{generationConfig:{bindingVersionId:'deleted-edition'}}}).map(r=>r.id),['hero','prop','upload','numeric','voice']);
 assert.deepEqual(storyboardSceneReferences({...f,scene:'2-1'}),[]);
});
test('scene links in the shared inventory supplement incomplete asset scene IDs, without duplicate identities',()=>{
 const f=fixture();f.assets[1].sceneIds=[];f.binding.snapshot.cards=[{assetId:'prop',sceneIds:['1-1']}];
 f.media.push({...f.media[0]});
 const refs=storyboardSceneReferences(f);assert.equal(refs.filter(r=>r.id==='prop').length,1);assert.equal(refs.filter(r=>r.id==='upload').length,1);
});
test('appending scene references preserves text, manual references, exclusions, settings and aliases',()=>{
 const current={prompt:'手改：@image1 与 @audio1',references:[{id:'manual',kind:'image',url:'https://fixture/manual.png'},{id:'voice',kind:'audio',url:'https://fixture/voice.wav'}],profileId:'chosen',libtvParams:{audio:'on'},autoReferenceExclusions:['image:prop','image:unrelated']};
 const refs=storyboardSceneReferences(fixture()),next=importStoryboardSceneReferences(current,refs,'1-1');
 assert.equal(next.prompt,current.prompt);assert.deepEqual(next.references.slice(0,2),current.references);assert.equal(next.profileId,'chosen');assert.deepEqual(next.libtvParams,current.libtvParams);
 assert.deepEqual(next.autoReferenceExclusions,['image:prop','image:unrelated']);assert.equal(next.references.length,5);assert.equal(next.autoReferenceOrder[0].alias,'@image1');assert.equal(next.autoReferenceOrder[1].alias,'@audio1');
 assert.deepEqual(importStoryboardSceneReferences(next,refs,'1-1'),next);assert.equal(current.references.length,2);
});
test('manual scene selection and a removed prop survive refreshed binding, save/reopen and batch generation',()=>{
 const shot={id:'s',label:'1-1-1',content:'原词',storyboardPublicationId:'pub',generationConfig:{referenceBindingMode:'storyboard',bindingCompiledPrompt:'原词',bindingExpectedReferences:['new'],references:[{...image('new'),kind:'image'}]}};
 const imported=importStoryboardSceneReferences({...shot.generationConfig,prompt:shot.content},storyboardSceneReferences(fixture()),'1-1');
 const removed=rememberStoryboardRemoval(imported,removeGenerationReference(imported,'image:prop'));
 assert.equal(canRefreshStoryboardBinding({dirty:true,value:removed},shot),false);
 assert.deepEqual(storyboardPromptValue({error:'read failed'},shot,removed,'owner').references,removed.references);
 const updates=storyboardSaveUpdates(removed),saved={...shot,...updates},reopened=storyboardPromptValue({},saved,{...updates.generationConfig,prompt:updates.content},'owner');
 assert.equal(reopened.storyboardSceneImport,'1-1');assert.ok(!reopened.references.some(r=>r.id==='prop'));
 const project={id:'p',episodes:[{id:'e',episodeNumber:1,storyboardPrompts:[saved]}]};
 const batch=storyboardBatchItems({project,scope:'scene',episodeId:'e',sceneId:'1-1'});
 assert.deepEqual(batch[0].value.references,reopened.references);assert.equal(batch[0].value.prompt,shot.content);
 const baseline=storyboardRecoveryBaseline(saved,reopened,[],null),restored=restoreStoryboardReferences(reopened,baseline,['image:prop']);
 assert.ok(restored.references.some(r=>r.id==='prop'));assert.ok(!restored.autoReferenceExclusions.includes('image:prop'));
});
test('reimport leaves manually removed scene materials for explicit recovery',()=>{
 const refs=storyboardSceneReferences(fixture()),initial=importStoryboardSceneReferences({prompt:'内容',references:[]},refs,'1-1');
 const removed=rememberStoryboardRemoval(initial,removeGenerationReference(initial,generationReferenceKey(refs[0])));
 assert.equal(importStoryboardSceneReferences(removed,refs,'1-1'),removed);
 const baseline=storyboardRecoveryBaseline({},removed,refs,null);
 const restored=restoreStoryboardReferences(removed,baseline,[generationReferenceKey(refs[0])]);
 assert.ok(restored.references.some(ref=>ref.id===refs[0].id));
 assert.ok(!restored.autoReferenceExclusions.includes(generationReferenceKey(refs[0])));
});

test('scene import adds a missing tag for a reference that is already selected',()=>{
 const refs=storyboardSceneReferences(fixture()).map(ref=>ref.id==='prop'?{...ref,name:'钥匙串'}:ref);
 const current={prompt:'【基础设定】\n道具：钥匙串一串，置于桌上。',references:[refs[1]]};
 const next=importStoryboardSceneReferences(current,refs,'1-1');
 assert.equal(next.prompt,'【基础设定】\n道具：钥匙串一串（参考@image1），置于桌上。');
 assert.equal(next.references[0],refs[1]);
 assert.equal(importStoryboardSceneReferences(next,refs,'1-1'),next);
});

const slot=(id,name,category)=>({id,assetId:id,assetImageSlot:true,projectId:'p',kind:'image',name,category});
test('foundation fill appends only named subjects, leaves original seats and manual tags in place, and is idempotent',()=>{
 const existing=slot('one','梁素棠','character'),manual=slot('manual','未点名','prop');
 const refs=[slot('key','钥匙串','prop'),slot('other','未点名','character'),slot('two','梁彩萍','character'),existing];
 const current={prompt:'【基础设定】\n人物：梁素棠,面向梁彩萍；梁彩萍，坐在廊下。\n道具：陶婶的钥匙串一串，置于桌上。\n【动作】\n手改参考 @image1',references:[manual,existing]};
 const next=fillStoryboardFoundationReferences(current,refs);
 assert.deepEqual(next.references.map(r=>r.id),['manual','one','two','key']);
 assert.equal(next.prompt,'【基础设定】\n人物：梁素棠（参考@image2）,面向梁彩萍；梁彩萍（参考@image3），坐在廊下。\n道具：陶婶的钥匙串一串（参考@image4），置于桌上。\n【动作】\n手改参考 @image1');
 assert.equal(fillStoryboardFoundationReferences(next,refs),next);
});

test('both actions protect removed asset identities across legacy aliases and do not resolve ambiguous outfits by ignoring exclusions',()=>{
 const casual=slot('casual','梁素棠-常服','character'),formal=slot('formal','梁素棠-喜服','character');
 const removed={...casual,id:'casual:legacy'};
 const excluded={prompt:'【基础设定】\n人物：梁素棠站在院里。',references:[],autoReferenceExclusions:['image:casual:legacy'],storyboardRemovedReferences:[removed]};
 const candidates=[casual,formal];
 assert.equal(fillStoryboardFoundationReferences(excluded,candidates),excluded);
 const imported=importStoryboardSceneReferences(excluded,candidates,'1-1');
 assert.equal(imported.prompt,excluded.prompt);
 assert.deepEqual(imported.references.map(ref=>ref.id),['formal']);
 assert.deepEqual(imported.autoReferenceExclusions,['image:casual:legacy']);
});

test('foundation checks identify the specific missing item and ignore an intentional removal',()=>{
 const actor=slot('actor','梁素棠','character'),key=slot('key','钥匙串','prop');
 const value={prompt:'【基础设定】\n人物：梁素棠,站在院中；\n道具：钥匙串一串，放在桌上；窗扣一副，关闭。',references:[actor],autoReferenceExclusions:['image:key'],storyboardRemovedReferences:[key]};
 assert.deepEqual(storyboardFoundationIssues(value,[actor,key]),['缺少道具：窗扣']);
});

test('scene import and foundation fill do not re-add a removed voice after the sample changes',()=>{
 const voice=sample=>({id:'voice:梁素棠:'+sample,kind:'audio',name:'梁素棠音色',characterName:'梁素棠',url:'https://fixture/'+sample+'.wav'});
 const old=voice('old'),adopted=voice('adopted');
 const value={prompt:'【基础设定】\n音色：梁素棠，语气平静。',references:[],storyboardRemovedReferences:[old],autoReferenceExclusions:['audio:'+old.id]};
 assert.equal(importStoryboardSceneReferences(value,[adopted],'1-1'),value);
 assert.equal(fillStoryboardFoundationReferences(value,[adopted]),value);
 assert.deepEqual(storyboardFoundationIssues(value,[adopted]),[]);
});

test('foundation fill and issue checking separate pending voice identity from present media',()=>{
 const actor=slot('actor','梁素棠','character');
 const pending={id:'voice:梁素棠:pending',kind:'audio',name:'梁素棠音色',characterName:'梁素棠',pendingAudio:true};
 const value={prompt:'【基础设定】\n音色：梁素棠，语气平静。\n人物：梁素棠站在院里。',references:[]};
 const next=fillStoryboardFoundationReferences(value,[pending,actor]);
 assert.equal(next.prompt,'【基础设定】\n音色：梁素棠，语气平静。\n人物：梁素棠（参考@image1）站在院里。');
 assert.deepEqual(storyboardFoundationIssues(next,[pending,actor]),['梁素棠已关联音色身份，暂无可发送样音']);
 const adopted={...pending,pendingAudio:false,url:'https://fixture/adopted.wav'};
 const withVoice=fillStoryboardFoundationReferences(next,[adopted,actor]);
 assert.equal(withVoice.prompt,'【基础设定】\n音色：梁素棠（参考@audio1），语气平静。\n人物：梁素棠（参考@image1）站在院里。');
});
