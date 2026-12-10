const test=require('node:test'),assert=require('node:assert/strict');
const {createCollabService}=require('./collab-service.cjs');
test('lost storyboard acknowledgment is reconciled without repeating the save',async()=>{
 let writes=0,reads=0;const receipt={id:'p',storyboardReceipt:{episodeId:'e',shot:{id:'s',content:'new',generationConfig:{model:'a'}}}};
 const service=createCollabService(()=>({token:'test',account:{id:'u'}}),{callGateway:async(action)=>{if(action==='storyboard-patch'){writes++;throw Error('云端未确认本次保存');}reads++;return receipt;}});
 assert.deepEqual(await service.patchStoryboard({projectId:'p',episodeId:'e',shotId:'s',ackOnly:true,updates:{content:'new',generationConfig:{model:'a'}}}),receipt);assert.equal(writes,1);assert.equal(reads,1);
});
test('different content, publication or unavailable readback never acknowledge an ambiguous save',async()=>{
 for(const mismatch of ['content','publication','offline']){
  let writes=0,reads=0;
  const service=createCollabService(()=>({token:'test',account:{id:'u'}}),{callGateway:async action=>{
   if(action==='storyboard-patch'){writes++;throw Error('云端未确认本次保存');}
   reads++;if(mismatch==='offline')throw Error('network');
   return {id:'p',storyboardReceipt:{episodeId:'e',shot:{id:'s',content:mismatch==='content'?'other':'new',storyboardPublicationId:mismatch==='publication'?'v2':'v1'}}};
  }});
  await assert.rejects(service.patchStoryboard({projectId:'p',episodeId:'e',shotId:'s',storyboardPublicationId:'v1',ackOnly:true,updates:{content:'new'}}),/未确认/);
  assert.equal(writes,1);assert.equal(reads,1);
 }
});
test('account changes and denied writes cannot trigger readback or acknowledge old saves',async()=>{
 for(const mode of ['switch-write','switch-read','denied','create']){
  let token='first',reads=0;
  const service=createCollabService(()=>({token,account:{id:token}}),{callGateway:async action=>{
   if(action==='storyboard-patch'){if(mode==='switch-write')token='second';throw Error(mode==='denied'?'你没有权限':'云端未确认本次保存');}
   reads++;token='second';return {id:'p',storyboardReceipt:{shot:{id:'s',content:'new'}}};
  }});
  await assert.rejects(service.patchStoryboard({projectId:'p',episodeId:'e',shotId:'s',ackOnly:true,operation:mode==='create'?'create':undefined,updates:{content:'new'}}));
  assert.equal(reads,mode==='switch-read'?1:0);
 }
});

test('45-second collaboration protocol accompanies duration-changing writes from the new desktop',async()=>{
 const calls=[];
 const service=createCollabService(()=>({token:'fixture',account:{id:'u'}}),{
  callGateway:async(action,body,token)=>{calls.push({action,body,token});return {};},
 });
 const input={projectId:'p',storyboardDurationProtocol:999};
 await service.patchStoryboard(input);
 await service.updateProject(input);
 await service.directorSyncLive(input);
 await service.directorPublishVersion(input);
 await service.directorRestoreVersion(input);
 await service.commitLocalShare(input);
 await service.savePromptBinding(input);
 await service.getProject({projectId:'p'});
 assert.deepEqual(calls.map(({action,body,token})=>[action,body.storyboardDurationProtocol,token]),[
  ['storyboard-patch',1,'fixture'],['project-update',1,'fixture'],['director-live-sync',1,'fixture'],
  ['director-version-publish',1,'fixture'],['director-version-restore',1,'fixture'],['project-local-share',1,'fixture'],['prompt-binding-save',1,'fixture'],
  ['project-get',undefined,'fixture'],
 ]);
 assert.equal(input.storyboardDurationProtocol,999);
});

test('storyboard sharing removes local LibTV billing fields from settings, saves, and publication',async()=>{
 const routing={libtvSlotId:'local-slot',libtvIdentity:'local-space',libtvOwnerKey:'local-owner',
  libtvAccountId:'local-account',libtvProjectId:'local-canvas',libtvSpaceName:'private-space-name',libtvScope:{libtvSlotId:'local-slot'}};
 const form={prompt:'含本机槽位字样的正文 local-slot',model:'video',references:[{id:'ref1',name:'参考图'}]};
 const {storyboardSaveUpdates}=await import('../core/promptAssetUsage.js');
 const edits=storyboardSaveUpdates({...form,...routing});
 const {prompt:content,...generationConfig}=form;
 assert.deepEqual(edits,{content,generationConfig});
 const calls=[];
 const service=createCollabService(()=>({token:'fixture',account:{id:'u'}}),{
  callGateway:async(action,body)=>{calls.push({action,body});return {};},
 });
 const settings={model:'video',libtvMode:'mixed2video',libtvSubmissionMode:'canvas'};
 const shared={projectId:'p',storyboardDurationProtocol:1,storyboardVoiceProtocol:1};
 const shot={id:'s',content,generationConfig};
 await service.patchStoryboard({projectId:'p',operation:'settings',settings:{...settings,...routing},...routing});
 await service.patchStoryboard({projectId:'p',base:{...shot,...routing,generationConfig:{...generationConfig,...routing}},
  updates:{...edits,...routing,generationConfig:{...generationConfig,...routing}},...routing});
 await service.patchStoryboard({projectId:'p',operation:'publish',prompts:[{...shot,...routing,generationConfig:{...generationConfig,...routing}}]});
 assert.deepEqual(calls,[
  {action:'storyboard-patch',body:{...shared,operation:'settings',settings}},
  {action:'storyboard-patch',body:{...shared,base:shot,updates:{content,generationConfig}}},
  {action:'storyboard-patch',body:{...shared,operation:'publish',prompts:[shot]}},
 ]);
});
