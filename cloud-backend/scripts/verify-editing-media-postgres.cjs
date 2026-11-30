const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {readFile}=require('node:fs/promises');
const {Pool}=require('pg');
const {createRepository}=require('../src/postgres-repository.cjs');
const {handleMediaAction}=require('../src/media.cjs');
const {editingMediaTag}=require('../shared/editing-media.cjs');

async function verify(){
 const connectionString=process.env.EDITING_TEST_DATABASE_URL;
 assert.match(new URL(connectionString).pathname,/^\/xz_editing_test_[a-z0-9_]+$/);
 const pool=new Pool({connectionString});
 try{
  await pool.query(await readFile(require.resolve('../schema.sql'),'utf8'));
  const repo=createRepository(connectionString,{pool});
  const projectId=randomUUID(),producer={id:randomUUID(),username:'producer'},editor={id:randomUUID(),username:'editor'},
   artist={id:randomUUID(),username:'artist'},outside={id:randomUUID(),username:'outsider'};
  await pool.query("insert into collab_projects(id,owner_id,name,genre) values($1,$2,'Editing fixture','[COLLAB_PROJECT]')",[projectId,producer.id]);
  for(const [user,role] of [[editor,'collaborator'],[artist,'artist']])
   await pool.query('insert into collab_members(project_id,user_id,username,role) values($1,$2,$3,$4)',[projectId,user.id,user.username,role]);
  const signer={signUpload:({objectKey})=>({objectKey,url:'https://fixture.invalid/signed'}),signDownload:()=>({url:'https://fixture.invalid/object'})};
  const share={kind:'video',purpose:'editing-result',filename:'assembled.mp4',
   note:editingMediaTag('edition:fixture','episodes','episode:1')+' '+'a'.repeat(64)};
  const invoke=(user,action,value)=>handleMediaAction(action,{projectId,...value},user,repo,signer);
  assert.equal((await invoke(artist,'media-upload-url',share)).status,403);
  assert.equal((await invoke(outside,'media-upload-url',share)).status,403);
  const signed=await invoke(producer,'media-upload-url',share);
  assert.equal(signed.status,200);
  const result=await invoke(producer,'media-record',{...share,objectKey:signed.body.objectKey});
  assert.equal(result.status,200);
  const mediaId=result.body.id;
  assert.equal((await invoke(editor,'media-list',{})).body[0].id,mediaId);
  assert.deepEqual((await invoke(artist,'media-list',{})).body,[]);
  assert.equal((await invoke(outside,'media-list',{})).status,403);
  assert.equal((await invoke(editor,'media-download-url',{mediaId})).status,200);
  assert.equal((await invoke(artist,'media-download-url',{mediaId})).status,403);
  assert.equal((await invoke(outside,'media-download-url',{mediaId})).status,404);
  console.log('PASS isolated PostgreSQL and real editing media permission path with simulated COS');
 }finally{await pool.end();}
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
