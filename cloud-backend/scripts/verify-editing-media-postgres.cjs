const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {readFile}=require('node:fs/promises');
const {Pool}=require('pg');
const {createRepository}=require('../src/postgres-repository.cjs');
const {handleAction}=require('../src/collab.cjs');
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
   artist={id:randomUUID(),username:'artist'},outside={id:randomUUID(),username:'outsider'},
   historical={id:randomUUID(),username:'previous-producer'},combined={id:randomUUID(),username:'combined'},
   newcomer={id:randomUUID(),username:'newcomer'};
  await pool.query("insert into app_users(id,username,display_name,email,password_hash,is_producer) values($1,$2,'Fixture','isolated@example.test','disabled-fixture-hash',true)",[newcomer.id,newcomer.username]);
  await pool.query("insert into collab_projects(id,owner_id,name,genre) values($1,$2,'Editing fixture','[COLLAB_PROJECT]')",[projectId,producer.id]);
  for(const [user,role] of [[editor,'collaborator'],[artist,'artist'],[historical,'producer'],[combined,'artist_collaborator']])
   await pool.query('insert into collab_members(project_id,user_id,username,role) values($1,$2,$3,$4)',[projectId,user.id,user.username,role]);
  const collab=(user,action,payload={})=>handleAction(action,{projectId,...payload},user,repo);
  const invited=await collab(producer,'member-add',{username:newcomer.username,role:'artist'});
  assert.equal(invited.status,200);
  assert.equal(invited.body.role,'artist_collaborator');
  assert.equal((await pool.query('select role from collab_members where project_id=$1 and user_id=$2',[projectId,newcomer.id])).rows[0].role,'collaborator');
  for(const member of [editor,artist,historical,combined,newcomer]){
   const access=await collab(member,'project-get',{accessOnly:true});
   assert.equal(access.body.myRole,'artist_collaborator');
   assert.equal((await collab(member,'project-update',{updates:{script:'Isolated revision'}})).status,200);
   assert.equal((await collab(member,'asset-create',{name:member.username,category:'prop',episodes:[1]})).status,200);
   for(const action of ['stats-get','project-delete','project-restore','project-lock','project-link-director','member-add','member-remove','member-role','asset-images-clear']){
    assert.equal((await collab(member,action)).status,403,member.username+': '+action);
   }
  }
  assert.equal((await collab(producer,'project-lock',{locked:true})).status,200);
  assert.equal((await collab(historical,'project-get',{accessOnly:true})).body.locked,true);
  assert.equal((await collab(historical,'project-update',{updates:{script:'Rejected'}})).status,423);
  assert.equal((await collab(producer,'project-lock',{locked:false})).status,200);
  const match=(await pool.query('select id from collab_members where project_id=$1 and user_id=$2',[projectId,historical.id])).rows[0];
  assert.equal((await collab(producer,'member-remove',{memberId:match.id})).status,200);
  assert.equal((await collab(historical,'project-get',{accessOnly:true})).status,404);
  assert.equal((await collab(historical,'project-update',{updates:{script:'Rejected'}})).status,403);
  assert.equal((await collab(producer,'project-delete')).status,200);
  assert.ok((await collab(producer,'project-get',{accessOnly:true})).body.deleted_at);
  assert.equal((await collab(artist,'project-update',{updates:{script:'Rejected'}})).status,410);
  assert.equal((await collab(producer,'project-restore')).status,200);
  const signer={signUpload:({objectKey})=>({objectKey,url:'https://fixture.invalid/signed'}),signDownload:()=>({url:'https://fixture.invalid/object'})};
  const share={kind:'video',purpose:'editing-result',filename:'assembled.mp4',
   note:editingMediaTag('edition:fixture','episodes','episode:1')+' '+'a'.repeat(64)};
  const invoke=(user,action,value)=>handleMediaAction(action,{projectId,...value},user,repo,signer);
  assert.equal((await invoke(artist,'media-upload-url',share)).status,200);
  assert.equal((await invoke(outside,'media-upload-url',share)).status,403);
  const signed=await invoke(producer,'media-upload-url',share);
  assert.equal(signed.status,200);
  const result=await invoke(producer,'media-record',{...share,objectKey:signed.body.objectKey});
  assert.equal(result.status,200);
  const mediaId=result.body.id;
  assert.equal((await invoke(editor,'media-list',{})).body[0].id,mediaId);
  assert.equal((await invoke(artist,'media-list',{})).body[0].id,mediaId);
  assert.equal((await invoke(outside,'media-list',{})).status,403);
  assert.equal((await invoke(editor,'media-download-url',{mediaId})).status,200);
  assert.equal((await invoke(artist,'media-download-url',{mediaId})).status,200);
  assert.equal((await invoke(outside,'media-download-url',{mediaId})).status,404);
  const director=randomUUID();
  await pool.query("insert into collab_projects(id,owner_id,name,genre) values($1,$2,'Director fixture','[DIRECTOR_PROJECT]')",[director,producer.id]);
  await pool.query("insert into collab_members(project_id,user_id,username,role) values($1,$2,'director_fixture','artist')",[director,artist.id]);
  await pool.query(await readFile(require.resolve('../migrations/20261201-collab-member-roles.sql'),'utf8'));
  const roles=await pool.query('select project_id,role from collab_members where user_id=$1',[artist.id]);
  assert.deepEqual(Object.fromEntries(roles.rows.map(row=>[row.project_id,row.role])),{[projectId]:'collaborator',[director]:'artist'});
  console.log('PASS isolated PostgreSQL and real editing media permission path with simulated COS');
 }finally{await pool.end();}
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
