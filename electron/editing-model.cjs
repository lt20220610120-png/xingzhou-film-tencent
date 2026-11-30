const {resolveProtocol}=require('./ai-service.cjs');

function editingModelRequest(profile,{text,images,signal}){
 const usable=(Array.isArray(images)?images:[]).filter(row=>/^image\/(?:png|jpeg|webp)$/.test(row?.mimeType)&&
   typeof row.data==='string'&&row.data.length<3000000&&/^[A-Za-z0-9+/]+=*$/.test(row.data)).slice(0,6);
 let content=text,codexImages;
 if(usable.length){
  if(profile.provider==='codexLocal')codexImages=usable;
  else if(!['geminiWeb','chatgptWeb'].includes(profile.provider)){
   const protocol=resolveProtocol(profile);
   if(protocol==='responses')content=[{type:'input_text',text},...usable.map(row=>({type:'input_image',image_url:'data:'+row.mimeType+';base64,'+row.data}))];
   else if(protocol==='anthropic')content=[{type:'text',text},...usable.map(row=>({type:'image',source:{type:'base64',media_type:row.mimeType,data:row.data}}))];
   else content=[{type:'text',text},...usable.map(row=>({type:'image_url',image_url:{url:'data:'+row.mimeType+';base64,'+row.data}}))];
  }else content=text+'\n当前网页通道仅提供文本上下文，未附带素材画面。';
 }
 return {...profile,profileId:profile.id,messages:[{role:'user',content}],signal,codexImages};
}
module.exports={editingModelRequest};
