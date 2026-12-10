import test from 'node:test';
import assert from 'node:assert/strict';
import {assertReadyVoiceSlots,portableVoiceSlots,projectCurrentVoiceSlots} from './projectVoiceSlots.js';
import {numberedReferences} from './generationReferences.js';

test('abandoned positions retain order and an independent identical file remains independent',()=>{
 const old={id:'voice:中:c',kind:'audio',mediaId:'old',name:'中音色',filePath:'stale.wav'};
 const independent={id:'own',kind:'audio',mediaId:'own',filePath:'stale.wav'};
 const view={legacyReferences:[{key:'中',mediaId:'old',referenceId:'voice:中:c'}],slots:[]};
 const refs=[{id:'a',kind:'audio'},old,independent];
 const empty=projectCurrentVoiceSlots(refs,'p',view);
 assert.equal(empty[1].filePath,undefined);
 assert.deepEqual(numberedReferences(empty).map(item=>item.alias),['@audio1','@audio2','@audio3']);
 assert.equal(empty[2],independent);
 assert.throws(()=>assertReadyVoiceSlots(empty),{code:'VOICE_SLOT_EMPTY'});
 view.slots=[{key:'中',identity:{name:'中'},adoptedId:'new',candidates:[{id:'new',filename:'sample.m4a'}]}];
 const adopted=projectCurrentVoiceSlots(refs,'p',view);
 assert.equal(adopted[1].mediaId,'new');
 assert.equal(adopted[1].filename,'中音色.m4a');
 assert.doesNotThrow(()=>assertReadyVoiceSlots(adopted));
 assert.deepEqual(portableVoiceSlots(adopted,'p',view)[1],{id:'voice-slot:中',kind:'audio',name:'中音色',filename:'中音色.m4a',mime:undefined,voiceSlotKey:'中',projectId:'p'});
});
