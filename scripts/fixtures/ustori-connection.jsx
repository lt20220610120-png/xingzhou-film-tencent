import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {LikeConnection} from '../../src/v06/LikeConnection.jsx';
import {Dialog} from '../../src/v06/GlobalTools.jsx';
import {GenerationComposer} from '../../src/v06/GenerationComposer.jsx';
import '../../src/styles.css';
import '../../src/canvas.css';
import '../../src/brand-theme.css';
import '../../canvas-app/workspace-controls.css';

const project='https://www.ustori.com/projects/'+'a'.repeat(24);
const original='https://likeai.pro/projects/'+'b'.repeat(24);
const durations=Array.from({length:27},(_,i)=>4+i);
const specs={kind:'video',ratios:['16:9','9:16'],resolutions:['720p'],durations,durationByResolution:{'720p':durations},maxImages:4,maxAudios:1,maxVideos:1};
const models=[{id:'std',name:'Seedance 2.5',...specs},{id:'flash',name:'Seedance 2.5 flash',...specs}];
const page={id:'7:first-document',url:project,canvasId:'test-canvas',canvasName:'隔离画布',ready:true,canWrite:true,models};
const binding={id:'bound',ownerKey:'fixture',name:'UStori · 隔离画布',projectUrl:project,canvasId:page.canvasId,models,connected:true};
const qa=window.ustoriFixture={project,original,opened:[],binds:[],paidCalls:0,bound:false};
const api=window.xingzhou={
 async likeStatus(){return {paired:true,extensionConnected:true,extensionNeedsReload:true,pages:[page],
   bindings:[{id:'legacy',name:'旧绑定',projectUrl:original,legacy:true},...(qa.bound?[binding]:[])]};},
 async likeOpenProject({url}){qa.opened.push(url);},
 async likeBind(payload){qa.binds.push(payload);qa.bound=true;return binding;},
 async generationSubmit(){qa.paidCalls++;throw Error('fixture never generates');}
};
function Fixture(){
 const [show,setShow]=useState(true),[state,setState]=useState({mediaProfiles:[]});
 const [value,onChange]=useState({prompt:'隔离测试分镜',duration:13});
 return <><Dialog title="连接 UStori画布" open={show} onClose={()=>setShow(false)}>
  {show&&<LikeConnection setState={setState} onClose={()=>setShow(false)} api={api}/>}
 </Dialog>
 {!show&&<GenerationComposer state={state} value={value} onChange={onChange} kind="video" settingsOnly api={api}/>}</>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
