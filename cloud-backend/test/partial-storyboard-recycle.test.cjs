const test=require('node:test'),assert=require('node:assert/strict');
const {patchShot}=require('../src/storyboard-merge.cjs');
const {handleAction}=require('../src/collab.cjs');

test('partial publication adds the ready prompt and preserves same-scene edits, omissions and tombstones',()=>{
 const manual={id:'m',label:'1-1-1',content:'手调分镜',edited_at:'2026-12-01T00:00:00Z'};
 const previous={id:'b',sourcePromptId:'b',label:'1-1-2',content:'早先发布的分镜',storyboardPublicationId:'old'};
 const candidate={id:'c',label:'1-1-3',content:'可发布'};
 const failed={id:'d',label:'1-1-4',content:'未发布'};
 const ep={id:'ep',episodeNumber:1,prompts:[manual,previous,candidate,failed],storyboardPrompts:[manual,previous],storyboardDeletedPromptIds:['source-label:1-1-5']};
 const request={operation:'publish-partial',episodeNumber:1,publicationId:'batch',sceneIds:['1-1'],prompts:[candidate]};
 const result=patchShot([ep],request)[0];
 assert.deepEqual(result.storyboardPrompts.map(row=>row.label),['1-1-1','1-1-2','1-1-3']);
 assert.deepEqual(result.storyboardPrompts.slice(0,2),[manual,previous]);
 assert.deepEqual(result.storyboardDeletedPromptIds,ep.storyboardDeletedPromptIds);
 assert.equal(patchShot([result],{...request,publicationId:'next'})[0].storyboardPrompts[2].storyboardPublicationId,'batch');
 assert.throws(()=>patchShot([ep],{...request,prompts:[{id:'protected',label:'1-1-5',content:'曾删除'}]}),{status:409});
 const original=patchShot([{...ep,storyboardPrompts:undefined}],request)[0].storyboardPrompts;
 assert.deepEqual(original.map(row=>row.label),['1-1-2','1-1-3']);
});

test('recycled collaboration is omitted for a member and purge is owner-only',async()=>{
 const row={id:'recycled',owner_id:'owner',viewer_role:'collaborator',genre:'[COLLAB_PROJECT]',deleted_at:new Date().toISOString()};
 let purges=0;
 const repository={listProjects:async()=>[row],getProjectAccess:async()=>row,purgeProject:async()=>{purges++;return row.id;}};
 assert.deepEqual((await handleAction('project-list',{summary:true},{id:'guest'},repository)).body,[]);
 const ownerList=await handleAction('project-list',{summary:true},{id:'owner'},repository);
 assert.equal(Date.parse(ownerList.body[0].purge_after)-Date.parse(row.deleted_at),3*86400000);
 assert.equal((await handleAction('project-purge',{projectId:row.id},{id:'guest',is_admin:true},repository)).status,403);
 assert.equal(purges,0);
 assert.equal((await handleAction('project-purge',{projectId:row.id},{id:'owner'},repository)).status,200);
 assert.equal(purges,1);
 row.deleted_at=null;
 assert.equal((await handleAction('project-purge',{projectId:row.id},{id:'owner'},repository)).status,403);
 assert.equal(purges,1);
});
