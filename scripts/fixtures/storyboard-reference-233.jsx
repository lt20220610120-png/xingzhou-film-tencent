import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Shot} from '../../src/v06/StoryboardWorkbench.jsx';
import {storyboardDraftKey} from '../../core/storyboardDefaults.js';
import {compileEntryBinding,entryBindingSignature} from '../../core/promptArtBinding.js';
import {flushDraftCache} from '../../src/editing.js';
import '../../src/styles.css';
import '../../src/collab.css';
import '../../src/generation.css';
import '../../src/brand-theme.css';

const projectId='reference-fixture',accountId='fixture-collaborator';
const image='data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E';
const [actor,prop]=['梁彩萍','红盖头'].map((name,i)=>({id:'image-'+i,projectId,name,kind:'image',url:image+'#'+i}));
const otherImages=Array.from({length:5},(_,i)=>({...prop,id:'other-'+i,name:'参考图'+i,url:image+'#other'+i}));
const courtyard={...prop,id:'courtyard',name:'石仙村贺家院门口',category:'scene',url:image+'#courtyard'};
const adoptedId='voice:韩小芹:current';
const audioUrl=i=>location.origin+'/fixture-audio.wav?i='+i;
const [shared,legacy,ordinary]=['cloud-current','cloud-copy','ordinary'].map((id,i)=>({id,projectId,kind:'audio',url:audioUrl(i),filename:i<2?'韩小芹音色.wav':'环境风声.wav',note:i<2?'分镜音频 ['+adoptedId+']':'参考素材 1-2-4'}));
legacy.filename='48952129-1855-4e9c-8c38-abac96848cc8_试音03.wav';
const adopted={id:adoptedId,projectId,kind:'audio',name:'韩小芹音色',mediaId:shared.id};
const media=[shared,legacy,ordinary];
const promptBinding={snapshot:{voiceCards:[{reference:adopted}],entries:[]}};
const content='【基础设定】\n人物：梁彩萍（参考@image1），手搭在桌沿上。（参考@image1）；\n场景：白日（参考@image8），外，石仙村贺家院门口，木门半开。\n道具：红盖头一方，绣并蒂莲。（参考@image2）\n音色：韩小芹，语气平静（参考@audio1 @audio2）；另有风声（参考@audio3）。';
const primary={id:'shot-main',label:'1-2-4',content,generationConfig:{
 referenceBindingMode:'storyboard',bindingCompiledPrompt:content,
 references:[actor,prop,...otherImages,courtyard,legacy,adopted,ordinary],
}};
const archived={...primary,id:'shot-old-version',content:content.replace('绣并蒂莲','绣旧花纹')};
function freshSceneShot(){
 const description='拂晓，室外，白日镇，湿石板反光。';
 const prompt='【基础设定】\n场景：'+description;
 const entry={id:'shot-fresh',label:'1-2-5',sceneId:'1-2',sceneReady:true,prompt};
 const card={uid:'town',assetId:'town',category:'scene',name:'白日镇',sceneIds:['1-2'],publishedSceneIds:['1-2'],images:[{id:'town-image',url:image}]};
 const snapshot={projectId,entries:[entry],cards:[card],voiceCards:[],issues:[]};
 const decision={signature:entryBindingSignature(snapshot,entry),confirmed:true,needs:[{
  category:'scene',text:description,start:prompt.indexOf(description),end:prompt.length,visibility:'visible',cardUid:card.uid,imageId:'town-image',
 }],speakers:[]};
 const compiled=compileEntryBinding(snapshot,entry,decision,{voiceEnabled:false,storyboardSlots:true});
 return {id:entry.id,label:entry.label,content:compiled.prompt,generationConfig:{references:compiled.references,referenceBindingMode:'storyboard'}};
}
const fresh=freshSceneShot();
const legacyDraft={base:{content,generationConfig:primary.generationConfig},dirty:true,value:{
 ...primary.generationConfig,prompt:'【基础设定】\n场景：白日（参考@image7），外，石仙村贺家院门口，手改木门。\n道具：红盖头一方（参考@image1），手改花纹。（参考@image1）\n音色：韩小芹，语气平静（参考@audio1 @audio2）；另有风声（参考@audio3）。',
 references:[prop,...otherImages,courtyard,legacy,adopted,ordinary],autoReferenceExclusions:['image:'+actor.id],
 storyboardRemovedReferences:[actor],storyboardReferenceBaseline:{prompt:content,references:primary.generationConfig.references},
}};
const draftKey=storyboardDraftKey(projectId,primary,accountId);
const counters=window.referenceFixture={writes:[],generations:0,flush:flushDraftCache,draftKey,seed:()=>localStorage.setItem(draftKey,JSON.stringify(legacyDraft))};
const model={id:'fixture-video',kind:'video',name:'隔离视频',ratios:['16:9'],durations:[5],resolutions:['720p'],maxImages:8,maxAudios:4,maxVideos:1,schema:{properties:{}}};
const state={activeVideoApiId:'fixture-video',mediaProfiles:[{id:'fixture-video',provider:'libtv',name:'隔离 LibTV',kind:'video',endpoint:'https://www.liblib.tv',model:model.id,modelCatalog:[model],libtvOwnerKey:'fixture-owner'}]};
const assets=[{id:'town',projectId,name:'白日镇',category:'scene',sceneIds:['1-2'],adoptedImageId:'town-image',images:[{id:'town-image',url:image}]}];
function Fixture(){
 const [mode,setMode]=useState('main'),[revision,setRevision]=useState(0),[saved,setSaved]=useState(primary),[canEdit,setCanEdit]=useState(true);
 const shot=mode==='archive'?archived:mode==='fresh'?fresh:saved;
 const episode={id:'episode-fixture',storyboardPrompts:[shot]};
 const project={id:projectId,storyboardVersionId:mode==='archive'?'old':'current',episodes:[episode]};
 if(!counters.open)counters.seed();
 counters.open=(view,editable=true)=>{setMode(view);setCanEdit(editable);setRevision(i=>i+1);};
 counters.clear=()=>localStorage.removeItem(draftKey);
 const api={
  async libtvModelSchema(){return model;},
  async libtvProjects(){return {projects:[]};},
  async collabPatchStoryboard(payload){
   counters.writes.push(payload);
   const next={...shot,...payload.updates};
   setSaved(next);
   return {storyboardReceipt:{shot:next}};
  },
  async generationSubmit(){counters.generations++;throw Error('此验收不提交生成');},
 };
 return <main className="collab-stage collab-stage--storyboard"><Shot key={revision}
 shot={shot} project={project} episode={episode} scene="1-2" epNumber={1}
 canEdit={canEdit} accountId={accountId} media={media} assets={assets} state={state} api={api}
 promptBinding={promptBinding} loadMedia={async()=>media} onProjectChange={()=>{}}/></main>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
