import assert from 'node:assert/strict';
import test from 'node:test';
import {
  collabImageRouteKey, readCollabImageRoutes, writeCollabImageRoutes, resolveCollabImageRoute, setCollabImageRoute,
} from './collabImageRoute.js';

const codex={id:'codex',kind:'image',provider:'codexLocal',model:'gpt-image-2'};
const remote={id:'remote',kind:'image',provider:'custom',model:'custom-image'};
const libtv={id:'libtv',kind:'image',provider:'libtv',libtvOwnerKey:'owner',model:'lib-image-2',
  modelCatalog:[{id:'lib-image-2',kind:'image',name:'LibTV 图'}]};
const state={mediaProfiles:[codex,remote,libtv],activeImageApiId:remote.id};
const model=profile=>JSON.stringify([profile.id,profile.model]);
const scope={accountId:'first-user',projectId:'first-project'};
const keys={top:'xz-model:'+JSON.stringify([scope.accountId,'batch-image:'+scope.projectId]),
  slot:'xz-libtv-slot:'+JSON.stringify([libtv.libtvOwnerKey,JSON.stringify([scope.accountId,'batch-image:'+scope.projectId])]),
  card:'xz-model:'+JSON.stringify([scope.accountId,'asset-image:'+scope.projectId+':coat'])};
function storage(initial={}){
  const map=new Map(Object.entries(initial));
  return {getItem:key=>map.get(key)??null,setItem:(key,value)=>map.set(key,value),keys:()=>[...map.keys()]};
}
const read=(store,where=scope)=>readCollabImageRoutes(store,where.accountId,where.projectId);
const resolve=(store,settings=state,assetId,where=scope)=>
  resolveCollabImageRoute(settings,read(store,where),{storage:store,...where,assetId});

test('browsing a project follows the configured image API and leaves storage untouched',()=>{
  const store=storage({[keys.top]:model(codex),[keys.card]:model(codex)});
  assert.deepEqual(resolve(store),{modelId:model(remote),slotId:''});
  assert.deepEqual(resolve(store,state,'coat'),{modelId:model(remote),slotId:''});
  assert.deepEqual(resolve(store,{...state,activeImageApiId:libtv.id},'coat'),{modelId:model(libtv),slotId:''});
  assert.deepEqual(store.keys(),[keys.top,keys.card]);
});

test('scoped legacy nondefault model and explicit LibTV account are retained while vanished routes fall back',()=>{
  const store=storage({[keys.top]:model(libtv),[keys.slot]:'slot-b'});
  assert.deepEqual(resolve(store,state,'coat'),{modelId:model(libtv),slotId:'slot-b'});
  assert.deepEqual(resolve(store,{...state,mediaProfiles:[codex,remote]},'coat'),{modelId:model(remote),slotId:''});
  assert.deepEqual(resolve(store,state,'coat',{...scope,accountId:'second-user'}),{modelId:model(remote),slotId:''});
  const first=storage({[keys.top]:model(libtv),[keys.slot]:'slot-b'});
  assert.deepEqual(resolve(first,{...state,mediaProfiles:[libtv,codex,remote]},'coat'),{modelId:model(libtv),slotId:'slot-b'});
});

test('explicit card selections survive reload independently and any top edit clears them',()=>{
  const store=storage({[keys.card]:model(codex)});
  const write=next=>writeCollabImageRoutes(store,scope.accountId,scope.projectId,next);
  let routes=setCollabImageRoute(read(store),{modelId:model(libtv),slotId:'slot-b'});
  routes=setCollabImageRoute(routes,{modelId:model(libtv),slotId:'slot-c'},'coat');
  write(routes);
  assert.equal(resolve(store,state,'coat').slotId,'slot-c');
  assert.equal(resolve(store,state,'other-variant').slotId,'slot-b');
  assert.equal(resolve(store,state,'scene-1').slotId,'slot-b');
  assert.equal(resolve(store,{...state,activeImageApiId:codex.id}).modelId,model(libtv));
  assert.deepEqual(resolve(store,state,'coat',{...scope,projectId:'second-project'}),{modelId:model(remote),slotId:''});
  write(setCollabImageRoute(read(store),{modelId:model(libtv),slotId:''}));
  assert.deepEqual(resolve(store,state,'coat'),{modelId:model(libtv),slotId:''});
  write(setCollabImageRoute(read(store),{modelId:model(codex),slotId:''},'coat'));
  write(setCollabImageRoute(read(store),{modelId:model(remote),slotId:''}));
  assert.deepEqual(resolve(store,state,'coat'),{modelId:model(remote),slotId:''});
  assert.notEqual(collabImageRouteKey(scope.accountId,scope.projectId),collabImageRouteKey('second-user',scope.projectId));
});

test('records retain an explicit account-scoped model while its LibTV directory is not available',()=>{
  const store=storage();
  const routes=setCollabImageRoute(read(store),{modelId:JSON.stringify([libtv.id,'account-two-model']),slotId:'slot-b'});
  writeCollabImageRoutes(store,scope.accountId,scope.projectId,routes);
  assert.deepEqual(resolve(store),{modelId:JSON.stringify([libtv.id,'account-two-model']),slotId:'slot-b'});
});

test('a retired or unknown legacy toolbar model without a selected slot falls back to the API default',()=>{
  const store=storage({[keys.top]:JSON.stringify([libtv.id,'retired-image-model'])});
  assert.deepEqual(resolve(store),{modelId:model(remote),slotId:''});
  const retired={...libtv,legacyTaskOnly:true};
  writeCollabImageRoutes(store,scope.accountId,scope.projectId,setCollabImageRoute(read(store),{modelId:model(libtv),slotId:'slot-b'}));
  assert.deepEqual(resolve(store,{...state,mediaProfiles:[codex,remote,retired]}),{modelId:model(remote),slotId:''});
});
