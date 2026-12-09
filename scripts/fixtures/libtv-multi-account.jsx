import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {LibTVConnection} from '../../src/v06/LibTVConnection.jsx';
import {GenerationResults} from '../../src/v06/GenerationResults.jsx';
import {GenerationComposer} from '../../src/v06/GenerationComposer.jsx';
import {saveLibTVProfiles} from '../../core/libtv.js';
import {LibTVSlotSelect,useProjectAssetImageModel,useProjectAssetImageRoutes} from '../../src/v06/LibTVSlotSelect.jsx';
import {invalidateLibTVReads} from '../../src/v06/libtvReads.js';
import '../../src/styles.css';
import '../../src/canvas.css';
import '../../src/generation.css';
import '../../src/brand-theme.css';

const owner='isolated',slot=i=>({libtvOwnerKey:owner,libtvSlotId:'slot-'+i,libtvIdentity:'identity-'+i,libtvSpaceName:'空间'+i,userName:'用户'+i,quota:{state:'unknown'}});
const makeModel=(id,kind)=>({id,name:id,kind,ratios:['16:9'],durations:[5],resolutions:['720p'],schema:{properties:{modeType:{items:{[kind==='video'?'text2video':'text2image']:[0,0]}}}}});
const directory=id=>({ownerKey:owner,...Object.fromEntries(['image','video'].map(kind=>[kind+'Models',[kind+'-'+id,kind+'-both'].map(key=>makeModel(key,kind))]))});
const qa=window.libtvQA={slots:[slot(1)],defaultSlotId:'slot-1',copied:'',opened:0,batch:0,submitted:[],schema:[]};
const api={
 mediaExportFile:async p=>{qa.exported=p;return {filePath:'mock.mp4',watermarkNotice:'当前账号为非会员，已按 LibTV 规则下载带水印结果'};},
 libtvPin:async req=>qa.slots.find(s=>s.libtvSlotId===(req.libtvSlotId||qa.defaultSlotId)),
 libtvStatus:async (p={})=>{const s=await api.libtvPin(p);return {...s,ownerKey:owner,loggedIn:true,slots:qa.slots,defaultSlotId:qa.defaultSlotId,accountId:'fixture',accountName:s.libtvSpaceName,...qa.auth};},
 libtvAccounts:async()=>[{accountId:'fixture',accountName:'个人空间'}],libtvProjects:async()=>({projects:[]}),
 libtvModels:async p=>directory((await api.libtvPin(p)).libtvSlotId),
 libtvModelSchema:async p=>{qa.schema.push(p);const model=directory((await api.libtvPin(p)).libtvSlotId)[p.kind+'Models'].find(m=>m.id===p.model);if(!model)throw Error('此账号无该模型权限');return model;},
 libtvLogin:async()=>{qa.auth={pendingLogin:true,loginBatchId:'batch-'+ ++qa.batch,loginUrl:'https://www.liblib.tv/fixture?batch='+qa.batch};return api.libtvStatus();},
 libtvSlotAction:async p=>{if(p.action==='openLogin')qa.opened++;if(p.action==='default')qa.defaultSlotId=p.libtvSlotId;},
 libtvCancelLogin:async()=>{qa.auth=null;return api.libtvStatus();},
};
Object.defineProperty(navigator,'clipboard',{value:{writeText:async str=>{qa.copied=str;}}});
function Fixture(){
 const [state,setState]=useState(()=>saveLibTVProfiles({},directory('slot-1')));
 const [value,setValue]=useState({prompt:'合成镜头',references:[],model:'video-slot-1'});
 const [management,show]=useState(false);
 const imageRoutes=useProjectAssetImageRoutes(state,'user','fixture');
 const image=useProjectAssetImageModel(api,state,imageRoutes,'asset');
 qa.resize=count=>{qa.slots=Array.from({length:count},(_,i)=>slot(i+1));invalidateLibTVReads(api);};
 qa.disconnect=id=>{
  qa.slots=qa.slots.map(slot=>slot.libtvSlotId===id?{...slot,quota:{state:'disconnected'}}:slot);
  invalidateLibTVReads(api,{group:'slots',preserve:true});
 };
 return <><button onClick={()=>show(!management)}>管理账号</button>{management&&<LibTVConnection state={state} setState={setState} api={api} onClose={()=>show(false)}/>}
 <section id="asset"><select aria-label="资产模型" value={image.id} onChange={e=>image.choose(e.target.value)}>{!image.profile&&<option value={image.id}>请重新选择模型</option>}{image.profiles.map(p=><option key={p.id} value={p.id}>{p.model}</option>)}</select>
 <LibTVSlotSelect selection={image.selection} missingModel={!image.profile}/><button disabled={!image.profile} onClick={()=>qa.submitted.push(image.profile)}>提交资产</button></section>
 <GenerationComposer state={state} api={api} accountId="user" kind="video" value={value} onChange={setValue} onSubmit={async p=>{qa.submitted.push(p);}}/>
 <GenerationResults tasks={[{provider:'libtv',kind:'video',id:'libtv-job',url:'https://test.invalid/preview.mp4',status:'success'}]} api={api} onRefresh={()=>{}}/></>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
