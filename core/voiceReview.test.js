import {prepareAutomaticVoice,recoverCharacterVoiceResults,addLocalVoiceCandidates,generateCharacterVoice} from './voiceReview.js';
import test from 'node:test';import assert from 'node:assert/strict';
import {projectVoiceRoster,projectVoiceCards,validateEpisodeVoices} from './characterVoices.js';
import {voiceGenerationSettings,voiceGenerationRequest,runVoiceBatch,completeVoiceCard,removeCharacterVoice} from './voiceReview.js';

test('one-click completion expands short existing quote with model and keeps original evidence separate',async()=>{
 const evidence='李大川：别在这儿趴窝呀！',content='1-1 日 外\n'+evidence,character={key:'a',name:'李大川',quote:'别在这儿趴窝呀！',evidence,sceneIds:['1-1']};let profile={draft:{instructions:'用户音色'}};let calls=0;
 const store={snapshot:()=>({episodes:{1:{sourceContent:content,scenes:[{id:'1-1',source:content}]}},voiceProfiles:{a:profile}}),setVoiceProfile:async(k,fn)=>{profile=fn(profile);}};
 const api={aiChat:async request=>{calls++;assert.match(request.messages[0].content,/3.*5/);return JSON.stringify({quote:character.quote,evidence,sampleQuote:character.quote+'我怎么这么倒霉，偏偏赶上这个时候。',language:'Chinese'});}};
 await completeVoiceCard({character,store,api,model:{id:'text'},project:{episodes:[{episodeNumber:1,content}]}});
 assert(profile.draft.quote.startsWith(character.quote));assert(profile.draft.quote.length>character.quote.length);assert.equal(profile.preparationEvidence,evidence);assert.equal(profile.sampleExpansion.originalQuote,character.quote);assert.equal(profile.draft.instructions,'用户音色');
 await completeVoiceCard({character,store,api,model:{id:'text'},project:{episodes:[{episodeNumber:1,content}]}});assert.equal(calls,1);
});
test('late short-sample expansion cannot overwrite a manual edit',async()=>{
 const character={key:'a',name:'甲',quote:'走吧。',sceneIds:['1-1']},content='1-1 日 内\n甲：走吧。';let profile={draft:{quote:'走吧。'}};
 const store={snapshot:()=>({episodes:{1:{sourceContent:content,scenes:[{id:'1-1',source:content}]}},voiceProfiles:{a:profile}}),setVoiceProfile:async(k,fn)=>{profile=fn(profile);}};
 await completeVoiceCard({character,store,api:{aiChat:async()=>{profile.draft.quote='人工刚刚填写的新句子';return JSON.stringify({sampleQuote:'走吧。大家还等着我们，别让他们太着急了。'});}},model:{id:'t'},project:{episodes:[{episodeNumber:1,content}]}});assert.equal(profile.draft.quote,'人工刚刚填写的新句子');
});

test('deleting the adopted local voice selects the newest remaining sample and blocks old recovery',async()=>{
 let profile={candidates:[{id:'first',url:'first.wav'},{id:'local-upload',url:'upload.wav'},{id:'generated',sourceResultId:'result-1',filePath:'generated.wav'}],confirmed:{id:'generated',filePath:'generated.wav'}};
 const deleted=[];const store={snapshot:()=>({voiceProfiles:{character:profile}}),setVoiceProfile:async(key,update)=>{profile=update(profile);}};
 await removeCharacterVoice({character:{key:'character'},store,api:{audioResultDelete:async({id})=>deleted.push(id)},id:'generated'});
 assert.deepEqual(deleted,[]);assert.deepEqual(profile.candidates.map(sample=>sample.id),['first','local-upload']);assert.equal(profile.confirmed.id,'local-upload');
 await removeCharacterVoice({character:{key:'character'},store,api:{audioResultDelete:async()=>assert.fail('uploaded audio has no generated result')},id:'local-upload'});
 assert.equal(profile.confirmed.id,'first');
 await removeCharacterVoice({character:{key:'character'},store,api:{},id:'first'});
 assert.equal(profile.confirmed,undefined);
 assert.equal(await recoverCharacterVoiceResults({characters:[{key:'character'}],store,api:{audioResultsList:async()=>[{id:'result-1',filePath:'generated.wav',voiceTarget:{projectId:'p',accountId:'editor',characterKey:'character'}}]},projectId:'p',accountId:'editor'}),0);
 assert.equal(profile.candidates.length,0);
});
test('blank optional voice description still sends identity and evidence to TTS without speaking it',()=>{
 const c={name:'小林',characterName:'小林',description:'32岁司机，沉稳朴素',ageStage:'default',quote:'回家。',evidence:'小林：回家。'};
 const r=voiceGenerationRequest(c,{draft:{instructions:''}},{model:'Qwen-VoiceDesign'});assert.equal(r.input,'回家。');assert.match(r.instructions,/32岁司机/);assert.match(r.instructions,/小林：回家。/);assert.doesNotMatch(r.instructions,/声音设计与表演/);
});
test('manual completion reads character identity and fills authentic dialogue, never optional description',async()=>{
 const ep={episodeNumber:1,content:'1-1 日 内\n小林：回家。'},c={key:'m',name:'小林',characterName:'小林',description:'司机',quote:'',sceneIds:['1-1']};let profile={manual:{name:'小林'},draft:{instructions:''}};
 const store={snapshot:()=>({episodes:{1:{sourceContent:ep.content,scenes:[{id:'1-1',source:ep.content}]}},voiceProfiles:{m:profile}}),setVoiceProfile:async(k,fn)=>{profile=fn(profile);}};
 const api={aiChat:async p=>{assert.match(p.messages[1].content,/司机/);return JSON.stringify({quote:'回家。',sampleQuote:'回家。大家都在等我们，早点回去让他们放心。',evidence:'小林：回家。',instructions:'不该填入',language:'Chinese'});}};
 await completeVoiceCard({character:c,store,api,model:{id:'q'},project:{episodes:[ep]}});assert(profile.draft.quote.startsWith('回家。'));assert.equal(profile.draft.instructions,'');
});
test('age stages use separate cards and only the matching scene receives its sample',()=>{
 const episodes=[1,2,3].map(n=>({episodeNumber:n,content:`${n}-1 日 内\n小林（幼年）：回家。\n${n}-2 日 内\n小林：回来。`}));const ledger={episodes:{},voiceProfiles:{小林:{confirmed:{id:'a',filePath:'a.wav'}},'小林::child':{confirmed:{id:'b',filePath:'b.wav'}}}};
 for(const e of episodes){const scenes=[1,2].map(s=>({id:`${e.episodeNumber}-${s}`,source:e.content.split(`${e.episodeNumber}-2`)[s===1?0:1],items:[{category:'character',name:'【小林-衣服】'}]}));ledger.episodes[e.episodeNumber]={sourceContent:e.content,scenes,voiceAnalysis:{sourceContent:e.content,scenes:scenes.map((s,i)=>({sceneId:s.id,appearances:[{name:'小林',ageStage:i?'default':'child'}],speakers:[{key:i?'小林':'小林::child',name:'小林',ageStage:i?'default':'child',quote:i?'回来。':'回家。',instructions:'自然清晰',language:'Chinese'}]}))}};}
 const roster=projectVoiceRoster({episodes},ledger);assert.equal(roster.characters.length,2);assert(roster.characters.every(c=>c.major));
 const cards=projectVoiceCards({id:'p',episodes},ledger);assert.deepEqual(cards.find(c=>c.key==='小林::child').sceneIds,['1-1','2-1','3-1']);assert.deepEqual(cards.find(c=>c.key==='小林').sceneIds,['1-2','2-2','3-2']);
});
test('manual cards persist scene scope and generation reads completed defaults without overwriting edits',()=>{
 const project={episodes:[{episodeNumber:1,content:'1-1 日 内\n甲：好。'}]},ledger={episodes:{},voiceProfiles:{manual1:{manual:{name:'甲音色',characterName:'甲',description:'青年',sceneIds:['1-1'],quote:'好。'},draft:{instructions:'用户声线',language:'Chinese'}}}};
 const c=projectVoiceRoster(project,ledger).characters[0];assert.equal(c.manual,true);assert.equal(c.major,true);assert.deepEqual(c.speakingSceneIds,['1-1']);assert.equal(voiceGenerationSettings(c,ledger.voiceProfiles.manual1,{model:'VoiceDesign'}).instructions,'用户声线');
});
test('batch skips existing samples and confirmation, continues individual failures',async()=>{
 const profiles={a:{candidates:[{id:'old'}]},b:{},c:{}},calls=[];
 const result=await runVoiceBatch({characters:['a','b','c'].map(key=>({key,name:key})),getProfile:k=>profiles[k],mode:'generate',job:{},generate:async c=>{calls.push(c.key);if(c.key==='b')throw Error('失败');}});
 assert.deepEqual(calls,['b','c']);assert.equal(result.errors.length,1);assert.equal(result.done,1);
});

test('voice batch overlaps up to requested concurrency, preserves all outcomes and chooses first sample',async()=>{
 let active=0,peak=0;const adopted=[];
 const result=await runVoiceBatch({characters:Array.from({length:6},(_,i)=>({key:String(i),name:'人物'+i})),getProfile:()=>({}),mode:'generate',concurrency:3,generate:async c=>{active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,8));active--;if(c.key==='1')throw Error('one failure');}});
 assert.equal(peak,3);assert.equal(result.done,5);assert.equal(result.errors.length,1);
 await runVoiceBatch({characters:[{key:'a'}],getProfile:()=>({candidates:[{id:'first'},{id:'last'}]}),mode:'adopt',adopt:async(c,id)=>adopted.push(id)});assert.deepEqual(adopted,['first']);
});

test('cancelled concurrent batch does not dispatch remaining cards',async()=>{
 const job={},calls=[];await runVoiceBatch({characters:[1,2,3,4,5].map(key=>({key,name:String(key)})),getProfile:()=>({}),mode:'generate',concurrency:2,job,generate:async c=>{calls.push(c.key);job.cancelled=true;}});assert(calls.length<=2);assert(!calls.includes(3));
});
test('empty saved draft cannot hide an already read genuine quote; nonempty manual quote still wins',()=>{
 const c={name:'小林',quote:'回家。',language:'Chinese'};
 assert.equal(voiceGenerationSettings(c,{draft:{quote:''}}).quote,'回家。');
 assert.equal(voiceGenerationSettings(c,{draft:{quote:'  '}}).quote,'回家。');
 assert.equal(voiceGenerationSettings(c,{draft:{quote:'用户填写'}}).quote,'用户填写');
});
test('existing exact normal dialogue evidence fills the quote without calling a model',async()=>{
 const evidence='李大川（焦急）： “别在这儿趴窝啊！”',content='1-1 日 外\n'+evidence,c={key:'李大川',name:'李大川',characterName:'李大川',quote:'',evidence,sceneIds:['1-1'],speakingSceneIds:['1-1']};let profile={draft:{quote:'',instructions:'用户特殊音色'}};
 const store={snapshot:()=>({episodes:{1:{sourceContent:content,scenes:[{id:'1-1',source:content}]}},voiceProfiles:{李大川:profile}}),setVoiceProfile:async(k,fn)=>{profile=fn(profile);}};
 await completeVoiceCard({character:c,store,api:{aiChat:()=>{throw Error('已有依据不应调用模型');}},project:{episodes:[{episodeNumber:1,content}]}});
 assert.equal(profile.draft.quote,'别在这儿趴窝啊！');assert.equal(profile.draft.instructions,'用户特殊音色');
});
test('evidence extraction refuses another speaker, stale sources and offscreen speech',async()=>{
 for(const evidence of ['周凯： “别走！”','李大川（心声）： “别走！”','李大川（VO）： “别走！”','李大川（电话画外声）： “别走！”','李大川（V.O.）： “别走！”','李大川（O.S.）： “别走！”']){
  const content='1-1 日 外\n'+evidence,c={key:'李大川',name:'李大川',characterName:'李大川',quote:'',evidence,sceneIds:['1-1']};let profile={draft:{quote:''}};
  const store={snapshot:()=>({episodes:{1:{sourceContent:content,scenes:[{id:'1-1',source:content}]}},voiceProfiles:{李大川:profile}}),setVoiceProfile:async(k,fn)=>{profile=fn(profile);}};
  await assert.rejects(completeVoiceCard({character:c,store,api:{},project:{episodes:[{episodeNumber:1,content}]}}),/请选择信息补全模型/);assert.equal(profile.draft.quote,'');
 }
});

test('automatic voices retain a short sample, extend its text and adopt the first sample over three seconds',async()=>{
 let profile={draft:{quote:'走吧。大家都在等我们，别让他们太着急了。'}};const content='1-1 日 内\n甲：走吧。',character={key:'a',name:'甲',quote:'走吧。',sceneIds:['1-1']};
 const store={snapshot:()=>({episodes:{1:{sourceContent:content,scenes:[{id:'1-1',source:content}]}},voiceProfiles:{a:profile}}),setVoiceProfile:async(k,fn)=>{profile=fn(profile);}};
 let calls=0;await prepareAutomaticVoice({character,store,project:{episodes:[{episodeNumber:1,content}]},selected:{id:'voice'},model:{id:'text'},api:{audioGenerate:async()=>({id:'a'+(++calls),url:'sample.wav',duration:calls===1?2.5:4}),audioResultRetain:async()=>({filePath:'kept.wav'}),aiChat:async()=>JSON.stringify({quote:profile.draft.quote,sampleQuote:profile.draft.quote+'我们现在就一起出发吧。',language:'Chinese'})}});
 assert.equal(calls,2);assert.equal(profile.candidates.length,2);assert.equal(profile.confirmed.id,'a2');
});

test('local upload, generation and recovery share the audio validation gate',async()=>{
 let profile={};
 const character={key:'actor',name:'甲',quote:'回家。'};
 const store={snapshot:()=>({voiceProfiles:{actor:profile}}),setVoiceProfile:async(key,reduce)=>{profile=reduce(profile);}};
 const valid={id:'valid',filePath:'D:/fixture/valid.wav'},invalid={id:'invalid',filePath:'D:/fixture/invalid.wav'};
 const api={
  async validateProjectVoiceAudio({projectId,filePath}){
   assert.equal(projectId,'p');
   if(filePath===invalid.filePath)throw Error('音轨无法播放');
   return {duration:0.1,mime:'audio/wav'};
  },
  audioGenerate:async()=>invalid,
  audioResultsList:async()=>[{...invalid,voiceTarget:{projectId:'p',accountId:'operator',characterKey:'actor'}}],
 };
 await assert.rejects(addLocalVoiceCandidates({character,store,api,projectId:'p',samples:[invalid,valid]}),/音轨无法播放/);
 assert.deepEqual(profile.candidates.map(sample=>[sample.id,sample.duration]),[['valid',0.1]]);
 await assert.rejects(generateCharacterVoice({character,store,api,selected:{id:'synthetic'},target:{projectId:'p'}}),/音轨无法播放/);
 assert.equal(await recoverCharacterVoiceResults({characters:[character],store,api,projectId:'p',accountId:'operator'}),0);
 assert.deepEqual(profile.candidates.map(sample=>sample.id),['valid']);
});
