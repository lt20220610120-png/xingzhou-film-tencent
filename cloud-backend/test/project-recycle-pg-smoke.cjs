// All project and media rows for this test live in transaction-local tables.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {execFileSync}=require('node:child_process'),{randomUUID}=require('node:crypto');
const source=path.resolve(process.argv[2]||path.join(__dirname,'../src'));
const {createRepository}=require(path.join(source,'postgres-repository.cjs'));
const {handleAction}=require(path.join(source,'collab.cjs'));
async function main(){
 let uri=process.env.DATABASE_URL;
 if(!uri){
  const pid=execFileSync('systemctl',['show','xingzhou-cloud-backend','-p','MainPID','--value'],{encoding:'utf8'}).trim();
  uri=fs.readFileSync('/proc/'+pid+'/environ','utf8').split('\0').find(value=>value.startsWith('DATABASE_URL='))?.slice(13);
 }
 const {Pool}=require(path.join(source,'../node_modules/pg'));
 const pool=new Pool({connectionString:uri}),client=await pool.connect();
 try{
  await client.query('BEGIN');
  await client.query(`create temporary table collab_projects(
   id uuid primary key,owner_id text,owner_name text,name text,style text,genre text,director_project_id text,
   image_composition text,analysis_progress jsonb default '{}',analysis_output text,script text,
   episodes jsonb default '[]',deleted_at timestamptz,purge_after timestamptz,created_at timestamptz default now(),updated_at timestamptz default now());
   create temporary table collab_members(project_id uuid references collab_projects on delete cascade,user_id text,role text);
   create temporary table collab_media(project_id uuid references collab_projects on delete cascade,object_path text,url text);
   create temporary table collab_assets(project_id uuid references collab_projects on delete cascade,image_url text);
   create temporary table collab_messages(project_id uuid references collab_projects on delete cascade,image_url text);
   create temporary table collab_asset_image_cleanup(project_id uuid,candidate text,next_attempt_at timestamptz default now(),attempts int default 0,primary key(project_id,candidate));`);
  let seq=0;
  const tx={query:async(sql,args)=>{
   if(/^begin$/i.test(sql))return client.query('savepoint recycle_'+(++seq));
   if(/^commit$/i.test(sql))return client.query('release savepoint recycle_'+seq);
   if(/^rollback$/i.test(sql))return client.query('rollback to savepoint recycle_'+seq);
   return client.query(sql,args);
  },release(){}};
  const repo=createRepository('unused',{pool:{query:(sql,args)=>client.query(sql,args),connect:async()=>tx}});
  const fresh=performance.now(),live=randomUUID(),removed=randomUUID(),expired=randomUUID();
  await client.query("insert into collab_projects(id,owner_id,name,genre) select id,'owner','synthetic','[COLLAB_PROJECT]' from unnest($1::uuid[]) id",[[live,removed,expired]]);
  await client.query("insert into collab_members values ($1,'guest','collaborator'),($2,'guest','collaborator')",[removed,live]);
  const key='projects/'+removed+'/video/fixture.mp4',otherKey='projects/'+live+'/video/shared.mp4';
  await client.query("insert into collab_media(project_id,object_path) values ($1,$2),($1,$3),($4,$3)",[removed,key,otherKey,live]);
  const call=(action,id,user='owner')=>handleAction(action,id?{projectId:id}:{summary:true},{id:user,is_admin:true},repo);
  assert.equal((await call('project-delete',removed,'guest')).status,403);
  assert.equal((await call('project-delete',removed)).status,200);
  const owner=await call('project-list');
  const record=owner.body.find(row=>row.id===removed);
  assert.ok(Math.abs(Date.parse(record.purge_after)-Date.parse(record.deleted_at)-3*86400000)<5000);
  assert.deepEqual((await call('project-list',null,'guest')).body.map(row=>row.id),[live]);
  assert.equal((await call('project-get',removed,'guest')).status,404);
  assert.equal((await call('project-restore',removed,'guest')).status,403);
  assert.equal((await call('project-purge',removed,'guest')).status,403);
  assert.equal((await call('project-purge',live)).status,403);
  assert.equal((await call('project-restore',removed)).status,200);
  assert.equal((await call('project-delete',removed)).status,200);
  assert.equal((await call('project-purge',removed)).status,200);
  await client.query("update collab_projects set deleted_at=now()-interval '4 days' where id=$1",[expired]);
  assert.equal(await repo.restoreProject(expired,'owner'),null);
  assert.deepEqual((await repo.purgeExpiredProjects()).ids,[expired]);
  const remaining=await client.query('select id from collab_projects');
  assert.deepEqual(remaining.rows.map(row=>row.id),[live]);
  assert.deepEqual((await client.query('select object_path from collab_media')).rows,[{object_path:otherKey}]);
  const deleted=[];
  await repo.cleanupAssetImages({host:'fixture.invalid',signDelete:({objectKey})=>({url:objectKey,method:'DELETE'})},async url=>{deleted.push(url);return new Response(null,{status:204});});
  assert.deepEqual(deleted,[key]);
  console.log(JSON.stringify({isolatedPostgres:'PASS',ownerOnly:true,cascade:true,expiry:true,mediaDeletion:deleted.length,activeProjectIntact:true,milliseconds:Math.round(performance.now()-fresh)}));
 }finally{await client.query('ROLLBACK');client.release();await pool.end();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
