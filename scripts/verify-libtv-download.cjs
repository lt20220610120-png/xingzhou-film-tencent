// Run with Electron and pass the installed 1.2.0 CLI executable. All configurations and generated media here are synthetic.
const {app,BrowserWindow,nativeImage,protocol}=require('electron');
const {execFileSync,spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {downloadResult,downloadDiagnostic}=require('../electron/libtv-download.cjs');
const {LOCAL_MEDIA_PRIVILEGES,createLocalMediaHandler}=require('../electron/local-media.cjs');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-contract-electron-'));
app.setPath('userData',root);
app.setPath('sessionData',root);
app.disableHardwareAcceleration();
app.on('window-all-closed',()=>{});
protocol.registerSchemesAsPrivileged([{scheme:'xzmedia',privileges:LOCAL_MEDIA_PRIVILEGES}]);
app.whenReady().then(async()=>{
 let code=0,win;
 try{
  const exe=process.argv[2];
  assert.ok(exe&&fs.existsSync(exe),'pass the official 1.2.0 Windows executable');
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(exe)).digest('hex'),'11aab860442a7f9f8da66732c20fe5d4fddf85af1e93a047db1c2249b49fa487');
  const env={...process.env};
  for(const key of Object.keys(env))if(/^LIB(?:TV|LIB)_/i.test(key))delete env[key];
  Object.assign(env,{LIBTV_CONFIG_DIR:root,LIBTV_DISABLE_REPORT:'1',HTTPS_PROXY:'http://127.0.0.1:1',HTTP_PROXY:'http://127.0.0.1:1',NODE_USE_ENV_PROXY:'1',NO_PROXY:''});
  const options={env,cwd:root,windowsHide:true,encoding:'utf8',timeout:10000};
  assert.equal(execFileSync(exe,['--version'],options).trim(),'1.2.0');
  assert.match(execFileSync(exe,['download','--help'],options),/--watermark <true\|false>/);
  const invalid=spawnSync(exe,['download','-n','isolated-node','-p','isolated-project','--watermark','invalid'],options);
  assert.equal(invalid.status,1);assert.match(invalid.stderr,/true.*false/);
  const missing=spawnSync(exe,['download','-n','isolated-node','-p','isolated-project'],options);
  assert.equal(missing.status,1);
  assert.match(missing.stderr,/required option '--watermark/);
  for(const flag of ['true','false']){
    const valid=spawnSync(exe,['download','-n','isolated-node','-p','isolated-project','--watermark',flag,'-o',root],options);
    assert.equal(valid.status,1);
    assert.match(valid.stderr,/ECONNREFUSED 127\.0\.0\.1:1/,'a valid assertion must reach the isolated transport');
    assert.doesNotMatch(valid.stderr,/required option/);
  }
  const sourceVideo=path.join(__dirname,'../electron/fixtures/preview-seek.mp4');
  const bitmap=Buffer.alloc(8*6*4,255),png=nativeImage.createFromBitmap(bitmap,{width:8,height:6}).toPNG();
  win=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,partition:'contract-preview'}});
  win.webContents.session.protocol.handle('xzmedia',createLocalMediaHandler(()=>root));
  await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src xzmedia:; media-src xzmedia:">'));
  for(const kind of ['image','video']){
   for(const membership of ['member','free']){
    const flags=[];
    const result=await downloadResult({task:{id:kind+'-'+membership,kind,libtvIdentity:'test',libtvNodeId:'original',libtvProjectId:'canvas'},destDir:root,
      signal:new AbortController().signal,retryDelays:[1],attemptTimeout:10000,command:async args=>{
       assert.deepEqual(args.slice(0,5),['download','-n','original','-p','canvas']);
       assert.equal(args[5],'--watermark');
       flags.push(args[6]);
       if(membership==='member'&&args[6]==='true') throw downloadDiagnostic('当前账号是会员，下载物不带社区水印，与 --watermark true 不一致：请改传 --watermark false。');
       if(kind==='video')fs.copyFileSync(sourceVideo,path.join(args.at(-1),'source.mp4'));
       else fs.writeFileSync(path.join(args.at(-1),'test.png'),png);
      }});
    assert.deepEqual(flags,membership==='free'?['true']:['true','false']);
    assert.equal(Boolean(result.watermarkNotice),membership==='free');
    const url='xzmedia://local/'+encodeURIComponent(result.filePath);
    const dims=await win.webContents.executeJavaScript('new Promise((resolve,reject)=>{const e=document.createElement('+JSON.stringify(kind==='image'?'img':'video')+');e.onloadeddata=e.onload=()=>resolve([e.naturalWidth||e.videoWidth,e.naturalHeight||e.videoHeight]);e.onerror=()=>reject(Error("preview decode"));document.body.append(e);e.src='+JSON.stringify(url)+';})');
    assert.ok(dims[0]>0&&dims[1]>0);
    console.log(kind,membership,'decoded',dims.join('x'));
   }
  }
  await assert.rejects(downloadResult({task:{id:'vip-unknown',kind:'image',libtvNodeId:'original',libtvProjectId:'canvas'},destDir:root,signal:new AbortController().signal,
    retryDelays:[],attemptTimeout:10000,command:async()=>{throw downloadDiagnostic("无法确认账号会员态，已中止");}}),/会员态/);
  for(const kind of ['video','image']){
   await assert.rejects(downloadResult({task:{id:'invalid-'+kind,kind},destDir:root,signal:new AbortController().signal,retryDelays:[],attemptTimeout:12000,
     command:async args=>fs.writeFileSync(path.join(args.at(-1),kind==='video'?'result.mp4':'result.png'),'not media')}),/有效图片|可解码/);
  }
  console.log('pinned CLI missing-argument contract, simulated membership policy, decoded premium and free image/video, invalid media rejection passed. paid calls=0');
 }catch(error){console.error(error);code=1;}
 finally{if(win&&!win.isDestroyed())win.destroy();app.exit(code);}
});
