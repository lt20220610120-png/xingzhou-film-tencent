const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('../src/server.cjs');
const {tokenHash}=require('../src/auth.cjs');
const {incidentReminder}=require('../src/runtime-incidents.cjs');

test('reminder includes count and dimensions in plain Chinese text with no links or private payload',()=>{
 const reminder=incidentReminder({surface:'main',operation:'libtv-submit',count:5,versions:['2.8.213','2.8.214'],statuses:[429,503],secret:'private-sample'});
 assert.match(reminder.text,/最近 10 分钟.*5 次/);
 assert.match(reminder.text,/2\.8\.213.*2\.8\.214/);
 assert.match(reminder.text,/429.*503/);
 assert.match(reminder.text,/管理后台 → 运行故障看板/);
 assert.doesNotMatch(JSON.stringify(reminder),/https?:|<img|private-sample/);
 assert.equal(reminder.html,undefined);
});

test('only a current administrator may query telemetry and a storage failure stays local to the dashboard',async t=>{
 let calls=0,healthy=true;
 const server=createServer({API_SECRET:'isolated',DATABASE_URL:'isolated'},{
  repository:{findBySession:async hash=>hash===tokenHash('qa-admin')?{id:'a',is_admin:true}:hash===tokenHash('qa-user')?{id:'b',is_admin:false}:null},
  runtimeIncidents:{list:async filters=>{calls++;if(!healthy)throw Error('private-data');return {filters,rows:[]};}},
  mailer:null,cosSigner:null,logger:{error(){}},
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const post=(token,extra={})=>fetch('http://127.0.0.1:'+server.address().port+'/api/gateway',{
  method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({action:'admin-runtime-incidents',...extra}),
 });
 assert.equal((await post('unknown')).status,401);
 assert.equal((await post('qa-user',{is_admin:true})).status,403);
 assert.equal(calls,0);
 assert.equal((await post('qa-admin',{range:'bad'})).status,400);
 assert.equal((await post('qa-admin',{range:'today'})).status,200);
 healthy=false;
 const failed=await post('qa-admin');
 assert.equal(failed.status,503);
 assert.doesNotMatch(await failed.text(),/private-data/);
 assert.equal((await post('qa-user',{action:'runtime-incident'})).status,202);
});
