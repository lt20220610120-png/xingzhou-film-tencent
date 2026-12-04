const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {Transform} = require('node:stream');
const {pipeline} = require('node:stream/promises');
const {setTimeout: wait} = require('node:timers/promises');
const {containedDirectory} = require('./workspace-file.cjs');
const {validateGeneratedImage} = require('./generated-image.cjs');
const {failure,codeFromCLI} = require('./libtv-network-error.cjs');

const sortNames = new Intl.Collator('en', {numeric:true, sensitivity:'variant'});
const pending = message => Object.assign(Error(message), {code:'LIBTV_RESULT_PENDING'});
const policyChanged = (message, watermark) => Object.assign(Error(message), {code:'LIBTV_WATERMARK_MISMATCH', watermark});
const memberMessage = '当前账号是会员，下载物不带社区水印，与 --watermark true 不一致：请改传 --watermark false。';
const freeMessage = '当前账号不是会员，下载物会带社区水印，与 --watermark false 不一致：请改传 --watermark true，或开通会员后重试。';
function downloadDiagnostic(stderr) {
  const lines = String(stderr).split(/\r?\n/).map(s=>s.trim());
  // A server-declared mismatch is the only reason to change the assertion.
  if (lines.includes(memberMessage)) return policyChanged(memberMessage, false);
  if (lines.includes(freeMessage)) return policyChanged(freeMessage, true);
  const resourceStatus=/下载失败 HTTP (404|409|425)\b/i.exec(stderr);
  if(resourceStatus)return pending('LibTV 下载地址暂不可用（HTTP '+resourceStatus[1]+'）');
  if (lines.some(s=>s.startsWith('无法确认账号会员态')||s.startsWith('读取会员态失败'))) {
    const networkCode=codeFromCLI(stderr);
    const code=networkCode||/\bcode\s+(-?\d+)\b/.exec(stderr)?.[0];
    const message='LibTV 无法确认账号会员态，官方连接器已中止下载'+(code?'（'+code+'）':'')+'，请稍后重试';
    if(networkCode){
      const network=failure(networkCode);
      if(network.retryable)return Object.assign(network,{membershipCheck:true,message});
    }
    return Error(message);
  }
  if (lines.some(s=>s.includes('没有可下载的资源')||s.includes('可下载条目数为 0')||s.includes('水印接口未返回可下载地址'))) {
    return pending(lines.some(s=>s.includes('水印接口'))?'LibTV 水印接口尚未返回可下载地址':'LibTV 原节点尚无可下载的资源');
  }
  if (lines.some(s=>s.includes('required option')&&s.includes('--watermark'))) return Error('LibTV 下载缺少必填参数 --watermark');
  if (lines.some(s=>s.includes('画布中不存在节点')||s.includes('未找到节点'))) return Error('LibTV 原画布中未找到此节点');
  return null;
}
async function downloadFiles(dir,kind,signal) {
  const media = kind==='image'?/\.(?:png|jpe?g|webp|gif|avif)$/i:/\.(?:mp4|mov|webm)$/i;
  const entries = await fs.promises.readdir(dir,{withFileTypes:true});
  const files = entries.filter(e=>e.isFile()&&media.test(e.name)).map(e=>path.join(dir,e.name));
  let bytes=0;
  for (const archive of entries.filter(e=>e.isFile()&&/\.zip$/i.test(e.name)).sort((a,b)=>sortNames.compare(a.name,b.name))) {
    const zipFile = path.join(dir,archive.name);
    if ((await fs.promises.stat(zipFile)).size>1024**3) throw Error('LibTV 下载压缩包超过大小限制');
    const zip = await require('jszip').loadAsync(await fs.promises.readFile(zipFile,{signal}));
    const ordered = Object.values(zip.files).filter(e=>!e.dir&&media.test(e.name))
      .sort((a,b)=>sortNames.compare(a.name,b.name)||a.name.localeCompare(b.name,'en'));
    for (const entry of ordered) {
      if (/(?:^|[\\/])\.\.(?:[\\/]|$)|^[\\/]|:/.test(entry.unsafeOriginalName||entry.name)) continue;
      if (files.length>=128) throw Error('LibTV 结果文件数量超限');
      const target=path.join(dir,'extracted-'+String(files.length+1).padStart(3,'0')+path.extname(entry.name).toLowerCase());
      await pipeline(entry.nodeStream(),new Transform({transform(chunk,encoding,callback){
        bytes+=chunk.length;
        callback(bytes>1024**3?Error('LibTV 结果解压大小超限'):null,chunk);
      }}),fs.createWriteStream(target,{flags:'wx'}),{signal});
      files.push(target);
    }
    await fs.promises.unlink(zipFile);
  }
  if (!files.length) throw pending('LibTV 原节点尚无可下载的有效媒体');
  return files.sort((a,b)=>sortNames.compare(a,b)||a.localeCompare(b,'en'));
}
async function validateMedia(file,kind,signal) {
  if (kind==='image') {
    if ((await fs.promises.stat(file)).size>128*1024*1024) throw Error('LibTV 图片超过大小限制');
    const mime=await validateGeneratedImage(await fs.promises.readFile(file,{signal}));
    return mime==='image/jpeg'?'.jpg':'.'+mime.split('/')[1];
  }
  const {createJianyingMediaProbe}=require('./jianying-media-probe.cjs');
  const probe=await createJianyingMediaProbe({BrowserWindow:require('electron').BrowserWindow,dataDir:path.dirname(file)});
  try {
    const metadata=await probe.read(file,'video',{decodeFrame:true});
    if (!metadata?.width||!metadata?.height||!(metadata.duration>0)) throw Error('LibTV 视频没有可解码的画面或有效时长');
    return path.extname(file).toLowerCase();
  } finally { probe.close(); }
}
async function downloadResult({task,destDir,signal,command,retryDelays,attemptTimeout,recheck,preferredWatermark=true,onWatermarkConfirmed,validate=validateMedia}) {
  const dir=await containedDirectory(destDir,['libtv-'+task.id]);
  const key=createHash('sha256').update(JSON.stringify([task.id,task.libtvIdentity,task.libtvProjectId,task.libtvNodeId])).digest('hex');
  let watermark=preferredWatermark,negotiated=false,attempt=0,retryRoute;
  while (true) {
    signal.throwIfAborted();
    const stage=await fs.promises.mkdtemp(path.join(dir,'receipt-'));
    let keep=false;
    const deadline=AbortSignal.timeout(attemptTimeout);
    const budget=AbortSignal.any([signal,deadline]);
    try {
      await command(['download','-n',task.libtvNodeId,'-p',task.libtvProjectId,'--watermark',String(watermark),'-o',stage],
        {signal:budget,attemptDeadline:deadline,retryRoute});
      const outputs=await downloadFiles(stage,task.kind,budget);
      const formats=[];
      for(const file of outputs) formats.push(await validate(file,task.kind,budget));
      const files=[];
      for(const [i,output] of outputs.entries()) {
        budget.throwIfAborted();
        const result=path.join(stage,'libtv-'+key+'-'+String(i+1).padStart(3,'0')+formats[i]);
        await fs.promises.rename(output,result);
        files.push(result);
      }
      keep=true;
      onWatermarkConfirmed?.(watermark);
      return {filePath:files[0],files,watermarkNotice:watermark?'当前账号为非会员，已按 LibTV 规则下载带水印结果':''};
    } catch(reason) {
      signal.throwIfAborted();
      const error=deadline.aborted?failure('ETIMEDOUT'):reason;
      if(error.code==='LIBTV_WATERMARK_MISMATCH'&&!negotiated&&error.watermark!==watermark) {
        negotiated=true;
        watermark=error.watermark;
        continue;
      }
      if(!(error.retryable||error.code==='LIBTV_RESULT_PENDING')||attempt>=retryDelays.length) throw error;
      retryRoute=error.routeHint;
    } finally {
      if(!keep) await fs.promises.rm(stage,{recursive:true,force:true});
    }
    await wait(retryDelays[attempt++],undefined,{signal});
    if(recheck){
      try{await recheck();}catch(error){signal.throwIfAborted();if(!error.retryable)throw error;}
    }
  }
}
module.exports={downloadResult,downloadDiagnostic};
