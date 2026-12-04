// Bind legacy receipts only after the connector has verified the original identity and space.
async function verifyReceipt({manager, service, job, owner, payload, signal, checkProject}) {
  if (job.referenceAccountId && String(job.referenceAccountId) !== owner) {
    throw Error('请切回原行舟账号查询生成结果');
  }
  if (payload.projectId && (payload.projectId !== job.projectId || payload.assetId !== job.assetId)) {
    throw Error('原任务与当前项目资产不匹配，请核对生成历史');
  }
  if (!owner || !job.libtvIdentity || !job.libtvProjectId || !job.libtvNodeId) {
    throw Error('缺少原 LibTV 身份、画布或节点，请核对原任务或放弃旧结果');
  }
  if (job.referenceAccountId) return job;
  if (job.projectId && job.assetId) await checkProject(job.projectId, job.assetId);
  const scope = await service.claim(owner, job, {signal});
  signal?.throwIfAborted();
  if (scope.libtvIdentity !== job.libtvIdentity) throw Error('原任务 LibTV 身份或空间不匹配');
  return manager.claimLibTVJob(job, owner, scope);
}
function taskReceipt(job) {
  return {id:job.id,provider:'libtv',profileId:job.profileId,libtvSlotId:job.libtvSlotId,libtvIdentity:job.libtvIdentity,remoteStatus:job.remoteStatus,libtvIdleVerified:job.libtvIdleVerified,libtvCanvasUrl:job.libtvCanvasUrl || (job.libtvProjectId ? 'https://www.liblib.tv/canvas?projectId='+encodeURIComponent(job.libtvProjectId) : undefined)};
}
module.exports = {verifyReceipt,taskReceipt};
