const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const zlib=require('node:zlib');
const {createLibTVReferenceImagePreparer,createLibTVReferenceUploadPreferences}=require('./libtv-reference-image.cjs');

const pngMagic=Buffer.from([137,80,78,71,13,10,26,10]);
function chunk(type,body){
 const data=Buffer.concat([Buffer.from(type),body]);
 const framed=Buffer.alloc(data.length+8);
 framed.writeUInt32BE(body.length);
 data.copy(framed,4);
 framed.writeUInt32BE(zlib.crc32(data),data.length+4);
 return framed;
}
function png({width=2,height=2,color=2,extra=[]}={}){
 const head=Buffer.alloc(13);
 head.writeUInt32BE(width);head.writeUInt32BE(height,4);
 head[8]=8;head[9]=color;
 const rows=Buffer.alloc(height*(1+width*(color===6?4:3)));
 const image=zlib.deflateSync(rows,{level:0});
 return Buffer.concat([pngMagic,chunk('IHDR',head),...extra,chunk('IDAT',image),chunk('IEND',Buffer.alloc(0))]);
}
function jpeg(extra=[]){
 return Buffer.concat([
  Buffer.from([255,216]),...extra,
  Buffer.from([255,192,0,17,8,0,2,0,2,3,1,17,0,2,17,0,3,17,0]),
  Buffer.from([255,218,0,12,3,1,0,2,0,3,0,0,63,0,35,4,255,217]),
 ]);
}
const tinyGif=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
const webp=Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEALmk0mk0iIiIiIgBoSygABc6zbAAA','base64');

async function fixture(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'xz-libtv-reference-image-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const save=async(name,buffer)=>{
  const filePath=path.join(dir,name);
  await fs.writeFile(filePath,buffer);
  return filePath;
 };
 return {dir,save};
}
function fakeDecoder({width=2,height=2,alpha=255,jpegResult=jpeg()}={}){
 const calls=[];
 return {calls,nativeImage:{createFromBuffer(bytes){
  calls.push(['decode',bytes.length]);
  return {isEmpty:()=>false,getSize:()=>({width,height}),getBitmap:()=>Buffer.from([1,2,3,alpha]),
   toJPEG:quality=>{calls.push(['quality',quality]);return jpegResult;},
   resize:()=>assert.fail('five-view images must keep original size')};
 }}};
}

test('high-fidelity conversion keeps wide original pixels, uses quality 92, and never modifies the source',async t=>{
 const {dir,save}=await fixture(t);
 const width=4800,height=350,bytes=png({width,height});
 const filePath=await save('five-views.png',bytes);
 const decoder=fakeDecoder({width,height});
 const prepare=createLibTVReferenceImagePreparer(decoder);
 const compact=await prepare({filePath,dir});
 assert.equal(compact.strategy,'jpeg-q92-native-v1');
 assert.equal(compact.originalBytes,bytes.length);
 assert.equal(compact.bytes,jpeg().length);
 assert.equal(compact.mime,'image/jpeg');
 assert.equal(path.extname(compact.filePath),'.jpg');
 assert.deepEqual(decoder.calls,[['decode',bytes.length],['quality',92]]);
 assert.deepEqual(await fs.readFile(filePath),bytes);
 const original=await prepare({filePath,dir,alwaysOriginal:true});
 assert.equal(original.filePath,filePath);
 assert.equal(original.bytes,bytes.length);
 assert.equal(original.strategy,'original-v1');
 assert.deepEqual(await fs.readFile(original.filePath),bytes);
});

test('small, transparent, animated and orientation/colour-sensitive images retain their original encoding',async t=>{
 const {dir,save}=await fixture(t),width=4000,height=300;
 const small=png();
 const cases=[
  ['small.png',small,{},true],
  ['transparent.png',png({width,height,color:6}),{width,height,alpha:80},true],
  ['animated.png',png({width,height,color:6,extra:[chunk('acTL',Buffer.from([0,0,0,1,0,0,0,0]))]}),{width,height},false],
  ['profile.png',png({width:5000,height:310,extra:[chunk('iCCP',Buffer.from('preserve profile'))]}),{width:5000,height:310},false],
  ['clip.gif',tinyGif,{},false],
 ];
 for(const [name,source,decode,canDecode] of cases){
  const filePath=await save(name,source);
  const decoder=fakeDecoder(decode);
  const result=await createLibTVReferenceImagePreparer(decoder)({filePath,dir});
  assert.equal(result.strategy,'auto-original-v1');
  assert.equal(result.filePath,filePath);
  assert.deepEqual(await fs.readFile(result.filePath),source);
  assert.ok(decoder.calls.every(([operation])=>operation!=='quality'));
  if(!canDecode)assert.deepEqual(decoder.calls,[]);
 }
});

test('jpeg with the wrong extension receives a disposable correctly typed path and invalid bodies are rejected',async t=>{
 const {dir,save}=await fixture(t);
 const source=jpeg();
 const prepare=createLibTVReferenceImagePreparer(fakeDecoder());
 const wrong=await save('collaborator.png',source);
 await assert.rejects(prepare({filePath:wrong,dir,alwaysOriginal:true,reserveOutput(output,bytes){
  assert.equal(path.extname(output),'.jpg');assert.equal(bytes,source.length);
  throw Error('fixture rejects temporary storage budget');
 }}),/temporary storage budget/);
 assert.deepEqual(await fs.readdir(dir),['collaborator.png']);
 const ready=await prepare({filePath:wrong,dir,alwaysOriginal:true});
 assert.equal(ready.mime,'image/jpeg');
 assert.equal(path.extname(ready.filePath),'.jpg');
 assert.notEqual(ready.filePath,wrong);
 assert.deepEqual(await fs.readFile(ready.filePath),source);
 assert.deepEqual(await fs.readFile(wrong),source);
 for(const input of [Buffer.from('<html>403 HTML</html>'),source.subarray(0,-2),png().subarray(0,-6),tinyGif.subarray(0,-1),webp.subarray(0,20)]){
  const filePath=await save('wrong.png',input);
  await assert.rejects(prepare({filePath,dir}),{code:'LIBTV_REFERENCE_IMAGE_INVALID'});
 }
});

test('pixel budget and insufficient saving retain original before writing a derived file',async t=>{
 const {dir,save}=await fixture(t);
 const oversizedHeader=png({width:7000,height:3400});
 const huge=await save('huge.png',oversizedHeader);
 const decoder=fakeDecoder();
 const prepare=createLibTVReferenceImagePreparer(decoder);
 assert.equal((await prepare({filePath:huge,dir})).strategy,'auto-original-v1');
 assert.deepEqual(decoder.calls,[]);
 const original=png({width:4700,height:340});
 const filePath=await save('wide.png',original);
 const marginal=fakeDecoder({width:4700,height:340,jpegResult:original.subarray(0,Math.floor(original.length*0.85))});
 assert.equal((await createLibTVReferenceImagePreparer(marginal)({filePath,dir})).filePath,filePath);
 assert.equal(marginal.calls.at(-1)[1],92);
});

test('the independent preference snapshots a plain on/off value and survives reload',async t=>{
 const {dir}=await fixture(t);
 const prefs=createLibTVReferenceUploadPreferences(dir);
 const initial=prefs.read();
 assert.deepEqual(initial,{alwaysOriginal:false});
 assert.deepEqual(await prefs.save({alwaysOriginal:true}),{alwaysOriginal:true});
 assert.deepEqual(initial,{alwaysOriginal:false});
 assert.deepEqual(createLibTVReferenceUploadPreferences(dir).read(),{alwaysOriginal:true});
 await assert.rejects(prefs.save({alwaysOriginal:'true'}),{code:'LIBTV_UPLOAD_PREFERENCE_INVALID'});
 assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir,'libtv-upload-preferences.json'),'utf8')),{alwaysOriginal:true});
});
