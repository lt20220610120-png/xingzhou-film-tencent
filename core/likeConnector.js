export const USTORI_ORIGIN='https://www.ustori.com';
const OLD_ORIGIN='https://likeai.pro';
const projectPath=/^\/projects\/[a-f0-9]{24}\/?$/;
export const LEGACY_USTORI_MESSAGE='原 Like 域名已停用，需迁移至 UStori';

export function likeProjectUrl(value){
 let url;
 try{url=new URL(String(value).trim());}catch{throw Error('请填写完整的 UStori 项目网址');}
 if(url.origin===OLD_ORIGIN)throw Error(LEGACY_USTORI_MESSAGE);
 if(url.origin===USTORI_ORIGIN&&url.pathname.replace(/\/$/,'')==='/all-projects')throw Error('当前在 UStori 项目列表页，请先进入具体项目并打开目标画布。');
 if(url.origin!==USTORI_ORIGIN||url.username||url.password||!projectPath.test(url.pathname))throw Error('请填写 UStori 的具体项目画布网址');
 return USTORI_ORIGIN+url.pathname.replace(/\/$/,'');
}
export function ustoriMigrationUrl(value){
 try{
  const url=new URL(value);
  return url.origin===OLD_ORIGIN&&!url.username&&!url.password&&projectPath.test(url.pathname)?USTORI_ORIGIN+url.pathname.replace(/\/$/,''):'';
 }catch{return '';}
}
export const isRetiredLikeProfile=profile=>profile?.provider==='likeai'&&profile.endpoint!==USTORI_ORIGIN;
export function saveLikeProfile(state,binding){
 if(!binding?.id||!binding.ownerKey||!Array.isArray(binding.models)||!binding.models.length)throw Error('UStori 画布绑定未完成');
 likeProjectUrl(binding.projectUrl);
 const id='likeai:'+binding.id,old=state.mediaProfiles||[],previous=old.find(p=>p.id===id);
 const model=binding.models.find(m=>m.id===previous?.model)||binding.models.find(m=>m.name==='Seedance 2.5 flash')||binding.models[0];
 const profile={...previous,id,name:binding.name||'UStori · '+(binding.canvasName||'画布'),kind:'video',provider:'likeai',
  endpoint:USTORI_ORIGIN,apiKey:'',requiresApiKey:false,model:model.id,likeBindingId:binding.id,likeOwnerKey:binding.ownerKey,
  capabilities:model,modelCatalog:binding.models};
 return {...state,mediaProfiles:previous?old.map(p=>p.id===id?profile:p):[...old,profile],activeVideoApiId:id};
}
