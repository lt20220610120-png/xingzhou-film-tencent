import assert from 'node:assert/strict';
import test from 'node:test';
import {projectVoiceCards} from './characterVoices.js';
import {applyCloudVoiceProfiles,getCloudVoiceStore,getProjectVoiceStore} from './cloudVoiceProfiles.js';

const projectId='9a686a98-e505-44c9-87c6-23b1422d10f8';
const firstId='960da870-ddc2-42d2-ad89-3550894bf2b7';
const secondId='a1539f66-151f-48ce-9e5b-c55ccc6a2191';
const identity={name:'甲',characterName:'甲',ageStage:'default',sceneIds:['1-1'],manual:true};
const candidate=(id,extra={})=>({id,mediaId:id,kind:'audio',filename:'voice.wav',...extra});
const slot=(revision,adoptedId,candidates,extra={})=>({key:'actor',identity,revision,adoptedId,candidates,...extra});
const checkpoint=(voiceProfiles={})=>{
 let state={episodes:{},voiceProfiles};
 const listeners=new Set();
 return {snapshot:()=>state,subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},
  load:async()=>state,async setVoiceProfile(key,reduce){const profile=reduce(structuredClone(state.voiceProfiles[key]||{}));state={...state,voiceProfiles:{...state.voiceProfiles,[key]:profile}};for(const listener of listeners)listener();return profile;}};
};

test('a remote empty slot suppresses stale local samples while retaining private drafts',()=>{
 const local={voiceProfiles:{actor:{manual:{name:'旧名字'},confirmed:{id:'old',filePath:'old.wav'},draft:{quote:'不共享'}},other:{confirmed:{filePath:'old.wav'}}}};
 const remote=slot(3,null,[]);
 const projected=applyCloudVoiceProfiles(local,{slots:[remote]},projectId);
 assert.equal(projected.voiceProfiles.actor.manual.name,'甲');
 assert.equal(projected.voiceProfiles.actor.draft.quote,'不共享');
 assert.equal(projected.voiceProfiles.actor.confirmed,undefined);
 assert.equal(projected.voiceProfiles.other.confirmed,undefined);
 assert.equal(projected.cloudVoiceProfiles,true);
});

test('a late list cannot undo an acknowledged adoption, and a conflicted deletion fetches the current slot',async()=>{
 let remote=slot(1,firstId,[candidate(firstId),candidate(secondId)]);
 let pending;
 const api={
  collabListVoiceSlots:async()=>pending?await pending:{slots:[remote],unclaimed:[]},
  collabUpdateVoiceSlot:async input=>{
   if(input.expectedRevision!==remote.revision)throw Error('revision conflict');
   remote=slot(2,secondId,remote.candidates);
   return {slot:remote};
  }
 };
 const store=getCloudVoiceStore({api,projectId,accountId:'editor'});
 await store.load();
 let release;pending=new Promise(resolve=>{release=resolve;});
 const stale=store.load();
 await store.update('actor',{operation:'adopt',candidateId:secondId,expectedRevision:1});
 release({slots:[slot(1,firstId,remote.candidates)],unclaimed:[]});
 await stale;
 pending=null;
 assert.equal(store.snapshot().byKey.actor.adoptedId,secondId);
 remote=slot(3,null,[]);
 await assert.rejects(store.update('actor',{operation:'delete',candidateId:secondId,expectedRevision:2}),/revision conflict/);
 assert.equal(store.snapshot().byKey.actor.revision,3);
 assert.equal(store.snapshot().byKey.actor.adoptedId,null);
});

test('failed cloud upload keeps the source private and retries the exact same upload identity',async()=>{
 let shouldFail=true,calls=[];
 const api={
  collabListVoiceSlots:async()=>({slots:[],unclaimed:[]}),
  collabVoiceUpload:async request=>{
   calls.push(request);
   if(shouldFail)throw Error('offline');
   return {slot:slot(1,null,[candidate(request.candidateId,{sourceId:request.sourceId})])};
  }
 };
 const local=checkpoint(),project={id:projectId,episodes:[]};
 const store=getProjectVoiceStore({api,projectId,accountId:'editor',localStore:local,cloud:true});
 const source={id:firstId,filePath:'D:/known/sample.wav',sourceResultId:firstId};
 const character={key:'actor',...identity};
 await store.load(project);
 await assert.rejects(store.addVoiceCandidate(character,source,{}),/offline/);
 assert.equal(store.snapshot().voiceProfiles.actor?.candidates?.length||0,0);
 assert.equal(store.migration().filter(row=>row.sample).length,1);
 shouldFail=false;
 await store.migrate(project);
 assert.equal(calls[0].candidateId,calls[1].candidateId);
 assert.equal(calls[0].sourceId,calls[1].sourceId);
 assert.equal(store.snapshot().voiceProfiles.actor.candidates.length,1);
 assert.equal(store.migration().length,0);
});

test('cloud voice cards retain one position across renames, stage edits, replacement and empty slots',()=>{
 const shared={id:projectId,episodes:[{episodeNumber:1,content:'1-1 日 内'}],analysis_progress:{_sharedVoiceProfiles:{actor:{confirmed:{id:'stale',filePath:'must-not-play.wav'}}}}};
 const ledger={episodes:{1:{sourceContent:shared.episodes[0].content,scenes:[{id:'1-1'}]}}};
 const automatic={...identity,manual:false};
 const first=slot(1,firstId,[candidate(firstId)],{identity:automatic,state:'confirmed'});
 const replaced=slot(2,secondId,[candidate(secondId)],{identity:{...automatic,name:'改名',ageStage:'elder'},state:'confirmed'});
 const empty=slot(3,null,[],{identity:replaced.identity,state:'empty'});
 const cards=[first,replaced,empty].map(slot=>projectVoiceCards(shared,applyCloudVoiceProfiles(ledger,{slots:[slot]},projectId),{includePending:true})[0]);
 assert.deepEqual(cards.map(card=>card.reference.id),['voice-slot:actor','voice-slot:actor','voice-slot:actor']);
 assert.deepEqual(cards.map(card=>card.reference.mediaId),[firstId,secondId,undefined]);
 assert.deepEqual(cards.map(card=>card.pendingAudio),[false,false,true]);
 assert.equal(cards[1].name,'改名 · 老年');
});

test('a historical deletion blocks migration of the same legacy source identity on a late device',async()=>{
 const deleted=slot(4,null,[],{tombstones:['legacy:'+firstId]});
 const api={collabListVoiceSlots:async()=>({slots:[deleted],unclaimed:[]})};
 const local=checkpoint({actor:{manual:identity,candidates:[{id:firstId,filePath:'D:/known/old.wav'}]}});
 const store=getProjectVoiceStore({api,projectId,accountId:'editor',localStore:local,cloud:true});
 await store.load({id:projectId,episodes:[]});
 assert.equal(store.migration().length,0);
 assert.equal(store.snapshot().voiceProfiles.actor.candidates.length,0);
});
