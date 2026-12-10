const assert=require('node:assert/strict');
const test=require('node:test');
const {resolveSubmissionVoiceSlots,assertCurrentSubmissionVoices}=require('./storyboard-voice-submission.cjs');

const ref=(key)=>({id:'voice-slot:'+key,voiceSlotKey:key,kind:'audio',projectId:'sample',name:key+'音色'});
const slot=(key,id)=>({key,identity:{name:key},adoptedId:id,candidates:id?[{id,filename:id+'.wav',mime:'audio/wav'}]:[]});
const input={projectId:'sample',kind:'video',prompt:'A@audio1 B@audio2 C@audio3',references:[ref('A'),ref('B'),ref('C')],modelCapabilities:{maxAudios:1}};

test('the main process checks empty positions before capacity can hide them',async()=>{
 let reads=0;
 const view={slots:[slot('A','a1'),slot('B',null),slot('C','c1')]};
 await assert.rejects(resolveSubmissionVoiceSlots(input,{readView:async()=>view,resolveMedia:async()=>{reads++;}}),{code:'VOICE_SLOT_EMPTY'});
 assert.equal(reads,0);
 assert.equal(input.prompt,'A@audio1 B@audio2 C@audio3');
});

test('freshly adopted sample reaches the provider and a later change stops the dispatch guard',async()=>{
 const view={slots:[slot('A','a1'),slot('B','b2'),slot('C','c1')]};
 const prepared=await resolveSubmissionVoiceSlots(input,{readView:async()=>view,resolveMedia:async p=>({
  id:p.mediaId,projectId:p.projectId,url:'https://audio.example.invalid/'+p.mediaId,filename:p.mediaId+'.wav',
 })});
 assert.equal(prepared.references[1].url,'https://audio.example.invalid/b2');
 assert.equal(prepared.storyboardSourceReferences[1].url,undefined);
 assert.equal(prepared.storyboardSourceReferences[1].mediaId,undefined);
 assert.deepEqual(prepared.storyboardVoiceSelection,[['A','a1'],['B','b2'],['C','c1']]);
 await assertCurrentSubmissionVoices(prepared,async()=>view);
 view.slots[1]=slot('B','b3');
 await assert.rejects(assertCurrentSubmissionVoices(prepared,async()=>view),{code:'VOICE_SLOT_CHANGED',beforeSubmission:true});
});

test('local past adoption resolves to current file through the same fixed slot',async()=>{
 const {localVoiceSlotView}=await import('../core/projectVoiceSlots.js');
 const view=localVoiceSlotView({voiceProfiles:{B:{confirmed:{id:'b2'},candidates:[{id:'b2',filePath:'new.wav',filename:'new.wav'}]}}});
 const prepared=await resolveSubmissionVoiceSlots({...input,references:[{id:'voice:B:b1',kind:'audio',filePath:'old.wav'}]},
  {readView:async()=>view,resolveMedia:()=>assert.fail('must not call cloud')});
 assert.equal(prepared.references[0].filePath,'new.wav');
 assert.equal(prepared.storyboardSourceReferences[0].voiceSlotKey,'B');
});
