import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Shot} from '../../src/v06/StoryboardWorkbench.jsx';
import {compileEntryBinding,entryBindingSignature} from '../../core/promptArtBinding.js';
import {saveBindingVersion} from '../../core/promptBindingVersions.js';
import {flushDraftCache} from '../../src/editing.js';
import '../../src/styles.css';
import '../../src/collab.css';
import '../../src/generation.css';
import '../../src/brand-theme.css';

const projectId='fixture-236',accountId='fixture-collaborator',scene='1-1';
const sceneIds=[scene];
const image='data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2220%22%20height%3D%2220%22%3E%3Crect%20width%3D%2220%22%20height%3D%2220%22%20fill%3D%22%238070b0%22%2F%3E%3C%2Fsvg%3E';
const characters=['梁素棠','贺松年','梁彩萍','许文斌','梁守义','马凤芝','陶婶'];
const asset=(id,category,name)=>({id,projectId,category,name,sceneIds,adoptedImageId:id+'-image',images:[{id:id+'-image',url:image}]});
const cast=characters.map((name,i)=>asset('actor-'+i,'character',name));
const courtyard=asset('courtyard','scene','【陶家院-内】');
const key=asset('key','prop','钥匙串'),latch=asset('latch','prop','窗扣');
const stool=asset('stool','prop','长凳'),manual=asset('manual','prop','手动图');
const assets=[...cast,courtyard,key,latch,stool,{...manual,sceneIds:[]}];
const slot=asset=>({id:asset.id,assetId:asset.id,assetImageSlot:true,projectId,kind:'image',name:asset.name,category:asset.category});
const voiceCards=['梁素棠','马凤芝','贺松年'].map((name,i)=>({uid:'voice-'+i,name,characterName:name,sceneIds,
 reference:{id:`voice:${name}:sample`,projectId,kind:'audio',name:name+'音色',url:location.origin+`/fixture-voice-${i}.wav`}}));

const fullPrompt=`【基础设定】
人物：梁素棠,站在院中廊下梁守义跟前，面向梁彩萍，双手自然垂在身侧；贺松年,站在院中正屋门外，面向正屋门口，双手自然垂在身侧；梁彩萍,站在朝南正屋窗边，面向梁素棠，右手搭在窗扣上；许文斌,站在正屋门内，面向梁彩萍，双手自然垂在身侧；梁守义,坐在院中廊下，面向两个女儿方向，双手放在膝上，头低着；马凤芝,站在院中廊下梁守义身旁，面向正屋，双手自然垂在身侧；陶婶,站在院门内侧，面向梁守义，右手拿着钥匙串。
场景：日，内，荷湾镇河埠巷陶家院，院门、朝南正屋及其窗扣、东厢、廊下。
道具：钥匙串一串，起始由陶婶右手拿着；窗扣一副，关闭。
音色：梁素棠，语气客气、收尾干脆；马凤芝，语气急、带质问；贺松年，语气平静、不接茬。
限制：禁止字幕、水印、Logo和无意义UI；无需背景音乐。`;
const manualShot={id:'manual-shot',label:'1-1-1',content:fullPrompt,generationConfig:{references:[slot(manual),slot(cast[2])]}};
const absent=assets.filter(row=>row!==latch);
const entry={id:'source',label:'1-1-1',sceneId:scene,sceneReady:true,prompt:fullPrompt};

function binding(inventory){
 const cards=inventory.map(a=>({...a,uid:a.id,assetId:a.id,publishedSceneIds:sceneIds}));
 const snapshot={projectId,entries:[entry],cards,voiceCards,issues:[]};
 const needs=[...cast.map(a=>[a,a.name+',']),[courtyard,'荷湾镇河埠巷陶家院'],[key,'钥匙串一串'],[latch,'窗扣一副']].map(([asset,word])=>{
  const text=word.replace(/,$/,''),start=entry.prompt.indexOf(word),card=cards.find(row=>row.uid===asset.id);
  return {id:asset.id,start,end:start+text.length,text,visibility:'visible',category:asset.category,reason:'正文点名',cardUid:card?.uid||null,imageId:card?.adoptedImageId||null};
 });
 const decision={signature:entryBindingSignature(snapshot,entry),confirmed:inventory.includes(latch),origin:'ai',needs,speakers:[]};
 const decisions={[entry.id]:decision};
 return {snapshot,currentSnapshot:snapshot,decisions,saved:saveBindingVersion({},snapshot,decisions)};
}
const fullBinding=binding(assets),partialBinding=binding(absent);
const partialShot={id:entry.id,label:entry.label,content:fullPrompt,generationConfig:{references:[]}};
const compiled=compileEntryBinding(fullBinding.snapshot,entry,fullBinding.decisions[entry.id],{storyboardSlots:true});
const publishedShot={...partialShot,id:'published-shot',sourcePromptId:entry.id,sourceContent:entry.prompt,storyboardPublicationId:'publication',content:compiled.prompt,generationConfig:{
 referenceBindingMode:'storyboard',bindingSourcePrompt:entry.prompt,bindingCompiledPrompt:compiled.prompt,bindingExpectedReferences:compiled.references.map(ref=>ref.id),references:compiled.references,
}};
const manualBinding={snapshot:{entries:[{...entry,id:'another-shot'}],cards:[],voiceCards}};
const model={id:'fixture-video',kind:'video',name:'隔离视频',ratios:['16:9'],durations:[5],resolutions:['720p'],maxImages:16,maxAudios:4,maxVideos:1,schema:{properties:{}}};
const state={activeVideoApiId:'fixture-video',mediaProfiles:[{id:'fixture-video',provider:'libtv',name:'隔离 LibTV',kind:'video',endpoint:'https://www.liblib.tv',model:model.id,modelCatalog:[model],libtvOwnerKey:'fixture-owner'}]};
const counters=window.referenceFixture={writes:[],generations:0,flush:flushDraftCache,fullPrompt,compiledPrompt:compiled.prompt};
function Fixture(){
 const [view,setView]=useState('manual'),[revision,setRevision]=useState(0),[saved,setSaved]=useState({manual:manualShot,partial:partialShot,published:publishedShot}),[canEdit,setCanEdit]=useState(true);
 const shot=saved[view],episode={id:'episode-fixture',storyboardPrompts:[shot]};
 const project={id:projectId,storageMode:'local',storyboardVersionId:'current',episodes:[episode]};
 const api={
  async libtvModelSchema(){return model;},
  async libtvProjects(){return {projects:[]};},
  async collabPatchStoryboard(payload){
   counters.writes.push(payload);
   const next={...shot,...payload.updates};
   setSaved(old=>({...old,[view]:next}));
   return {storyboardReceipt:{shot:next}};
  },
  async generationSubmit(){counters.generations++;throw Error('隔离验收不得提交生成');},
 };
 counters.open=(name,editable=true)=>{setView(name);setCanEdit(editable);setRevision(i=>i+1);};
 const inventory=view==='partial'?absent:assets;
 const promptBinding=view==='partial'?partialBinding:view==='published'?fullBinding:manualBinding;
 // Constrain the stage as in the desktop app, with the scene navigation rail.
 return <main className="collab-stage collab-stage--storyboard" style={{marginLeft:210}}><section className="collab-storyboard">
  <aside className="collab-sb-left" aria-hidden="true" style={{flexShrink:0}}/>
  <div className="collab-sb-prompt-stack" style={{flex:1,minWidth:0}}><Shot key={revision}
   shot={shot} project={project} episode={episode} scene={scene} epNumber={1}
   canEdit={canEdit} accountId={accountId} media={[]} assets={inventory} state={state} api={api}
   promptBinding={promptBinding} loadMedia={async()=>[]} onProjectChange={()=>{}}/>
  </div>
 </section></main>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
