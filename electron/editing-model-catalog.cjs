const {createHash}=require('node:crypto');
const idOf=profile=>'xz-'+createHash('sha256').update(String(profile.id)).digest('hex').slice(0,32);
function editingProfiles(state){
 return (Array.isArray(state?.apiProfiles)?state.apiProfiles:[]).filter(row=>row&&row.id&&row.model&&
  (['codexLocal','geminiWeb','chatgptWeb'].includes(row.provider)||(/^https?:\/\//i.test(row.endpoint||'')&&
  (row.apiKey||row.requiresApiKey===false))));
}
function editingCatalog(state){
 return editingProfiles(state).map(profile=>({id:idOf(profile),label:String(profile.name||profile.model).slice(0,100),active:profile.id===state.activeApiId}));
}
function editingProfile(state,model){
 const profiles=editingProfiles(state);
 if(model?.agent==='xingzhou'&&typeof model.options?.profileId==='string'){
  const profile=profiles.find(row=>idOf(row)===model.options.profileId);
  if(!profile)throw Error('所选模型已从行舟 API 接口移除，请重新选择');
  return profile;
 }
 if(model!==undefined&&model!==null)throw Error('OpenFilm 请求了无法识别的宿主模型');
 const profile=profiles.find(row=>row.id===state?.activeApiId);
 if(!profile)throw Error('请在行舟 API 接口中选择可用的全局文本模型');
 return profile;
}
module.exports={editingCatalog,editingProfile};
