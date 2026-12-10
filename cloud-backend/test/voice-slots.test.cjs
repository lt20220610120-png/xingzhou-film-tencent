const assert = require('node:assert/strict');
const test = require('node:test');
const { emptySlot, applyVoiceOperation, legacyVoiceProjection } = require('../src/voice-slots.cjs');

const identity = { name:'小禾',characterName:'小禾',ageStage:'child',sceneIds:['1-1'] };
const sample = id => ({id,sourceId:'sample-'+id,mediaId:'media-'+id,filename:id+'.wav',mime:'audio/wav'});
const add = (slot,id,legacyAdopted=false) => applyVoiceOperation(slot,{operation:'candidate',candidate:sample(id),identity,legacyAdopted});
const edit = (slot,operation,candidateId,expectedRevision=slot.revision) =>
  applyVoiceOperation(slot,{operation,candidateId,expectedRevision});

test('a role keeps the same slot and an atomic deletion adopts the latest surviving candidate',()=>{
  let slot=add(add(add(emptySlot('manual:original'),'a'),'b'),'c');
  slot=edit(slot,'adopt','a');
  slot=applyVoiceOperation(slot,{operation:'identity',identity:{...identity,name:'少年禾'},expectedRevision:slot.revision});
  assert.equal(slot.key,'manual:original');
  assert.equal(slot.identity.name,'少年禾');
  slot=edit(slot,'delete','a');
  assert.equal(slot.adoptedId,'c');
  slot=edit(slot,'delete','c');
  assert.equal(slot.adoptedId,'b');
  slot=edit(slot,'delete','b');
  assert.equal(slot.state,'empty');
  assert.equal(slot.adoptedId,null);
  assert.strictEqual(add(slot,'a',true),slot);
  slot=add(slot,'d');
  assert.equal(slot.adoptedId,null);
  assert.equal(edit(slot,'adopt','d').adoptedId,'d');
});

test('observers cannot overwrite a newer adoption and repeated migration keeps a unique pointer',()=>{
  let slot=add(emptySlot('小禾::child'),'a',true);
  assert.strictEqual(add(slot,'a',true),slot);
  assert.equal(slot.state,'migrated');
  slot=add(slot,'b',true);
  assert.equal(slot.state,'conflict');
  assert.equal(slot.adoptedId,null);
  assert.equal(slot.candidates.length,2);
  const confirmation=edit(slot,'adopt','a');
  assert.throws(()=>edit(confirmation,'delete','a',slot.revision),{status:409});
  const late=add(confirmation,'c',true);
  assert.equal(late.adoptedId,'a');
  assert.equal(late.state,'confirmed');
});

test('the historical projection requires exact proven identity and never infers from length or name',()=>{
  const sources=[
    {id:'a',project_id:'p',kind:'audio',object_path:'projects/p/audio/a.wav',note:'分镜音频 [voice:小禾::child:c1]',filename:'同名.wav'},
    {id:'b',project_id:'p',kind:'audio',object_path:'projects/p/audio/b.wav',note:'参考素材 [独立]',filename:'同名.wav'},
    {id:'c',project_id:'p',kind:'audio',object_path:'projects/p/audio/c.wav',note:'分镜音频 [voice:小禾::elder:c1]'},
    {id:'d',project_id:'p',kind:'audio',object_path:'projects/p/audio/d.wav',note:'分镜音频 [voice:小禾::elder:c2]'},
    {id:'e',project_id:'p',kind:'audio',object_path:'projects/p/audio/e.wav',note:'分镜音频 [未知]'},
  ];
  const projection=legacyVoiceProjection('p',[],sources);
  assert.deepEqual(projection.slots.map(s=>[s.key,s.state]),[['小禾::child','historical']]);
  assert.deepEqual(projection.unclaimed.map(s=>s.id).sort(),['c','d','e']);
  const after=add(projection.slots[0],'new',true);
  assert.equal(after.state,'migrated');
  assert.equal(after.adoptedId,'new');
  assert.equal(legacyVoiceProjection('p',[edit(after,'delete','new')],sources).slots[0].state,'empty');
});
