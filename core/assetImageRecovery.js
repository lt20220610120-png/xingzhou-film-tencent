import {assetSkipsReferenceImage} from './assetReferencePolicy.js';

const key = (projectId, assetId, accountId) => `xz-asset-image-recovery:${accountId?encodeURIComponent(accountId)+':':''}${projectId}:${assetId}`;
const memory = new Map();
const preferenceReads = new WeakMap();
function remember(projectId, assetId, value, accountId) {
  const id = key(projectId, assetId,accountId); memory.set(id, value);
  try { localStorage.setItem(id, JSON.stringify(value)); } catch {}
}
export function readAssetImageRecovery(projectId, assetId,accountId) {
  const id = key(projectId, assetId,accountId);
  if (memory.has(id)) return memory.get(id);
  try { return JSON.parse(localStorage.getItem(id) || 'null'); } catch { return null; }
}
export function clearAssetImageRecovery(projectId, assetId,accountId) {
  const id=key(projectId,assetId,accountId);
  memory.delete(id);
  try { localStorage.removeItem(id); } catch {}
}
export function assetImageChannel(profile) {
  if (!profile) return undefined;
  const provider=profile.provider || (profile.protocol==='codexLocal'?'codexLocal':undefined);
  if (!provider && !(profile.profileId || profile.id)) return undefined;
  return {provider,profileId:profile.profileId||profile.id,libtvSlotId:profile.libtvSlotId,libtvIdentity:profile.libtvIdentity};
}
export function matchingAssetImageRecovery(receipt, profile) {
  const provider=receipt?.provider||(['libtv','fnko'].includes(receipt?.reason)?receipt.reason:undefined);
  const previous=receipt?.channel || (provider ? {provider} : null);
  const next=assetImageChannel(profile);
  if (!previous || !next) return receipt;
  return ['provider','profileId','libtvSlotId','libtvIdentity'].some(key=>previous[key]&&next[key]&&previous[key]!==next[key]) ? null : receipt;
}
const noticeAsset = assetId => assetId + ':libtv-notice';
export const readAssetImageNotice = (projectId,assetId,accountId) => readAssetImageRecovery(projectId,noticeAsset(assetId),accountId);
export const clearAssetImageNotice = (projectId,assetId,accountId) => clearAssetImageRecovery(projectId,noticeAsset(assetId),accountId);
function officialCanvas(value) {
  try {
    const url=new URL(value),id=url.searchParams.get('projectId');
    if(url.origin==='https://www.liblib.tv' && !url.username && !url.password && url.pathname==='/canvas' && /^[a-zA-Z0-9_-]{1,256}$/.test(id||'')) return url.origin+'/canvas?projectId='+encodeURIComponent(id);
  } catch {}
}
export async function inspectAssetReceipt(api,projectId,assetId,accountId,taskId,{live=false}={}) {
  const read=()=>readAssetImageRecovery(projectId,assetId,accountId);
  if(!taskId||read()?.taskId!==taskId)return false;
  let info;
  try { info=await api.generationRefresh({id:taskId,projectId,assetId,...(live?{assetRecovery:true}:{inspectOnly:true})}); }
  catch(error) {
    const current=read();
    if(current?.taskId!==taskId||current.filePath)return false;
    remember(projectId,assetId,{...current,lastError:error.message},accountId);
    return true;
  }
  if(live)return !!reconcileLibTVAssetReceipt(info||{},accountId);
  const current=read();
  if(!info||current?.taskId!==taskId||current.filePath)return false;
  remember(projectId,assetId,{...current,channel:assetImageChannel({...info,id:undefined})||current.channel,provider:info.provider||current.provider,libtvCanvasUrl:officialCanvas(info.libtvCanvasUrl)||current.libtvCanvasUrl,remoteStatus:info.remoteStatus,libtvIdleVerified:info.libtvIdleVerified,lastError:info.warning||current.lastError},accountId);
  return true;
}
export async function inspectBatchImageReceipts(api,projectId,assets,accountId,profile) {
  for (let index=0;index<assets.length;index+=12) {
    await Promise.all(assets.slice(index,index+12).map(asset=>{
      const receipt=readAssetImageRecovery(projectId,asset.id,accountId);
      if (!receipt?.taskId || !matchingAssetImageRecovery(receipt,profile) ||
          receipt.channel?.profileId && (profile?.provider!=='libtv'||receipt.channel.libtvIdentity)) return;
      return inspectAssetReceipt(api,projectId,asset.id,accountId,receipt.taskId);
    }));
  }
}
export function reconcileLibTVAssetReceipt(job,accountId){
 const {projectId,assetId,id}=job;
 if(job.provider!=='libtv'||!projectId||!assetId||String(job.referenceAccountId)!==String(accountId))return null;
 const receipt=readAssetImageRecovery(projectId,assetId,accountId);
 if(receipt?.taskId!==id)return null;
 if(job.status==='failed'){
  remember(projectId,noticeAsset(assetId),{message:job.error,failed:true,libtvCanvasUrl:officialCanvas(job.libtvCanvasUrl)},accountId);
  clearAssetImageRecovery(projectId,assetId,accountId);
  return {failed:true};
 }
 const updated={...receipt,provider:'libtv',remoteStatus:job.remoteStatus,libtvIdleVerified:job.libtvIdleVerified,progress:job.libtvProgress,
  libtvCanvasUrl:officialCanvas(job.libtvCanvasUrl)||receipt.libtvCanvasUrl,lastError:job.warning||job.error||'',
  ...(job.status==='success'&&job.filePath?{filePath:job.filePath}:{})};
 remember(projectId,assetId,updated,accountId);
 if(job.watermarkNotice)remember(projectId,noticeAsset(assetId),{message:job.watermarkNotice,provider:'libtv'},accountId);
 return updated;
}
export function recordAssetSaveFailure(projectId,assetId,accountId,error) {
  const current=readAssetImageRecovery(projectId,assetId,accountId);
  if(current?.provider==='libtv' && current.filePath) remember(projectId,assetId,{...current,lastError:error.message},accountId);
}
export function assetImageRecoverySummary(pending) {
  if(pending?.lastError)return pending.lastError;
  if(pending?.filePath)return '原图已取回，等待保存到项目。';
  if(pending?.remoteStatus==='queued')return '原节点已在官网排队。';
  if(pending?.remoteStatus==='running')return '原节点已在官网生成。';
  if(pending?.taskId)return '已有生成任务，继续查询原任务不会重复提交。';
  const status=pending?.httpStatus?`（HTTP ${pending.httpStatus}）`:'';
  if(pending?.reason==='upstream'||pending?.reason==='expired')return `上游结果地址下载失败${status}，请重试或打开地址核对。`;
  if(pending?.reason==='invalid')return '返回内容不是有效图片，尚未确认生成了可显示的图片。';
  if(pending?.imageVerified)return '图片数据已验证，本地保存尚未完成。';
  if(pending?.reason==='network')return '原结果尚未取回，请检查网络或系统代理后重试。';
  return '已保留接口返回的结果，尚未取回有效图片。';
}
async function verifyBatchAssetPreference(api, projectId, assetId, accountId) {
  let projects = preferenceReads.get(api);
  if (!projects) { projects = new Map(); preferenceReads.set(api, projects); }
  const scope=JSON.stringify([accountId,projectId]);
  if (!projects.has(scope)) {
    const read = Promise.resolve().then(() => api.collabListAssets({projectId})).finally(() => projects.delete(scope));
    projects.set(scope, read);
  }
  const assets = await projects.get(scope).catch(() => null);
  const asset = Array.isArray(assets) && assets.find(row => row.id === assetId);
  if (!asset) throw Object.assign(new Error('无法核对资产最新的参考图状态，未提交生图。'), {code:'ASSET_REFERENCE_IMAGE_UNVERIFIED'});
  if (assetSkipsReferenceImage(asset)) throw Object.assign(new Error('已标记无需参考图，已跳过生图。'), {code:'ASSET_REFERENCE_IMAGE_EXEMPT'});
}

export async function requestAssetImage(api, projectId, assetId, payload, {recoveryOnly=false,respectReferencePreference=false,beforeDispatch,accountId,batchChannel=false,startOriginal=false,profiles=[]}={}) {
  const stored = readAssetImageRecovery(projectId, assetId,accountId);
  const pending = batchChannel&&!recoveryOnly ? matchingAssetImageRecovery(stored,payload) : stored;
  // Recovery tools must never fall through to a paid generation, even if a
  // receipt was cleared after the list was planned.
  const legacy=accountId&&!pending?readAssetImageRecovery(projectId,assetId):null;
  if (legacy?.taskId && recoveryOnly) return queryStoredTask(legacy,true);
  if(recoveryOnly&&!pending?.filePath&&!pending?.taskId&&!pending?.receiptId)throw new Error('没有待恢复的旧结果，已跳过；未提交新的生图请求。');
  if (pending?.filePath) return pending;
  if (pending?.reason==='expired') throw new Error('服务商结果链接已不可用，请找回原图后上传，或明确放弃旧结果后重新生图。');
  let result;
  if (pending?.taskId) return queryStoredTask(pending,false);
  else if (pending?.receiptId) result = await api.mediaRetryImageDownload({receiptId:pending.receiptId,projectId,assetId});
  else {
    if(accountId&&readAssetImageRecovery(projectId,assetId))throw Error('此资产有旧版未确认的图片任务，请先核对生成历史，未提交新的生图请求。');
    if (respectReferencePreference) await verifyBatchAssetPreference(api,projectId,assetId,accountId);
    beforeDispatch?.();
    if(stored&&!pending)clearAssetImageRecovery(projectId,assetId,accountId);
    clearAssetImageNotice(projectId,assetId,accountId);
    result = await api.mediaGenerateImage({...payload,projectId,assetId});
  }
  return handleResult(result,pending);
  async function queryStoredTask(receipt,unowned) {
    let refreshed;
    try {
      const channel=receipt.channel;
      const credentials=channel?.profileId
        ? profiles.find(profile=>profile.id===channel.profileId)||(!payload.profileId||payload.profileId===channel.profileId?payload:{})
        : payload;
      const libtv=receipt.provider==='libtv'||channel?.provider==='libtv'||receipt.reason==='libtv';
      refreshed=await api.generationRefresh({id:receipt.taskId,...(!libtv?{endpoint:credentials.endpoint,apiKey:credentials.apiKey}:{}),
        ...(startOriginal&&libtv?{startOriginal:true}:{}),
        ...(unowned||receipt.reason==='libtv'||receipt.reason==='generation'||receipt.provider==='libtv'?{projectId,assetId,assetRecovery:true}:{}),
        ...(unowned?{claimLegacy:true}:{})});
    } catch(error) {
      if(!unowned)remember(projectId,assetId,{...receipt,lastError:error.message},accountId);
      throw error;
    }
    if(unowned) {
      if(refreshed?.provider!=='libtv'||refreshed.referenceAccountId!==accountId)throw Error('原任务归属未确认，请核对生成历史');
      remember(projectId,assetId,receipt,accountId);
      clearAssetImageRecovery(projectId,assetId);
    }
    return handleResult(refreshed,receipt);
  }
  function handleResult(result,receipt) {
    const task=result?.pendingGeneration;
    const libtv=task?.provider==='libtv'||result?.provider==='libtv'||receipt?.provider==='libtv'||receipt?.reason==='libtv';
    const source=assetImageChannel(payload);
    const reported=task||result;
    const channel=receipt?.channel||(!receipt&&(source||reported?.provider)?{
      ...source,provider:source?.provider||reported?.provider,profileId:source?.profileId||reported?.profileId,
      libtvSlotId:reported?.libtvSlotId||source?.libtvSlotId,libtvIdentity:reported?.libtvIdentity||source?.libtvIdentity,
    }:undefined);
    const context={channel,...(libtv?{provider:'libtv',libtvIdleVerified:reported?.libtvIdleVerified,libtvCanvasUrl:officialCanvas(task?.libtvCanvasUrl||result?.libtvCanvasUrl||receipt?.libtvCanvasUrl),
      remoteStatus:task?.remoteStatus||result?.remoteStatus||receipt?.remoteStatus}:{})};
    if((task||receipt?.taskId)&&result?.status==='failed'){
      const message=result.error||'原任务已确认失败，可以重新生成';
      if(libtv)remember(projectId,noticeAsset(assetId),{...context,message,failed:true},accountId);
      clearAssetImageRecovery(projectId,assetId,accountId);
      throw Error(message);
    }
    if(task||(receipt?.taskId&&result?.status!=='success')){
      const message=result?.warning||result?.error||'原任务尚未完成，刷新会继续查询原结果，不会重新生成';
      remember(projectId,assetId,{taskId:task?.id||receipt.taskId,reason:task?.provider||receipt?.reason||'generation',...context,lastError:message},accountId);
      throw Object.assign(Error(message),{remoteStatus:context.remoteStatus,libtvIdleVerified:context.libtvIdleVerified,libtvCanvasUrl:context.libtvCanvasUrl,libtvTaskId:task?.id||receipt?.taskId});
    }
    if (result?.pendingDownload) {
      const {id,reason,httpStatus,upstreamCode,imageVerified}=result.pendingDownload;
      remember(projectId, assetId, {receiptId:id,reason:reason||'network',httpStatus,upstreamCode,imageVerified,...context},accountId);
      throw new Error(result.error || '接口已返回结果，原图尚未取回；可重试下载，不会重新生图');
    }
    if (result?.filePath) {
      remember(projectId,assetId,{filePath:result.filePath,...(libtv&&(result.id||receipt?.taskId)?{taskId:result.id||receipt?.taskId}:{}),...context},accountId);
      if(libtv&&result.watermarkNotice)remember(projectId,noticeAsset(assetId),{...context,message:result.watermarkNotice},accountId);
    }
    return result;
  }
}
