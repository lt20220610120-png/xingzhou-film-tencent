const {MAX_AUDIO_BYTES,error}=require('./voice-slots.cjs');
const MAX_METADATA=2*1024*1024;
const malformed=()=>error(422,'样音格式无效、音频数据不完整或包含视频画面');

async function readVoiceObject(address,mime,fetchFn=globalThis.fetch) {
  let total, fetched=0, requests=0;
  const signal=AbortSignal.timeout(10000);
  async function read(start,length) {
    if(++requests>128||length<1||start<0||total&&start+length>total||fetched+length>MAX_METADATA)throw malformed();
    const end=start+length-1;
    const response=await fetchFn(address,{headers:{Range:'bytes='+start+'-'+end},redirect:'error',signal});
    const range=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range')||'');
    const size=Number(range?.[3]);
    if(response.status!==206||Number(range?.[1])!==start||Number(range?.[2])!==end||
      !Number.isSafeInteger(size)||size<1||size>MAX_AUDIO_BYTES||total&&size!==total||
      (response.headers.get('content-type')||'').split(';')[0]!==mime||!response.body){
      await response.body?.cancel();
      throw error(409,'样音上传结果待核对，已保留本机文件');
    }
    total=size;
    const body=response.body.getReader(), parts=[];
    let count=0;
    try{
      for(;;){
        const {value,done}=await body.read();
        if(done)break;
        count+=value.byteLength;
        if(count>length)throw malformed();
        parts.push(Buffer.from(value));
      }
      if(count!==length)throw malformed();
    }finally{await body.cancel().catch(()=>{});}
    fetched+=count;
    return Buffer.concat(parts,count);
  }
  await read(0,1);
  const header=await read(0,Math.min(total,4096));
  const ascii=(at,size)=>header.toString('ascii',at,at+size);
  async function box(offset,end) {
    if(end-offset<8)throw malformed();
    const head=await read(offset,8);
    const type=head.toString('latin1',4);
    let size=head.readUInt32BE(0),width=8;
    if(size===1){
      if(end-offset<16)throw malformed();
      size=Number((await read(offset+8,8)).readBigUInt64BE());
      width=16;
    }else if(!size){size=end-offset;}
    if(!Number.isSafeInteger(size)||size<width||size>end-offset)throw malformed();
    return {type,content:offset+width,end:offset+size};
  }
  async function boxes(start,end) {
    const rows=[];
    for(let offset=start;offset<end;){
      if(rows.length>=256)throw malformed();
      const next=await box(offset,end);
      offset=next.end;
      rows.push(next);
    }
    return rows;
  }
  async function mp4Audio() {
    const heads=await boxes(0,total);
    if(!heads.some(row=>row.type==='ftyp'&&row.end-row.content>=8)||!heads.some(row=>row.type==='mdat'&&row.end>row.content))return false;
    const movies=heads.filter(row=>row.type==='moov');
    if(movies.length!==1)return false;
    let audio=false;
    for(const track of (await boxes(movies[0].content,movies[0].end)).filter(row=>row.type==='trak')){
      const mdia=(await boxes(track.content,track.end)).find(row=>row.type==='mdia');
      if(!mdia)return false;
      const fields=await boxes(mdia.content,mdia.end);
      const handler=fields.find(row=>row.type==='hdlr');
      if(!handler||handler.end-handler.content<12)return false;
      const kind=(await read(handler.content+8,4)).toString('ascii');
      if(kind==='vide')return false;
      if(kind!=='soun')continue;
      const media=fields.find(row=>row.type==='minf');
      const table=media&&(await boxes(media.content,media.end)).find(row=>row.type==='stbl');
      const description=table&&(await boxes(table.content,table.end)).find(row=>row.type==='stsd');
      if(!description||description.end-description.content<16)return false;
      const count=(await read(description.content+4,4)).readUInt32BE();
      if(!count)return false;
      audio=true;
    }
    return audio;
  }
  async function waveAudio() {
    if(header.length<44||ascii(0,4)!=='RIFF'||ascii(8,4)!=='WAVE'||header.readUInt32LE(4)+8>total)return false;
    let format=false;
    for(let offset=12,count=0;offset+8<=total&&count<128;count++){
      const chunk=offset+8<=header.length?header.subarray(offset,offset+8):await read(offset,8);
      const tag=chunk.toString('ascii',0,4),length=chunk.readUInt32LE(4);
      offset+=8;
      if(offset+length>total)return false;
      if(tag==='fmt '&&length>=16){
        const fmt=offset+16<=header.length?header.subarray(offset,offset+16):await read(offset,16);
        format=fmt.readUInt16LE(0)>0&&fmt.readUInt16LE(2)>0&&fmt.readUInt32LE(4)>0&&fmt.readUInt16LE(12)>0;
      }
      if(tag==='data')return format&&length>0;
      offset+=length+(length&1);
    }
    return false;
  }
  async function streamAudio() {
    if(header.length<8)return false;
    let offset=0;
    if(ascii(0,3)==='ID3'){
      if(header.length<10||header.subarray(6,10).some(value=>value>127))return false;
      offset=10+header.subarray(6,10).reduce((value,next)=>value*128+next,0)+(header[5]&16?10:0);
    }
    if(total-offset<7)return false;
    const chunk=offset+7<=header.length?header.subarray(offset,offset+7):await read(offset,7);
    if(chunk[0]!==255)return false;
    if(mime==='audio/aac'){
      const length=((chunk[3]&3)<<11)|(chunk[4]<<3)|(chunk[5]>>5);
      return (chunk[1]&0xf6)===0xf0&&length>7&&offset+length<=total;
    }
    return (chunk[1]&0xe0)===0xe0&&(chunk[1]&0x18)!==8&&(chunk[1]&6)!==0&&
      (chunk[2]&0xf0)!==0&&(chunk[2]&0xf0)!==0xf0&&(chunk[2]&12)!==12;
  }
  const valid=mime==='audio/mp4'?await mp4Audio():mime==='audio/wav'?await waveAudio():
    mime==='audio/mpeg'||mime==='audio/aac'?await streamAudio():
    mime==='audio/flac'?header.length>42&&ascii(0,4)==='fLaC'&&(header[4]&0x7f)===0&&header.readUIntBE(5,3)===34:
    mime==='audio/ogg'?header.length>36&&ascii(0,4)==='OggS'&&
      /OpusHead|\x01vorbis|Speex   |\x7fFLAC/.test(header.toString('latin1',27+header[26])):false;
  if(!valid)throw malformed();
  return total;
}

module.exports={readVoiceObject};
