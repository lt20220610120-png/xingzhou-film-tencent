const {test}=require('node:test');
const assert=require('node:assert/strict');
const {handleAction}=require('../src/collab.cjs');
const {assertEditingAccess}=require('../../electron/editing-library.cjs');

for(const legacy of ['artist','collaborator','artist_collaborator','producer']){
 test('项目成员 '+legacy+' 共用业务权限，管理权取决于实际所有者',async()=>{
  const project={id:'p',owner_id:'owner',genre:'[COLLAB_PROJECT]',viewer_role:legacy};
  const repo={getProject:async()=>project,getProjectAccess:async()=>project,isProjectLocked:async()=>false,
   patchStoryboard:async()=>project,publishAnalysis:async()=>project,updateProjectFields:async()=>project,
   getStatsBundle:async()=>assert.fail('协作者不能读取统计'),
   clearAssetImages:async()=>assert.fail('协作者不能清空项目图片缓存'),
  };
  const call=(action,payload={})=>handleAction(action,{projectId:'p',...payload},{id:'member'},repo);
  assert.equal((await call('project-get',{accessOnly:true})).body.myRole,'artist_collaborator');
  assert.equal((await call('project-get',{accessOnly:true})).body.owner_id,'owner');
  assert.equal((await call('storyboard-patch')).status,200);
  assert.equal((await call('analysis-publish')).status,200);
  assert.equal((await call('project-update',{updates:{script:'测试'}})).status,200);
  assert.equal((await call('stats-get')).status,403);
  assert.equal((await call('asset-images-clear')).status,403);
 });
}
test('剪辑区区分删除、锁定、正常成员和已移出',()=>{
 const raw={myRole:'artist',owner_id:'other'};
 assert.doesNotThrow(()=>assertEditingAccess(raw,'member'));
 assert.doesNotThrow(()=>assertEditingAccess({...raw,locked:true},'member'));
 assert.throws(()=>assertEditingAccess({...raw,locked:true},'member',{write:true}),{status:423});
 assert.throws(()=>assertEditingAccess({...raw,deleted_at:'2026-12-01'},'member'),{status:410,message:'项目已删除，请先在回收站恢复'});
 assert.throws(()=>assertEditingAccess({owner_id:'other'},'member'),{status:403});
 assert.doesNotThrow(()=>assertEditingAccess({owner_id:'member'},'member'));
});
