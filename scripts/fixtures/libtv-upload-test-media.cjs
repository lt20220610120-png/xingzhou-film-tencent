const fs=require('node:fs');
const path=require('node:path');
const zlib=require('node:zlib');

function pngChunk(type,bytes){
 const name=Buffer.from(type,'ascii');
 const framed=Buffer.alloc(12+bytes.length);
 framed.writeUInt32BE(bytes.length);
 name.copy(framed,4);
 bytes.copy(framed,8);
 framed.writeUInt32BE(zlib.crc32(Buffer.concat([name,bytes])),8+bytes.length);
 return framed;
}

function writeSyntheticPNG(filePath,seed){
 const header=Buffer.alloc(13);
 header.writeUInt32BE(1,0);
 header.writeUInt32BE(1,4);
 header[8]=8;header[9]=2;
 fs.writeFileSync(filePath,Buffer.concat([
  Buffer.from('89504e470d0a1a0a','hex'),pngChunk('IHDR',header),
  pngChunk('IDAT',zlib.deflateSync(Buffer.from([0,seed&255,(seed*29)&255,(seed*57)&255]))),
  pngChunk('IEND',Buffer.alloc(0)),
 ]));
 return filePath;
}

function writeSyntheticWAV(filePath,seed){
 const wav=Buffer.alloc(48);
 wav.write('RIFF',0);
 wav.writeUInt32LE(wav.length-8,4);
 wav.write('WAVEfmt ',8);
 wav.writeUInt32LE(16,16);
 wav.writeUInt16LE(1,20);
 wav.writeUInt16LE(1,22);
 wav.writeUInt32LE(8_000,24);
 wav.writeUInt32LE(16_000,28);
 wav.writeUInt16LE(2,32);
 wav.writeUInt16LE(16,34);
 wav.write('data',36);
 wav.writeUInt32LE(4,40);
 wav.writeInt16LE(seed,44);
 wav.writeInt16LE(-seed,46);
 fs.writeFileSync(filePath,wav);
 return filePath;
}

function controlledUploadClock(){
 let time=0,id=0;
 const timers=new Map();
 return {
  now:()=>time,
  setTimer(callback,delay){const token=++id;timers.set(token,{at:time+delay,callback});return token;},
  clearTimer:token=>timers.delete(token),
  random:()=>0.5,
  async advance(milliseconds){
   const target=time+milliseconds;
   for(;;){
    const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
    if(!next||next[1].at>target)break;
    const [token,timer]=next;
    time=timer.at;
    timers.delete(token);
    timer.callback();
    await new Promise(resolve=>setImmediate(resolve));
   }
   time=target;
  },
 };
}

module.exports={writeSyntheticPNG,writeSyntheticWAV,controlledUploadClock};
