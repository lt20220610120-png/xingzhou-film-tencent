const test=require('node:test');
const assert=require('node:assert/strict');
const {patchShot,mergeDirectorEpisodes}=require('../src/storyboard-merge.cjs');

test('publishing, editing and republishing a version cannot consume another workspace or its video identity',()=>{
 const initial=[{id:'e1',episodeNumber:1,content:'第一集\n1-1 院子 日 外\n甲：好。',prompts:[{id:'original',label:'1-1-1',content:'旧标题'}]}];
 const publish=(episodes,scope,publicationId,count)=>patchShot(episodes,{
  operation:'publish',workspaceVersionId:scope,episodeNumber:1,sceneIds:['1-1'],publicationId,
  prompts:Array.from({length:count},(_,i)=>({id:i?'new-'+i:'original',label:'1-1-'+(i+1),content:scope+':'+i})),
 });
 const original=publish(initial,'legacy','old',2);
 const both=publish(original,'edition:alternate','new',4);
 assert.deepEqual(both[0].storyboardPrompts,original[0].storyboardPrompts);
 const other=both[0].storyboardEditions['edition:alternate'].storyboardPrompts;
 assert.equal(other.length,4);
 assert(!other.some(shot=>original[0].storyboardPrompts.some(o=>o.id===shot.id)));
 const edited=patchShot(both,{operation:'create',editPolicy:'direct',workspaceVersionId:'edition:alternate',episodeId:'e1',shotId:'manual-new',scene:'1-1'});
 assert.equal(edited[0].storyboardEditions['edition:alternate'].storyboardPrompts.length,5);
 assert.equal(edited[0].storyboardPrompts.length,2);
 const synchronized=mergeDirectorEpisodes(edited,[{...initial[0],promptEditionId:'alternate'}]);
 assert.equal(synchronized[0].storyboardEditions['edition:alternate'].storyboardPrompts.length,5);
 assert.equal(synchronized[0].storyboardPrompts.length,2);
});
