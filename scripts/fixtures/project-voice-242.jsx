import React from 'react';
import {createRoot} from 'react-dom/client';
import ProjectVoices from '../../src/v06/ProjectVoices.jsx';
import '../../src/brand-theme.css';
import {projectAudioReferences} from '../../core/generationReferences.js';

const project={id:'e82362eb-a179-46b8-8c3f-52792af2aa94',storageMode:'cloud',episodes:[]};
const makeSample=(id,order=0)=>({id,mediaId:id,kind:'audio',filename:'source.wav',order});
const first=makeSample('d21c09fd-7f9b-4336-8a6a-fed9202f3ce4',1);
const second=makeSample('bc1dff0d-5e56-4ddd-bf2a-51837bd28466',2);
const historical={...makeSample('29078bc9-37d5-4636-a4ee-0a17131bb252'),historical:true};
const legacy={...makeSample('fd2ccdf1-c420-4ac7-b74e-6c54dd62edfd'),historical:true};
const identity=name=>({name,characterName:name,ageStage:'default',sceneIds:[],manual:true});
let slot={key:'manual:actor',identity:identity('甲'),revision:1,adoptedId:first.id,state:'confirmed',candidates:[first,second]};
const prior={key:'manual:previous',identity:identity('乙'),revision:0,adoptedId:historical.id,state:'historical',candidates:[historical]};
let disk={episodes:{}};

const fixture=window.voiceFixture={updates:[],failures:[],paid:0,first,second,project,denied:false};
const listed=()=>({slots:[slot,prior],unclaimed:[legacy],legacyReferences:[]});
const api={
 artReviewLoadLocal:async()=>structuredClone(disk),
 artReviewSaveLocal:async({data})=>{disk=structuredClone(data);},
 collabListVoiceSlots:async()=>{
  if(fixture.denied)throw Error('403 fixture permission revoked');
  return listed();
 },
 collabUpdateVoiceSlot:async request=>{
  fixture.updates.push(request);
  const failure=fixture.failures.shift();
  if(failure)throw Error(failure);
  if(request.key!==slot.key||request.expectedRevision!==slot.revision||request.operation!=='delete')throw Error('409 fixture revision conflict');
  const candidates=slot.candidates.filter(sample=>sample.id!==request.candidateId);
  const adoptedId=slot.adoptedId===request.candidateId?candidates.at(-1)?.id||null:slot.adoptedId;
  slot={...slot,revision:slot.revision+1,adoptedId,state:adoptedId?'confirmed':'empty',candidates};
  return {slot,cleanupWarning:'项目记录已删除，文件清理中'};
 },
 audioResultsList:async()=>[],
 audioGenerate:async()=>{fixture.paid++;throw Error('Unexpected fixture generation call');},
};
const root=createRoot(document.querySelector('#root'));
const assets=[],state={mediaProfiles:[],apiProfiles:[]};
fixture.refresh=()=>root.render(<ProjectVoices project={{...project}} assets={assets} api={api} state={state} accountId="fixture-account" canEdit/>);
fixture.picker=()=>projectAudioReferences([
 {id:'independent-same-name',projectId:project.id,kind:'audio',filename:'甲音色.wav',note:'参考素材 source',url:'https://fixture.invalid/independent.wav'},
 {id:'old-storyboard-copy',projectId:project.id,kind:'audio',filename:'甲音色.wav',note:'分镜音频 [voice:manual:actor:legacy]',url:'https://fixture.invalid/old.wav'},
],[],project.id,[],listed()).map(row=>[row.id,row.mediaId||null,row.adoptedVoice===true]);
fixture.refresh();
