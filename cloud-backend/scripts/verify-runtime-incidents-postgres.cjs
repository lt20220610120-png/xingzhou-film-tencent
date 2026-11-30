const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {setTimeout:pause}=require('node:timers/promises');
const {Pool}=require('pg');
const {createServer}=require('../src/server.cjs');
const {tokenHash}=require('../src/auth.cjs');
const {openRuntimeIncidents}=require('../src/runtime-incidents.cjs');
const {buildMessage}=require('../src/mailer.cjs');

async function verify(){
 const databaseUrl=process.env.RUNTIME_TEST_DATABASE_URL;
 assert.match(new URL(databaseUrl).pathname,/^\/xz_incidents_test_[a-z0-9_]+$/,'Use a dedicated test database');
 const db=new Pool({connectionString:databaseUrl});
 const messages=[];
 const logger={error:message=>{throw Error(message);}};
 const mailer={sendMail:async message=>{messages.push(message);}};
 let incidents,server;
 try{
  await db.query(await readFile(require.resolve('../migrations/20261130-runtime-incidents.sql'),'utf8'));
  incidents=openRuntimeIncidents({databaseUrl,mailer,recipient:'qa@example.invalid',logger});
  server=createServer({API_SECRET:'test',DATABASE_URL:databaseUrl,RUNTIME_MONITOR_VERSION:'2.8.214'},{
   runtimeIncidents:incidents,mailer,cosSigner:null,logger,
   repository:{findBySession:async key=>key===tokenHash('admin-fixture')?{id:'a',is_admin:true}:key===tokenHash('user-fixture')?{id:'b',is_admin:false}:null},
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const post=(action,payload,token='user-fixture')=>fetch('http://127.0.0.1:'+server.address().port+'/api/gateway',{
   method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({action,...payload}),
  });
  const record=(operation='libtv-submit',status=503,version='2.8.213')=>post('runtime-incident',{
   incident:{operation,surface:'main',version,mode:'local',status,prompt:'PRIVATE',password:'PRIVATE'},
  }).then(response=>assert.equal(response.status,202));
  const waitFor=async check=>{
   for(let i=0;i<80;i++){if(await check())return;await pause(30);}
   assert.fail('Condition did not settle');
  };
  const total=()=>db.query('select count(*)::int as n from runtime_incidents').then(r=>r.rows[0].n);
  assert.equal((await post('admin-runtime-incidents',{})).status,403);
  assert.equal((await post('admin-runtime-incidents',{},'missing')).status,401);
  for(let i=1;i<=4;i++){
   await record();
   await waitFor(async()=>await total()===i);
   assert.equal(messages.length,0);
  }
  await record('libtv-submit',429,'2.8.214');
  await waitFor(()=>messages.length===1);
  assert.match(messages[0].text,/10 分钟.*5 次/);
  assert.match(messages[0].text,/429、503/);
  assert.doesNotMatch(JSON.stringify(messages[0]),/PRIVATE|https?:|<img/);
  assert.match(buildMessage({...messages[0],from:'qa@example.invalid'}),/Content-Type: text\/plain/);
  await Promise.all([...Array.from({length:6},()=>record()),...Array.from({length:4},()=>record('libtv-preparation'))]);
  await waitFor(async()=>await total()===15);
  assert.equal(messages.length,1);
  await record('libtv-preparation');
  await waitFor(()=>messages.length===2);
  await db.query("update runtime_incidents set occurred_at=now()-interval '11 minutes' where operation='libtv-preparation'");
  await db.query("update runtime_alert_cooldown set claimed_at=now()-interval '31 minutes'");
  await record('libtv-preparation');
  await waitFor(async()=>await total()===17);
  assert.equal(messages.length,2);
  const reply=await post('admin-runtime-incidents',{range:'7d',operation:'libtv-submit'},'admin-fixture');
  assert.equal(reply.status,200);
  const summary=await reply.json();
  assert.equal(summary.total,11);
  assert.equal(summary.last10,11);
  assert.equal(summary.groups,2);
  assert(summary.rows.every(row=>row.operation==='libtv-submit'&&row.firstAt&&row.lastAt));
  assert.doesNotMatch(JSON.stringify(summary),/PRIVATE|user-fixture|admin-fixture/);
  await db.query("update runtime_incidents set occurred_at=now()-interval '31 days' where operation='libtv-preparation'");
  await incidents.prune();
  assert.equal(await total(),11);
  console.log(JSON.stringify({firstFourStored:true,fifthOnePlainTextMail:true,cooldown:true,independentTypes:true,windowBoundary:true,strictAdmin:true,redacted:true,retention:true}));
 }finally{
  if(server)await new Promise(resolve=>server.close(resolve));
  else if(incidents)await incidents.close();
  await db.end();
 }
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
