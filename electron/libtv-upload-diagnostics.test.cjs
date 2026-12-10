const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createLibTVUploadDiagnostics}=require('./libtv-upload-diagnostics.cjs');

test('upload diagnostics keep only enumerated and numeric fields and never stringify an exception',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-upload-log-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const diagnostics=createLibTVUploadDiagnostics(directory);
 const source={kind:'image',originalBytes:3000,pendingBytes:420,reused:false,slimmed:true,attempt:2,
  queuedMs:100,executionMs:2200,routeMode:'custom-proxy',errorCode:'ECONNRESET',
  account:'hidden',canvas:'hidden',node:'hidden',digest:'hidden',message:'hidden',url:'https://hidden.invalid/?secret=1',
  exception:{toJSON(){throw Error('must not touch');}},
 };
 diagnostics.recordAttempt(source);
 diagnostics.recordSummary([
  {...source,errorCode:undefined,routeMode:'https://hidden.invalid',attempt:1},
  {kind:'audio',originalBytes:4000,pendingBytes:0,reused:true,slimmed:false},
  {kind:'private-filename.jpg',errorCode:'raw command line',pendingBytes:'123'},
 ]);
 const text=fs.readFileSync(path.join(directory,'libtv-upload.ndjson'),'utf8');
 const [attempt,summary]=text.trim().split('\n').map(JSON.parse);
 assert.deepEqual(attempt,{kind:'image',originalBytes:3000,pendingBytes:420,reused:false,slimmed:true,attempt:2,queuedMs:100,executionMs:2200,errorCode:'ECONNRESET',routeMode:'custom-proxy'});
 assert.deepEqual(summary,{references:[
  {kind:'image',originalBytes:3000,pendingBytes:420,reused:false,slimmed:true,attempt:1,queuedMs:100,executionMs:2200},
  {kind:'audio',originalBytes:4000,pendingBytes:0,reused:true,slimmed:false},
 ]});
 assert.doesNotMatch(text,/hidden|filename|command line|secret|digest|account|exception/i);
});

test('upload diagnostics rotate two independently capped files and leave health logs untouched',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-upload-rotation-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 fs.writeFileSync(path.join(directory,'runtime-health.ndjson'),'existing runtime diagnostics');
 const diagnostics=createLibTVUploadDiagnostics(directory,{maxBytes:180});
 for(let attempt=0;attempt<12;attempt++){
  diagnostics.recordAttempt({kind:'video',pendingBytes:90_000+attempt,attempt:1,errorCode:'HTTP_502'});
 }
 const files=fs.readdirSync(directory).sort();
 assert.deepEqual(files,['libtv-upload.1.ndjson','libtv-upload.ndjson','runtime-health.ndjson']);
 for(const filename of files.slice(0,2)){
  assert.ok(fs.statSync(path.join(directory,filename)).size<=180);
  for(const line of fs.readFileSync(path.join(directory,filename),'utf8').trim().split('\n'))JSON.parse(line);
 }
 assert.match(fs.readFileSync(path.join(directory,'libtv-upload.ndjson'),'utf8'),/90011/);
 assert.equal(fs.readFileSync(path.join(directory,'runtime-health.ndjson'),'utf8'),'existing runtime diagnostics');
});
