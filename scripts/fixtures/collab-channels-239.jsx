import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {StoryboardWorkbench} from '../../src/v06/StoryboardWorkbench.jsx';
import '../../src/styles.css';
import '../../src/collab.css';
import '../../src/generation.css';
import '../../src/brand-theme.css';
import '../../canvas-app/workspace-controls.css';

const fixture=window.channelFixture;
const params=Object.fromEntries(new URLSearchParams(location.search));
const api={
 collabPatchStoryboard:payload=>fixture.patch(payload),collabGetProject:()=>fixture.project(),
 collabListMedia:async()=>[],generationList:async()=>[],generationSubmit:payload=>fixture.submit(payload),
 storyboardBatchList:async()=>[],storyboardBatchStart:payload=>fixture.batch(payload),
 libtvPin:scope=>fixture.pin(scope),libtvStatus:()=>fixture.status(),libtvModels:scope=>fixture.models(scope),
 libtvModelSchema:()=>fixture.schema(),libtvProjects:scope=>fixture.canvas(scope),
};

function Harness(){
 const [state,setState]=useState(null),[project,setProject]=useState(null),[revision,setRevision]=useState(0),stage=useRef(null);
 useEffect(()=>{
  window.remountChannelWorkbench=()=>setRevision(value=>value+1);
  void fixture.bootstrap(params).then(result=>{setState(result.state);setProject(result.project);});
 },[]);
 return state&&project&&<main ref={stage} className="collab-stage collab-stage--storyboard">
  <StoryboardWorkbench key={revision} project={project} assets={[]} api={api} state={state} canEdit refresh={async()=>setProject(await fixture.project())}
   onProjectChange={setProject} accountId={params.account||'fixture-account'} stageRef={stage}/>
 </main>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
