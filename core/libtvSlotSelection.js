export function libtvSlotLabel(slot) {
 return [slot.remark, slot.userName || 'LibTV 账号', slot.libtvSpaceName || slot.accountName || '个人空间'].filter(Boolean).join(' · ');
}

export function libtvQuotaLabel(quota) {
 if (quota?.state === 'insufficient') {
  const date = new Date(quota.at);
  return '上次生成额度不足' + (quota.at && Number.isFinite(date.getTime()) ? ' · ' + date.toLocaleString() : '');
 }
 if (quota?.state === 'confirmed' && Number.isFinite(quota.balance)) return '剩余 ' + quota.balance + ' 积分';
 return quota?.state === 'disconnected' ? '尚未连接' : '已连接 · 额度未知';
}

export function libtvScope(input) {
 if (!input?.libtvSlotId || !input?.libtvIdentity) return {};
 return {libtvOwnerKey:input.libtvOwnerKey, libtvSlotId:input.libtvSlotId, libtvIdentity:input.libtvIdentity, libtvSpaceName:input.libtvSpaceName};
}

export function scopedLibTVState(state, profile, slot, directory) {
 if (!profile || profile.provider !== 'libtv') return state;
 const catalog = (profile.kind === 'image' ? directory?.imageModels : directory?.videoModels) || [];
 return {...state,mediaProfiles:(state.mediaProfiles || []).map(p => p.id === profile.id ? {
  ...p,...libtvScope(slot),modelCatalog:catalog,capabilities:catalog.find(m => m.id === p.model) || {},
 } : p)};
}
