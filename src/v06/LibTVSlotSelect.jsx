import React, {useRef,useState} from 'react';
import {mediaModelChoices} from '../../core/modelChoices.js';
import {libtvSlotLabel, scopedLibTVState} from '../../core/libtvSlotSelection.js';
import {useLibTVRead} from './libtvReads.js';
import {libTVError} from './libtvError.js';
import {collabImageModelId,collabImageRouteKey,readCollabImageRoutes,resolveCollabImageRoute,setCollabImageRoute,writeCollabImageRoutes} from '../../core/collabImageRoute.js';

export function useLibTVSelection(api,state,profile,context='',rememberSlot=false,controlled) {
 const ownerKey=profile?.libtvOwnerKey, enabled=profile?.provider==='libtv' && !!api?.libtvPin;
 const {value:status,error:statusError,refresh:refreshStatus}=useLibTVRead(api,'slots',[ownerKey],()=>api.libtvStatus(),enabled);
 const [choice,setChoice]=useState(null);
 const key=JSON.stringify([ownerKey,context]);
 const stored=()=>{try{return localStorage.getItem('xz-libtv-slot:'+key)||'';}catch{return '';}};
 const selected=controlled?controlled.selected||'':choice?.key===key?choice.id:rememberSlot?stored():'';
 const choose=id=>{
  if(controlled)return controlled.choose(id);
  if(rememberSlot)try{localStorage.setItem('xz-libtv-slot:'+key,id);}catch{}
  setChoice({key,id});
 };
 const slots=status?.ownerKey===ownerKey?status?.slots||[]:[];
 const slot=slots.find(s=>s.libtvSlotId===(selected||status?.defaultSlotId));
 const disconnected=controlled&&slot?.quota?.state==='disconnected';
 const directory=useLibTVRead(api,'directory',[ownerKey,slot?.libtvSlotId,slot?.libtvIdentity],
  ()=>api.libtvModels({libtvSlotId:slot.libtvSlotId,libtvIdentity:slot.libtvIdentity}),enabled&&!!slot?.libtvIdentity&&!disconnected);
 const error=enabled&&(disconnected?'请在连接设置核对 LibTV 账号与空间。':statusError||directory.error?libTVError(statusError||directory.error):
  status&&!slot?'请在连接设置核对 LibTV 账号与空间。':'');
 return {state:enabled?scopedLibTVState(state,profile,slot,directory.value):state,enabled,slot,slots,defaultSlotId:status?.defaultSlotId,selected,error,
  loading:enabled&&(!slot||!directory.value),choose,refresh:()=>slot&&!disconnected&&!statusError?directory.refresh():refreshStatus()};
}

export function useScopedLibTVModel(api,kind,selection,descriptor) {
 const slot=selection.slot;
 const read=useLibTVRead(api,'schema',[slot?.libtvOwnerKey,slot?.libtvSlotId,slot?.libtvIdentity,kind,descriptor?.id],
  force=>api.libtvModelSchema({libtvSlotId:slot.libtvSlotId,libtvIdentity:slot.libtvIdentity,kind,model:descriptor.id,...(force?{refresh:true}:{})}),
  Boolean(selection.enabled&&slot&&descriptor?.id&&api.libtvModelSchema));
 return {model:read.value||(!selection.enabled||descriptor?.schema?descriptor:null),
  selection:read.error?{...selection,error:libTVError(read.error),refresh:read.refresh}:selection};
}

export function useProjectAssetImageRoutes(state,accountId,projectId) {
 const key=collabImageRouteKey(accountId,projectId);
 const [stored,setStored]=useState(()=>({key,routes:readCollabImageRoutes(localStorage,accountId,projectId)}));
 const current=stored.key===key?stored:{key,routes:readCollabImageRoutes(localStorage,accountId,projectId)};
 const latest=useRef(current);
 latest.current=current;
 const choices=mediaModelChoices(state,'image');
 const scope={storage:localStorage,accountId,projectId,choices};
 const top=resolveCollabImageRoute(state,current.routes,scope);
 return {
  get:assetId=>assetId?resolveCollabImageRoute(state,{...current.routes,top},{...scope,assetId}):top,
  change:(route,assetId)=>{
   const next={key,routes:setCollabImageRoute(latest.current.routes,route,assetId)};
   latest.current=next;
   writeCollabImageRoutes(localStorage,accountId,projectId,next.routes);
   setStored(next);
  },
 };
}

export function useProjectAssetImageModel(api,state,routes,assetId) {
 const route=routes.get(assetId);
 const id=route.modelId;
 const {profileId,model:modelId}=collabImageModelId(id);
 const choose=modelId=>{
  if(modelId===id)return;
  const next=collabImageModelId(modelId).profileId;
  routes.change({modelId,slotId:profileId===next?route.slotId:''},assetId);
 };
 const profile=(state.mediaProfiles||[]).find(p=>p.id===profileId);
 const selection=useLibTVSelection(api,state,profile,'',false,{
  selected:route.slotId,choose:slotId=>{if(slotId!==route.slotId)routes.change({...route,slotId},assetId);},
 });
 const choices=mediaModelChoices(state,'image');
 const profiles=selection.enabled?mediaModelChoices(selection.state,'image'):choices;
 const chosen=profiles.find(p=>p.id===id);
 const {model,selection:resolved}=useScopedLibTVModel(api,'image',selection,chosen&&!selection.error&&{...chosen.capabilities,id:chosen.model});
 // Keep the explicit model visible while its account directory is unavailable.
 const retained=selection.enabled&&!chosen&&profile&&modelId&&(choices.find(choice=>choice.id===id)||{id,profileId,name:profile.name,model:modelId});
 const libtv=profile?.provider==='libtv';
 const libtvReady=selection.slot?.libtvIdentity&&model&&!resolved.error&&!resolved.loading;
 const generationProfile=chosen&&(!libtv?chosen:libtvReady?{...chosen,capabilities:model,schema:model.schema}:null);
 const recoveryProfile=libtv?{provider:'libtv',profileId,libtvSlotId:selection.slot?.libtvSlotId||selection.selected,libtvIdentity:selection.slot?.libtvIdentity}:chosen;
 return {profiles:retained?[...profiles,{...retained,unavailable:true}]:profiles,id,choose,profile:generationProfile,
  recoveryProfile,selection:{...resolved,loading:resolved.loading||(selection.enabled&&!!chosen&&!model)}};
}

export function LibTVSlotSelect({selection,disabled=false,missingModel=false}) {
 if (!selection.enabled) return null;
 const {slots,selected,slot}=selection, show=slots.length>1||Boolean(selected&&!slot);
 const error=selection.error||(!selection.loading&&missingModel?'此账号无当前型号，请重新选择模型。':'');
 if(!show&&!error&&slot?.quota?.state!=='insufficient')return null;
 return <div className="libtv-slot-select">
  {show&&<select aria-label="LibTV 扣费账号" title="本次使用的 LibTV 账号与空间" disabled={disabled} value={selected}
   onChange={e=>selection.choose(e.target.value)}>
   <option value="">默认 · {libtvSlotLabel(slots.find(s=>s.libtvSlotId===selection.defaultSlotId)||(!selected&&slot)||slots[0]||{})}</option>
   {selected&&!slot&&<option value={selected}>原账号已断开</option>}
   {slots.map(s=><option key={s.libtvSlotId} value={s.libtvSlotId}>{libtvSlotLabel(s)}</option>)}
  </select>}
  {slot?.quota?.state==='insufficient'&&<small>{libtvSlotLabel(slot)} · 上次生成额度不足</small>}
  {error&&<small role="alert">{error}{selection.error&&<button type="button" onClick={()=>void selection.refresh().catch(()=>{})}>重试</button>}</small>}
 </div>;
}
