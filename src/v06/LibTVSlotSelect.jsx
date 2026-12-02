import React, {useState} from 'react';
import {mediaModelChoices} from '../../core/modelChoices.js';
import {activeMediaProfile} from '../../core/canvasStore.js';
import {libtvSlotLabel, scopedLibTVState} from '../../core/libtvSlotSelection.js';
import {useLibTVRead} from './libtvReads.js';
import {useWindowModel} from './ModelSelect.jsx';
import {libTVError} from './libtvError.js';

export function useLibTVSelection(api,state,profile,context='') {
 const ownerKey=profile?.libtvOwnerKey, enabled=profile?.provider==='libtv' && !!api?.libtvPin;
 const {value:status,error:statusError,refresh:refreshStatus}=useLibTVRead(api,'slots',[ownerKey],()=>api.libtvStatus(),enabled);
 const [choice,setChoice]=useState(null);
 const key=JSON.stringify([ownerKey,context]), selected=choice?.key===key?choice.id:'';
 const slots=status?.ownerKey===ownerKey?status?.slots||[]:[];
 const slot=slots.find(s=>s.libtvSlotId===(selected||status?.defaultSlotId));
 const directory=useLibTVRead(api,'directory',[ownerKey,slot?.libtvSlotId,slot?.libtvIdentity],
  ()=>api.libtvModels({libtvSlotId:slot.libtvSlotId,libtvIdentity:slot.libtvIdentity}),enabled&&!!slot?.libtvIdentity);
 const error=enabled&&(statusError||directory.error?libTVError(statusError||directory.error):
  status&&!slot?'请在连接设置核对 LibTV 账号与空间。':'');
 return {state:enabled?scopedLibTVState(state,profile,slot,directory.value):state,enabled,slot,slots,defaultSlotId:status?.defaultSlotId,selected,error,
  loading:enabled&&(!slot||!directory.value),choose:id=>setChoice({key,id}),refresh:()=>slot?directory.refresh():refreshStatus()};
}

export function useScopedLibTVModel(api,kind,selection,descriptor) {
 const slot=selection.slot;
 const read=useLibTVRead(api,'schema',[slot?.libtvOwnerKey,slot?.libtvSlotId,slot?.libtvIdentity,kind,descriptor?.id],
  force=>api.libtvModelSchema({libtvSlotId:slot.libtvSlotId,libtvIdentity:slot.libtvIdentity,kind,model:descriptor.id,...(force?{refresh:true}:{})}),
  Boolean(selection.enabled&&slot&&descriptor?.id&&api.libtvModelSchema));
 return {model:read.value||(!selection.enabled||descriptor?.schema?descriptor:null),
  selection:read.error?{...selection,error:libTVError(read.error),refresh:read.refresh}:selection};
}

export function useAssetImageModel(api,state,key,accountId,preferActive=false) {
 const choices=mediaModelChoices(state,'image'),active=preferActive&&activeMediaProfile(state,'image');
 const [id,choose]=useWindowModel(key,choices,choices.find(p=>p.profileId===active?.id&&p.model===active?.model)?.id);
 let profileId;
 try{[profileId]=JSON.parse(id);}catch{}
 const profile=(state.mediaProfiles||[]).find(p=>p.id===profileId);
 const selection=useLibTVSelection(api,state,profile,JSON.stringify([accountId,key]));
 const profiles=selection.enabled?mediaModelChoices(selection.state,'image'):choices;
 const chosen=profiles.find(p=>p.id===id);
 const {model,selection:resolved}=useScopedLibTVModel(api,'image',selection,chosen&&{...chosen.capabilities,id:chosen.model});
 return {profiles,id,choose,profile:chosen&&(!selection.enabled?chosen:model?{...chosen,capabilities:model,schema:model.schema}:null),selection:{...resolved,loading:resolved.loading||(selection.enabled&&!!chosen&&!model)}};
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
