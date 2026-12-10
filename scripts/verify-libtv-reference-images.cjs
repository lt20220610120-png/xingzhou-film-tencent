const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {createLibTVReferenceImagePreparer}=require('../electron/libtv-reference-image.cjs');

if(!process.versions.electron){
 const result=spawnSync(require('electron'),[__filename,...process.argv.slice(2)],{stdio:'inherit',windowsHide:true,timeout:90000});
 if(result.error)console.error(result.error);
 process.exitCode=result.status??1;
}else runElectron().catch(error=>{console.error(error);process.exitCode=1;require('electron').app.exit(1);});

function drawFiveViews(){
 const board=document.createElement('canvas'),width=5000,height=800;
 board.width=width;board.height=height;
 const ctx=board.getContext('2d');
 ctx.fillStyle='#e8e7e2';ctx.fillRect(0,0,width,height);
 const ellipse=(x,y,rx,ry,colour)=>{
  ctx.fillStyle=colour;ctx.beginPath();ctx.ellipse(x,y,rx,ry,0,0,2*Math.PI);ctx.fill();
 };
 for(let view=0;view<5;view++){
  const left=1000*view,center=left+500+view*7;
  const background=ctx.createLinearGradient(left,0,left+900,800);
  background.addColorStop(0,'#acbac8');background.addColorStop(1,'#e8e7e2');
  ctx.fillStyle=background;ctx.fillRect(left+8,0,984,800);
  ctx.fillStyle='#233d53';ctx.fillRect(center-225,445,450,355);
  for(let line=0;line<80;line++){
   ctx.strokeStyle=line%3===0?'#6a889a':'#314861';ctx.lineWidth=2;
   ctx.beginPath();ctx.moveTo(center-224+line*5,452);ctx.lineTo(center-208+line*5,800);ctx.stroke();
  }
  for(let line=0;line<16;line++){
   ctx.beginPath();ctx.moveTo(center-218,465+line*20);ctx.lineTo(center+218,487+line*20);ctx.stroke();
  }
  ellipse(center,288,127,144,'#251f23');
  ellipse(center,302,115,125,['#bb8d72','#c99778','#d1a88d','#bc8b6b','#d3a186'][view]);
  for(const eye of [-45,45]){
   ellipse(center+eye,286,23,13,'#f6e5dc');ellipse(center+eye+view-2,287,11,12,'#403235');
   ellipse(center+eye+view-2,286,5,8,'#24212b');
   ctx.strokeStyle='#3b2825';ctx.lineWidth=4;
   ctx.beginPath();ctx.moveTo(center+eye-23,260);ctx.quadraticCurveTo(center+eye,254,center+eye+22,263);ctx.stroke();
  }
  ellipse(center+view,333,12,18,'#a77061');ellipse(center+view,374,30,8,'#8e4a4a');
  for(let seam=0;seam<4;seam++){
   ctx.strokeStyle='#b3a89f';ctx.lineWidth=2;
   ctx.beginPath();ctx.moveTo(center-120+seam*3,480);ctx.lineTo(center-80+seam*3,800);ctx.stroke();
  }
 }
 const raster=ctx.getImageData(0,0,width,height);
 let noise=0x241;
 for(let offset=0;offset<raster.data.length;offset+=4){
  noise=(Math.imul(noise,1664525)+1013904223)>>>0;
  const grain=((noise>>>24)&15)-7;
  for(let channel=0;channel<3;channel++)raster.data[offset+channel]+=grain;
 }
 ctx.putImageData(raster,0,0);
 return board.toDataURL('image/png').split(',')[1];
}

function validationCrops(original,compact,nativeImage){
 const tileWidth=168,tileHeight=115,gap=4,columns=5,rows=4;
 const width=columns*tileWidth+(columns+1)*gap,height=rows*tileHeight+(rows+1)*gap;
 const comparison=Buffer.alloc(width*height*4,255),scores=[];
 for(let index=0;index<columns;index++){
  const x=index*1000+500+index*7;
  for(let area=0;area<2;area++){
   const crop={x:x-Math.floor(tileWidth/2),y:area===0?250:510,width:tileWidth,height:tileHeight};
   const source=original.crop(crop).toBitmap(),output=compact.crop(crop).toBitmap();
   let error=0;
   for(let offset=0;offset<source.length;offset+=4){
    const difference=(source[offset]-output[offset])*0.114+(source[offset+1]-output[offset+1])*0.587+(source[offset+2]-output[offset+2])*0.299;
    error+=difference*difference;
   }
   const psnr=10*Math.log10((255*255)/(error/(tileWidth*tileHeight)));
   scores.push(Number(psnr.toFixed(2)));
   for(const [position,bitmap] of [source,output].entries()){
    const targetX=gap+index*(gap+tileWidth),targetY=gap+(2*area+position)*(gap+tileHeight);
    for(let line=0;line<tileHeight;line++){
     const offset=(line*tileWidth)*4;
     bitmap.copy(comparison,((targetY+line)*width+targetX)*4,offset,offset+tileWidth*4);
    }
   }
  }
 }
 return {scores,comparison:nativeImage.createFromBitmap(comparison,{width,height}).toPNG()};
}

async function runElectron(){
 const {app,BrowserWindow,nativeImage}=require('electron');
 const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-reference-image-qa-'));
 const profile=path.join(temporary,'profile');
 app.setPath('userData',profile);app.setPath('sessionData',profile);app.disableHardwareAcceleration();
 app.on('window-all-closed',()=>{});
 let window,exit=0;
 const started=Date.now();
 try{
  await app.whenReady();
  window=new BrowserWindow({show:false,width:1,height:1,webPreferences:{sandbox:true,contextIsolation:true,offscreen:true}});
  window.webContents.session.webRequest.onBeforeRequest({urls:['https://*/*','http://*/*']},(_,done)=>done({cancel:true}));
  await window.loadURL('data:text/html,<meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="default-src %27none%27">');
  const png=Buffer.from(await window.webContents.executeJavaScript('('+drawFiveViews.toString()+')()'),'base64');
  assert.ok(png.length>=4*1024*1024,'synthetic panel must exercise compression threshold');
  const inputDir=path.join(temporary,'source'),uploadDir=path.join(temporary,'outbound');
  await fsp.mkdir(inputDir);await fsp.mkdir(uploadDir);
  const sourcePath=path.join(inputDir,'five-views.png');
  await fsp.writeFile(sourcePath,png);
  const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
  const prepare=createLibTVReferenceImagePreparer({nativeImage});
  const result=await prepare({filePath:sourcePath,dir:uploadDir});
  assert.equal(result.strategy,'jpeg-q92-native-v1');
  assert.ok(result.bytes<=0.8*png.length);
  const jpeg=await fsp.readFile(result.filePath),originalImage=nativeImage.createFromBuffer(png),preparedImage=nativeImage.createFromBuffer(jpeg);
  assert.deepEqual(preparedImage.getSize(),originalImage.getSize());
  const {scores,comparison}=validationCrops(originalImage,preparedImage,nativeImage);
  assert.ok(scores.every(value=>value>=33),'luminosity PSNR of face and cloth crops: '+JSON.stringify(scores));
  const comparisonPath=process.argv[2]&&path.resolve(process.argv[2]);
  if(comparisonPath)await fsp.writeFile(comparisonPath,comparison);
  const wrong=path.join(inputDir,'supplied-as-png.png');
  await fsp.writeFile(wrong,jpeg);
  const correctlySuffixed=await prepare({filePath:wrong,dir:uploadDir,alwaysOriginal:true});
  assert.equal(path.extname(correctlySuffixed.filePath),'.jpg');
  assert.equal(correctlySuffixed.mime,'image/jpeg');
  assert.equal(digest(await fsp.readFile(correctlySuffixed.filePath)),digest(jpeg));
  const preferencePreserves=await prepare({filePath:sourcePath,dir:uploadDir,alwaysOriginal:true});
  assert.equal(preferencePreserves.strategy,'original-v1');
  assert.equal(preferencePreserves.filePath,sourcePath);
  assert.equal(digest(await fsp.readFile(sourcePath)),digest(png),'source file hash must remain unchanged');
  console.log(JSON.stringify({referenceImagePixels:preparedImage.getSize(),originalBytes:png.length,outboundBytes:result.bytes,minimumCropLumaPsnrDb:Math.min(...scores),cropLumaPsnrDb:scores,formatsVerified:true,realPaidCalls:0,elapsed:Date.now()-started}));
 }catch(error){
  console.error(error);
  exit=1;
 }finally{
  window?.destroy();
  const root=path.resolve(os.tmpdir()),abs=path.resolve(temporary);
  if(path.dirname(abs)===root&&path.basename(abs).startsWith('xz-libtv-reference-image-qa-')){
   await fsp.rm(abs,{recursive:true,force:true,maxRetries:5,retryDelay:120}).catch(()=>{});
  }
 }
 app.exit(exit);
}
