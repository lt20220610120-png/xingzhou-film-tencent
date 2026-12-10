// Both the single-submit IPC and the native storyboard queue reach this check
// before a job or a paid provider request is created.
async function prepareGenerationSubmission(value, {
  getProject, getAccountId, resolveDurationPolicy, validatePromptBinding,
  renewImageReferences, ensureLibTVAccount, verifyImportedImages, resolveStoryboardVoices, signal,
}) {
  try {
    let request = value;
    if (request.storyboardEdit) {
      const {validateStoryboardSubmission} = await import('../core/storyboardPublication.js');
      const saved = await validateStoryboardSubmission({getProject, value: request, accountId: getAccountId(), resolveDurationPolicy});
      request = {...request, references: saved.references, storyboardVersionId: saved.storyboardVersionId};
      if(resolveStoryboardVoices)request=await resolveStoryboardVoices(request);
    } else if (request.referenceBindingMode) {
      request = await validatePromptBinding(request);
    }
    if (signal?.aborted) throw Error('登录状态已变化，未提交生成');
    if (request.kind === 'video' && request.duration != null) {
      const {DURATION_REQUIRING_DECLARATION,supportsVideoDuration,videoDurationPolicy} = await import('../core/modelCapabilities.js');
      const seconds = Number(request.duration);
      const policy = videoDurationPolicy(request.modelCapabilities, request.resolution);
      if (!supportsVideoDuration(seconds, policy)) throw Error('所选视频型号不支持此时长');
      if (!request.storyboardEdit && seconds >= DURATION_REQUIRING_DECLARATION && resolveDurationPolicy) {
        const current = await resolveDurationPolicy(request, {});
        if (!supportsVideoDuration(seconds, current)) throw Error('当前视频型号不支持此时长，请刷新核对');
      }
    }
    const {selectAudioReferences, assertMinimumReferenceImages} = await import('../core/audioReferenceSelection.js');
    let input = await renewImageReferences(request.kind === 'video' && !request.storyboardEdit
      ? selectAudioReferences(request, request.modelCapabilities || {}) : request);
    if (request.provider === 'libtv') await ensureLibTVAccount();
    if (input.kind === 'video') {
      input = selectAudioReferences(input, input.modelCapabilities || {});
      assertMinimumReferenceImages(input.references || [], input.modelCapabilities || {});
      if (request.storyboardEdit && input.provider !== 'libtv' && request.references?.some(ref => ref.assetImageSlot)) {
        const {referencePolicy} = await import('../core/promptBook.js');
        const {videoModelCapabilities, isFeituoEndpoint} = await import('../core/canvasStore.js');
        const limits = referencePolicy(isFeituoEndpoint(input.endpoint), {...videoModelCapabilities(input.model, {}), ...input.modelCapabilities});
        for (const [kind, key, label] of [['image', 'maxImages', '图片'], ['audio', 'maxAudios', '音频'], ['video', 'maxVideos', '视频']]) {
          if (limits[key] != null && input.references.filter(ref => ref.kind === kind).length > limits[key]) {
            throw Error(`当前模型的${label}参考超出上限`);
          }
        }
      }
    }
    if (request.bindingOrigin === 'imported') await verifyImportedImages(input.references);
    if (signal?.aborted) throw Error('登录状态已变化，未提交生成');
    return input;
  } catch (error) {
    throw Object.assign(Error('前置引用核验失败，尚未提交生成：' + error.message), {
      beforeSubmission: true, status: error.status, code: error.code,
    });
  }
}

module.exports = {prepareGenerationSubmission};
