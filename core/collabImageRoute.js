import {activeMediaProfile} from './canvasStore.js';
import {mediaModelChoices} from './modelChoices.js';

export const collabImageRouteKey=(accountId,projectId)=>'xz-collab-image-route:'+JSON.stringify([accountId,projectId]);
const empty=()=>({version:1,cards:{}});
const read=(storage,key)=>{try{return storage.getItem(key);}catch{return null;}};
const modelKey=(profileId,model)=>JSON.stringify([profileId,model]);
const route=value=>collabImageModelId(value?.modelId).model?
  {modelId:value.modelId,slotId:typeof value.slotId==='string'?value.slotId:''}:null;
export function collabImageModelId(value){
  try {
    const pair=JSON.parse(value);
    if(Array.isArray(pair)&&pair.length===2&&pair.every(part=>typeof part==='string'&&part)){
      const [profileId,model]=pair;
      return {profileId,model};
    }
  } catch { return {}; }
  return {};
}

export function readCollabImageRoutes(storage,accountId,projectId){
  if(!accountId||!projectId)return empty();
  try {
    const saved=JSON.parse(read(storage,collabImageRouteKey(accountId,projectId)));
    return saved?.version===1?{version:1,top:route(saved.top),cards:saved.cards&&typeof saved.cards==='object'?saved.cards:{}}:empty();
  } catch { return empty(); }
}

export function writeCollabImageRoutes(storage,accountId,projectId,routes){
  if(!accountId||!projectId)return;
  try {storage.setItem(collabImageRouteKey(accountId,projectId),JSON.stringify(routes));} catch {}
}

function allowedRoute(state,choices,value){
  const selected=route(value);
  if(!selected)return null;
  const {profileId,model}=collabImageModelId(selected.modelId);
  const profile=(state.mediaProfiles||[]).find(row=>row.id===profileId&&row.kind==='image'&&!row.legacyTaskOnly);
  if(profile?.provider==='libtv'&&typeof model==='string'&&model)return selected;
  return choices.some(item=>item.id===selected.modelId)?{...selected,slotId:''}:null;
}

export function resolveCollabImageRoute(state,routes,{storage,accountId,projectId,assetId,choices=mediaModelChoices(state,'image')}={}){
  const card=assetId&&Object.hasOwn(routes.cards,assetId)?allowedRoute(state,choices,routes.cards[assetId]):null;
  if(card)return card;
  const explicit=allowedRoute(state,choices,routes.top);
  if(explicit)return explicit;
  if(!routes.top&&accountId&&projectId){
    // Earlier toolbars persisted the first choice just by being rendered.
    const key=JSON.stringify([accountId,'batch-image:'+projectId]);
    const modelId=read(storage,'xz-model:'+key);
    const {profileId}=collabImageModelId(modelId);
    const owner=(state.mediaProfiles||[]).find(profile=>profile.id===profileId&&profile.provider==='libtv')?.libtvOwnerKey;
    const selected=owner?read(storage,'xz-libtv-slot:'+JSON.stringify([owner,key])):null;
    const legacy=allowedRoute(state,choices,{modelId,slotId:selected});
    const recognizedNonFirstChoice=modelId!==choices[0]?.id&&choices.some(choice=>choice.id===modelId);
    if(legacy&&(selected!==null||recognizedNonFirstChoice))return legacy;
  }
  const active=activeMediaProfile(state,'image');
  const selected=choices.find(row=>row.profileId===active?.id&&row.model===active?.model)||
    choices.find(row=>row.profileId===active?.id);
  return {modelId:selected?.id||(active?.provider==='libtv'&&active.model?modelKey(active.id,active.model):''),slotId:''};
}

export function setCollabImageRoute(routes,value,assetId){
  const next=route(value);
  if(!next)return routes;
  if(!assetId)return {version:1,top:next,cards:{}};
  return {...routes,cards:{...routes.cards,[assetId]:next}};
}
