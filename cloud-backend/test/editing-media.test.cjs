const {test}=require('node:test');
const assert=require('node:assert/strict');
const {handleMediaAction}=require('../src/media.cjs');
const {editingMediaTag}=require('../shared/editing-media.cjs');
const note=editingMediaTag('edition:short','episodes','episode:1')+' '+'a'.repeat(64);
const projectId='p1',objectKey='projects/p1/video/clip.mp4';
function mock(){
 const state={uploads:0,reads:0};
 const row={id:'media-1',project_id:projectId,kind:'video',object_path:objectKey,note};
 const repo={
  getProjectAccess:async(id,user)=>id===projectId&&['artist','collaborator'].includes(user)?{
   id,owner_id:'owner',viewer_role:user,
  }:null,
  listMedia:async()=>[row,{...row,id:'ordinary',note:'参考素材 视频'}],
  findMedia:async id=>id===row.id?row:null,
  createMedia:async(project,payload)=>({...row,note:payload.note,project_id:project}),
 };
 const signer={signDownload:()=>{state.reads++;return {url:'https://mock.invalid/download'};},
  signUpload:()=>{state.uploads++;return {url:'https://mock.invalid/upload'};}};
 return {state,repo,signer};
}
test('所有协作成员可以签名、登记和下载剪辑成片',async()=>{
 const {state,repo,signer}=mock();
 const call=(action,payload,id)=>handleMediaAction(action,{projectId,...payload},{id},repo,signer);
 for(const action of ['media-upload-url','media-record']){
  assert.equal((await call(action,{kind:'video',purpose:'editing-result',note,objectKey},'stranger')).status,403);
 }
 assert.equal(state.uploads,0);
 const signed=await call('media-upload-url',{purpose:'editing-result',kind:'video',filename:'clip.mp4'},'collaborator');
 assert.equal(signed.status,200);
 const commit=await call('media-record',{purpose:'editing-result',kind:'video',note,objectKey},'collaborator');
 assert.equal(commit.status,200);
 const view=await call('media-list',{},'artist');
 assert.deepEqual(view.body.map(row=>row.id),['media-1','ordinary']);
 assert.equal(state.reads,2);
 assert.equal((await call('media-download-url',{mediaId:'media-1'},'artist')).status,200);
 assert.equal((await call('media-download-url',{mediaId:'media-1'},'stranger')).status,403);
 assert.equal((await call('media-download-url',{mediaId:'media-1'},'collaborator')).status,200);
 assert.equal((await call('media-record',{kind:'video',note,objectKey},'collaborator')).status,400);
});
