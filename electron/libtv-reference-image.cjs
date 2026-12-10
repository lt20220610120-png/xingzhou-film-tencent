const fs=require('node:fs');
const fsp=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {once}=require('node:events');
const {pipeline}=require('node:stream/promises');
const {writeJsonAtomic}=require('./atomic-json.cjs');
const {encodeReferenceJPEG}=require('./reference-image-copy.cjs');

const PNG=Buffer.from([137,80,78,71,13,10,26,10]);
const JPEG_FRAMES=new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf]);
const MAX_IMAGE_BYTES=32*1024*1024;
const COMPRESSION_THRESHOLD=4*1024*1024;
const MAX_PIXELS=20_000_000;
const MAX_METADATA_BLOCKS=32_768;
const invalidImage=()=>Object.assign(Error('LibTV 参考图片不是完整有效的图片，请重新载入原图。'),{code:'LIBTV_REFERENCE_IMAGE_INVALID'});

function reader(handle,size,signal){
 let buffer=Buffer.alloc(0),base=-1;
 return async (offset,length)=>{
  signal?.throwIfAborted();
  if(offset<0||length<1||offset+length>size)throw invalidImage();
  if(offset<base||offset+length>base+buffer.length){
   buffer=Buffer.allocUnsafe(Math.min(size-offset,Math.max(64*1024,length)));
   const {bytesRead}=await handle.read(buffer,0,buffer.length,offset);
   if(bytesRead<length)throw invalidImage();
   base=offset;buffer=buffer.subarray(0,bytesRead);
  }
  return buffer.subarray(offset-base,offset-base+length);
 };
}

async function pngMetadata(read,size){
 const header=await read(8,25);
 const width=header.readUInt32BE(8),height=header.readUInt32BE(12);
 const depth=header[16],color=header[17];
 const depths={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
 if(header.readUInt32BE(0)!==13||header.toString('ascii',4,8)!=='IHDR'||!width||!height||
   !depths[color]?.includes(depth)||header[18]!==0||header[19]!==0||header[20]>1)throw invalidImage();
 let animated=false,preserve=depth===16,hasPixels=false,indexedPalette=false;
 let offset=33;
 for(let blocks=0;offset<size&&blocks<MAX_METADATA_BLOCKS;blocks++){
  const chunk=await read(offset,8);
  const length=chunk.readUInt32BE(0),type=chunk.toString('ascii',4);
  if(!/^[A-Za-z]{4}$/.test(type)||offset+12+length>size||type==='IHDR')throw invalidImage();
  if(type==='IEND'){
   if(length||offset+12!==size||!hasPixels||(color===3&&!indexedPalette))throw invalidImage();
   return {mime:'image/png',extension:'.png',width,height,preserve:preserve||animated};
  }
  if(type==='IDAT'&&length)hasPixels=true;
  if(type==='PLTE')indexedPalette=true;
  if(type==='acTL'||type==='fdAT'||type==='fcTL')animated=true;
  if(['tRNS','eXIf','iCCP','cICP','mDCV','cLLI','cHRM','gAMA'].includes(type))preserve=true;
  offset+=12+length;
 }
 throw invalidImage();
}

async function jpegMetadata(read,size){
 const end=await read(size-2,2);
 if(end.readUInt16BE()!==0xffd9)throw invalidImage();
 let width,height,preserve=false,offset=2;
 for(let blocks=0;offset<size-2&&blocks<MAX_METADATA_BLOCKS;blocks++){
  let entry=await read(offset,2);
  if(entry[0]!==0xff)throw invalidImage();
  while(entry[1]===0xff){offset++;entry=await read(offset,2);}
  const marker=entry[1];
  if(marker===0||marker===0xd8||marker===0xd9||marker>=0xd0&&marker<=0xd7)throw invalidImage();
  const length=(await read(offset+2,2)).readUInt16BE();
  if(length<2||offset+2+length>size-2)throw invalidImage();
  if(JPEG_FRAMES.has(marker)){
   if(length<11)throw invalidImage();
   const frame=await read(offset+4,6);
   height=frame.readUInt16BE(1);width=frame.readUInt16BE(3);
   if(!width||!height||length!==8+3*frame[5])throw invalidImage();
   if(frame[0]!==8||![1,3].includes(frame[5]))preserve=true;
  }
  // Standard JFIF APP0 defines pixel density. Other application markers
  // can hold EXIF orientation, ICC, Adobe colour interpretation or XMP.
  if(marker>=0xe1&&marker<=0xef)preserve=true;
  if(marker===0xe0&&(length<7||(await read(offset+4,5)).toString('latin1')!=='JFIF\0'))preserve=true;
  if(marker===0xda){
   if(!width||!height||length<6||offset+2+length>=size-2)throw invalidImage();
   return {mime:'image/jpeg',extension:'.jpg',width,height,preserve};
  }
  offset+=2+length;
 }
 throw invalidImage();
}

async function webpChunks(read,offset,end,animationFrames){
 let picture=false,animated=false;
 for(let blocks=0;offset<end&&blocks<MAX_METADATA_BLOCKS;blocks++){
  const header=await read(offset,8);
  const type=header.toString('ascii',0,4),length=header.readUInt32LE(4);
  const body=offset+8,next=body+length+(length%2);
  if(next>end)throw invalidImage();
  if(type==='VP8 '){
   if(length<10||(await read(body+3,3)).toString('hex')!=='9d012a')throw invalidImage();
   picture=true;
  }else if(type==='VP8L'){
   if(length<5||(await read(body,1))[0]!==0x2f)throw invalidImage();
   picture=true;
  }else if(type==='ANMF'){
   if(!animationFrames||length<24||!await webpChunks(read,body+16,body+length,false))throw invalidImage();
   animated=true;
  }
  offset=next;
 }
 if(offset!==end)throw invalidImage();
 return picture||animated;
}

async function gifBlocks(read,offset,size){
 for(let blocks=0;offset<size&&blocks<MAX_METADATA_BLOCKS;blocks++){
  const length=(await read(offset,1))[0];
  offset+=1+length;
  if(!length)return offset;
 }
 throw invalidImage();
}

async function gifMetadata(read,size){
 const header=await read(0,13);
 if(!header.readUInt16LE(6)||!header.readUInt16LE(8))throw invalidImage();
 let offset=13+(header[10]&0x80?3*(2**(1+(header[10]&7))):0),hasPixels=false;
 for(let blocks=0;offset<size&&blocks<MAX_METADATA_BLOCKS;blocks++){
  const type=(await read(offset,1))[0];
  if(type===0x3b&&hasPixels&&offset+1===size)return {mime:'image/gif',extension:'.gif',preserve:true};
  if(type===0x21){
   await read(offset+1,1);
   offset=await gifBlocks(read,offset+2,size);
  }else if(type===0x2c){
   const image=await read(offset+1,9);
   if(!image.readUInt16LE(4)||!image.readUInt16LE(6))throw invalidImage();
   const start=offset+10+(image[8]&0x80?3*(2**(1+(image[8]&7))):0);
   const lzw=(await read(start,1))[0];
   if(lzw<2||lzw>8)throw invalidImage();
   offset=await gifBlocks(read,start+1,size);
   hasPixels=true;
  }else throw invalidImage();
 }
 throw invalidImage();
}

async function avifMetadata(read,size){
 let offset=0,metadata=false,picture=false;
 for(let blocks=0;offset<size&&blocks<MAX_METADATA_BLOCKS;blocks++){
  const header=await read(offset,8),type=header.toString('ascii',4);
  let length=header.readUInt32BE(0),body=offset+8;
  if(length===1){length=Number((await read(body,8)).readBigUInt64BE());body+=8;}
  else if(!length)length=size-offset;
  const end=offset+length;
  if(!Number.isSafeInteger(end)||end<body||end>size)throw invalidImage();
  if(!offset){
   if(type!=='ftyp'||end-body<8||end-body>4096||(end-body)%4)throw invalidImage();
   const brands=await read(body,end-body);
   const hasAvif=Array.from({length:brands.length/4},(_,index)=>index).some(index=>index!==1&&['avif','avis'].includes(brands.toString('ascii',index*4,index*4+4)));
   if(!hasAvif)throw invalidImage();
  }
  if(type==='meta'||type==='moov')metadata=true;
  if(type==='mdat'&&end>body)picture=true;
  offset=end;
 }
 if(offset!==size||!metadata||!picture)throw invalidImage();
 return {mime:'image/avif',extension:'.avif',preserve:true};
}

async function imageMetadata(handle,size,signal){
 if(size<13)throw invalidImage();
 const read=reader(handle,size,signal),head=await read(0,13);
 if(head.subarray(0,8).equals(PNG))return pngMetadata(read,size);
 if(head.readUInt16BE()===0xffd8)return jpegMetadata(read,size);
 if(/^GIF8[79]a$/.test(head.toString('ascii',0,6)))return gifMetadata(read,size);
 if(head.toString('ascii',0,4)==='RIFF'&&head.toString('ascii',8,12)==='WEBP'){
  if(head.readUInt32LE(4)+8!==size||!await webpChunks(read,12,size,true))throw invalidImage();
  return {mime:'image/webp',extension:'.webp',preserve:true};
 }
 if(head.toString('ascii',4,8)==='ftyp')return avifMetadata(read,size);
 throw invalidImage();
}

function createLibTVReferenceImagePreparer({nativeImage}={}){
 let decodeTail=Promise.resolve();
 const decode=async({filePath,metadata,size,signal,alwaysOriginal})=>{
  signal?.throwIfAborted();
  const data=await fsp.readFile(filePath,{signal});
  if(data.length!==size)throw invalidImage();
  let image;
  try{
   image=nativeImage.createFromBuffer(data);
   const {width,height}=image.getSize();
   if(image.isEmpty()||width!==metadata.width||height!==metadata.height)throw invalidImage();
  }catch{throw invalidImage();}
  signal?.throwIfAborted();
  if(alwaysOriginal||size<COMPRESSION_THRESHOLD)return null;
  // Layout cannot reliably identify a multi-view board. Keep original pixels
  // for all eligible images, including wide five-view character references.
  return encodeReferenceJPEG(image,metadata.mime,size,{maxEdge:Infinity,quality:92});
 };
 const decodeOne=async options=>{
  const work=decodeTail.then(()=>decode(options));
  decodeTail=work.catch(()=>{});
  if(!options.signal)return work;
  const controller=new AbortController();
  try{
   options.signal.throwIfAborted();
   const stopped=once(options.signal,'abort',{signal:controller.signal}).then(()=>options.signal.throwIfAborted());
   return await Promise.race([work,stopped]);
  }finally{controller.abort();}
 };
 return async function prepareReferenceImage({filePath,dir,alwaysOriginal=false,signal,reserveOutput}){
  signal?.throwIfAborted();
  const handle=await fsp.open(filePath,'r');
  let size,metadata;
  try{
   const stat=await handle.stat();
   if(!stat.isFile())throw invalidImage();
   size=stat.size;
   metadata=await imageMetadata(handle,size,signal);
  }finally{await handle.close();}
  const {width,height,preserve,mime,extension}=metadata;
  const canDecode=nativeImage&&!preserve&&width>0&&height>0&&width*height<=MAX_PIXELS&&size<=MAX_IMAGE_BYTES;
  const jpeg=canDecode?await decodeOne({filePath,metadata,size,signal,alwaysOriginal}):null;
  const strategy=jpeg?'jpeg-q92-native-v1':alwaysOriginal?'original-v1':'auto-original-v1';
  const suffix=path.extname(filePath).toLowerCase();
  if(!jpeg&&(suffix===extension||(mime==='image/jpeg'&&suffix==='.jpeg'))){
   signal?.throwIfAborted();
   return {filePath,mime,originalBytes:size,bytes:size,strategy};
  }
  const output=path.join(dir,'reference-'+randomUUID()+(jpeg?'.jpg':extension));
  reserveOutput?.(output,jpeg?.length??size);
  try{
   if(jpeg)await fsp.writeFile(output,jpeg,{flag:'wx',signal});
   else await pipeline(fs.createReadStream(filePath),fs.createWriteStream(output,{flags:'wx'}),{signal});
   signal?.throwIfAborted();
   const outputSize=(await fsp.stat(output)).size;
   if(outputSize!==(jpeg?.length??size))throw invalidImage();
   return {filePath:output,mime:jpeg?'image/jpeg':mime,originalBytes:size,bytes:outputSize,strategy};
  }catch(error){
   await fsp.unlink(output).catch(()=>{});
   throw error;
  }
 };
}

function createLibTVReferenceUploadPreferences(directory){
 const file=path.join(directory,'libtv-upload-preferences.json');
 let alwaysOriginal=false,saveTail=Promise.resolve();
 try{
  if(fs.statSync(file).size<=4096)alwaysOriginal=JSON.parse(fs.readFileSync(file,'utf8')).alwaysOriginal===true;
 }catch{}
 return {
  read:()=>({alwaysOriginal}),
  async save(input){
   if(typeof input?.alwaysOriginal!=='boolean')throw Object.assign(Error('LibTV 原图选项无效。'),{code:'LIBTV_UPLOAD_PREFERENCE_INVALID'});
   const next={alwaysOriginal:input.alwaysOriginal};
   const pending=saveTail.then(async()=>{
    await writeJsonAtomic(file,next);
    alwaysOriginal=next.alwaysOriginal;
    return next;
   });
   saveTail=pending.catch(()=>{});
   return pending;
  },
 };
}

module.exports={createLibTVReferenceImagePreparer,createLibTVReferenceUploadPreferences};
