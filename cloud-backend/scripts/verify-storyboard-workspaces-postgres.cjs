const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {readFile}=require('node:fs/promises');
const {Pool}=require('pg');
const {createRepository}=require('../src/postgres-repository.cjs');
const {handleAction}=require('../src/collab.cjs');

async function verify(){
 const connectionString=process.env.STORYBOARD_TEST_DATABASE_URL;
 assert.match(new URL(connectionString).pathname,/^\/xz_storyboard_test_[a-z0-9_]+$/,'Use a dedicated test database');
 const pool=new Pool({connectionString});
 try{
  await pool.query(await readFile(require.resolve('../schema.sql'),'utf8'));
  const repo=createRepository(connectionString,{pool});
  const producer={id:randomUUID(),username:'producer'};
  const editor={id:randomUUID(),username:'editor'};
  const outsider={id:randomUUID(),username:'outsider',is_admin:true};
  const projectId=randomUUID(),episodeId='e1',source='source';
  const episode={id:episodeId,title:'第一集',content:'1-1 码头 日 外\n甲：出发。',prompts:[{id:source,label:'1-1-1',content:'历史'}]};
  await pool.query("insert into collab_projects(id,owner_id,name,genre,episodes) values($1,$2,'Fixture','[COLLAB_PROJECT]',$3)",[projectId,producer.id,JSON.stringify([episode])]);
  await pool.query("insert into collab_members(project_id,user_id,username,role) values($1,$2,$3,'artist_collaborator')",[projectId,editor.id,editor.username]);
  const call=(action,payload,user=producer)=>handleAction(action,{projectId,...payload},user,repo);
  const publish=(scope,count)=>({operation:'publish',workspaceVersionId:scope,episodeNumber:1,sceneIds:['1-1'],publicationId:randomUUID(),prompts:Array.from({length:count},(_,i)=>({id:i?'source-'+i:source,label:'1-1-'+(i+1),content:scope+'-'+i}))});
  const original=publish('legacy',2),alternate=publish('edition:short',4);
  assert.equal((await call('storyboard-patch',alternate,outsider)).status,403);
  const results=await Promise.all([call('storyboard-patch',original),call('storyboard-patch',alternate,editor)]);
  assert(results.every(result=>result.status===200),JSON.stringify(results));
  const read=()=>pool.query('select episodes from collab_projects where id=$1',[projectId]).then(result=>result.rows[0].episodes[0]);
  let saved=await read();
  assert.equal(saved.storyboardPrompts.length,2);
  let short=saved.storyboardEditions['edition:short'].storyboardPrompts;
  assert.equal(short.length,4);
  assert(!saved.storyboardPrompts.some(row=>short.some(other=>other.id===row.id)));
  assert.equal(saved.storyboardPrompts[0].id,source);
  const edit={workspaceVersionId:'edition:short',episodeId,shotId:short[0].id,storyboardPublicationId:alternate.publicationId,editPolicy:'direct',ackOnly:true,updates:{content:'人工修改'}};
  const ack=await call('storyboard-patch',edit,editor);
  assert.equal(ack.status,200);
  assert.equal(ack.body.storyboardReceipt.workspaceVersionId,'edition:short');
  assert.equal(ack.body.storyboardReceipt.shot.content,'人工修改');
  assert.equal((await call('storyboard-patch',{...edit,workspaceVersionId:'legacy'},editor)).status,409);
  const stale={...episode,storyboardPrompts:saved.storyboardPrompts};
  assert.equal((await call('project-update',{scope:'storyboard',updates:{episodes:[stale]}},editor)).status,200);
  saved=await read();
  short=saved.storyboardEditions['edition:short'].storyboardPrompts;
  assert.equal(short[0].content,'人工修改');
  assert.equal(saved.storyboardPrompts[0].content,'legacy-0');
  assert.equal((await call('project-get',{},outsider)).status,404);
  console.log('PASS PostgreSQL scoped publishing, concurrent JSONB writes, receipts, legacy client preservation and permission checks');
 }finally{await pool.end();}
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
