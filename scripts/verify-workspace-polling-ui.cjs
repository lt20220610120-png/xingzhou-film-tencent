const {app,BrowserWindow}=require('electron');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');

const root=path.resolve(__dirname,'..');
const fixture='scripts/fixtures/workspace-polling.html';
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'xz-polling-')));
app.whenReady().then(async()=>{
 let server,window;
 try {
  const {createServer}=await import('vite');
  server=await createServer({root,configFile:false,logLevel:'error',optimizeDeps:{entries:[fixture]},server:{host:'127.0.0.1',port:0,watch:null}});
  await server.listen();
  window=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});
  const errors=[];
  window.webContents.on('console-message',details=>{if(details.level==='error')errors.push(details.message);});
  const run=code=>window.webContents.executeJavaScript(code);
  const wait=async code=>{
   for(let i=0;i<100;i++){if(await run(code))return;await new Promise(resolve=>setTimeout(resolve,40));}
   throw Error('Timed out: '+code);
  };
  await window.loadURL(server.resolvedUrls.local[0]+fixture);
  await wait("document.querySelector('.collab-project-card')");
  assert.equal(await run('pollFixture.calls.list'),1);
  assert.ok(await run("pollFixture.click('进入项目')"));
  await wait("document.querySelector('.collab-shell')&&pollFixture.keys(12000).length===1");
  const timer=await run('pollFixture.keys(12000)[0]');
  assert.ok(await run("pollFixture.click('清单核实')"));
  await wait("document.querySelector('.art-review-heading')&&pollFixture.keys(12000).length===0");
  assert.equal(await run('pollFixture.keys(500).length'),0);
  assert.ok(await run("pollFixture.click('项目群')"));
  await wait("document.querySelector('.collab-group')&&pollFixture.keys(12000).length===1&&pollFixture.keys(4000).length===1");
  const groupTimer=await run('pollFixture.keys(12000)[0]');
  assert.notEqual(groupTimer,timer);
  await run('pollFixture.edit()');
  await wait("document.querySelector('.collab-group')");
  assert.equal(await run('pollFixture.keys(12000)[0]'),groupTimer);
  await run("pollFixture.hold('messages');pollFixture.tick(4000)");
  await wait('pollFixture.calls.messages===2');
  assert.equal(await run('pollFixture.keys(4000).length'),0);
  await run('pollFixture.active(false)');
  await wait('pollFixture.keys(12000).length===0');
  await run('pollFixture.active(true)');
  await wait('pollFixture.keys(12000).length===1');
  assert.equal(await run('pollFixture.calls.messages'),2);
  await run("pollFixture.release('messages')");
  await wait('pollFixture.calls.messages===3&&pollFixture.keys(4000).length===1');
  await run('pollFixture.hidden(true)');
  assert.equal(await run('pollFixture.keys(12000).length+pollFixture.keys(4000).length'),0);
  console.log('PASS isolated Electron polling, edit cadence, ArtReview idle, background visibility');
 }catch(error){console.error(error);process.exitCode=1;}
 finally{window?.destroy();await server?.close();app.exit(process.exitCode||0);}
});
