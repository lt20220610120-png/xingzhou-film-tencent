const values = value => Array.isArray(value) ? value : Array.isArray(value?.enum) ? value.enum : typeof value === 'string' ? value.split(/[,，\s]+/) : [];
const strings = value => [...new Set(values(value).map(String).map(x=>x.trim()).filter(Boolean))];
const validSeconds = seconds => Number.isFinite(seconds) && seconds > 0 && seconds <= 3600;
const durationOptions = value => [...new Set(values(value).map(Number).filter(validSeconds))];
const durationRange = (value, defaultMin) => {
  const min = value?.min ?? value?.minimum ?? defaultMin, max = value?.max ?? value?.maximum;
  return Number.isInteger(min) && Number.isInteger(max) && validSeconds(min) && validSeconds(max) && min <= max ? {min,max} : undefined;
};
export const DURATION_REQUIRING_DECLARATION = 45;
export const isHappywanModelName = name => /^happywan$/i.test(String(name).trim());

export function normalizeCapabilities(raw = {}) {
  raw = raw?.properties || raw?.input_schema?.properties || raw || {};
  const result = {};
  const durations = durationOptions(raw.durations || raw.duration || raw.supported_durations);
  if (durations.length) result.durations = durations;
  const range = durationRange(raw.durationRange || raw.duration_range || raw.duration);
  if (range) result.durationRange = range;
  for (const [key, source] of Object.entries({ratios:raw.ratios||raw.aspect_ratios||raw.aspect_ratio, resolutions:raw.resolutions||raw.resolution, imageSizes:raw.imageSizes||raw.image_sizes||raw.size})) {
    const items = strings(source); if (items.length) result[key] = items;
  }
  for(const [key,alias] of Object.entries({maxImages:'max_image_refs',maxVideos:'max_video_refs',maxAudios:'max_audio_refs',minImages:'min_image_refs',maxPrompt:'prompt_max_chars',maxTotalRefs:'max_total_refs',maxVisualRefs:'max_visual_refs'})){
    const v=raw[key]!==undefined?raw[key]:key==='maxPrompt'&&raw.promptMaxChars!==undefined?raw.promptMaxChars:raw[alias];if(v===null)result[key]=null;else if(v!==undefined&&v!==''&&Number.isSafeInteger(Number(v))&&Number(v)>=0&&Number(v)<=1000000)result[key]=Number(v);
  }
  for(const [key,alias] of Object.entries({audioRequiresImage:'audio_requires_image',audioRequiresVisual:'audio_requires_visual'})){const v=raw[key]??raw[alias];if(typeof v==='boolean')result[key]=v;}
  const byResolution=raw.durationByResolution||raw.resolution_durations;
  if (byResolution && typeof byResolution === 'object' && !Array.isArray(byResolution)) {
    const entries = Object.entries(byResolution).filter(([key])=>!['__proto__','constructor','prototype'].includes(key));
    if (entries.length) result.durationByResolution = Object.fromEntries(entries.map(([key,value])=>[key,durationRange(value,1) ?? durationOptions(value)]));
  }
  return result;
}

export function videoDurationPolicy(raw, resolution) {
  const caps = normalizeCapabilities(raw);
  const perResolution = Object.hasOwn(caps.durationByResolution || {},resolution) ? caps.durationByResolution[resolution] : undefined;
  const supportedDurations = Array.isArray(perResolution) ? perResolution : caps.durations ?? null;
  const range = caps.durationRange;
  const resolutionRange = Array.isArray(perResolution) ? undefined : perResolution;
  if (!resolutionRange) return {supportedDurations,...(range ? {durationRange:range} : {})};
  const min = Math.max(range?.min ?? 1,resolutionRange.min);
  const max = Math.min(range?.max ?? 3600,resolutionRange.max);
  return min > max ? {supportedDurations:[]} : {supportedDurations,durationRange:{min,max}};
}

export function supportsVideoDuration(seconds, {supportedDurations,durationRange} = {}) {
  return validSeconds(seconds)
    && (seconds < DURATION_REQUIRING_DECLARATION || supportedDurations != null || durationRange != null)
    && (supportedDurations == null || supportedDurations.includes(seconds))
    && (!durationRange || (seconds >= durationRange.min && seconds <= durationRange.max));
}

export function alignVideoDuration(recommended, policy = {}, maximum = 3600) {
  if (!validSeconds(recommended) || recommended > maximum) return null;
  const minimum = Math.max(Math.ceil(recommended),policy.durationRange?.min ?? 1);
  const seconds = policy.supportedDurations == null ? minimum : Math.min(...policy.supportedDurations.filter(value=>Number.isInteger(value)&&value>=minimum));
  return seconds <= maximum && supportsVideoDuration(seconds,policy) ? seconds : null;
}

export function discoveredModelKind(model) {
  const mode = String(model.kind || model.type || model.mode || '').toLowerCase();
  if (['chat','text','completion','responses'].includes(mode)) return 'chat';
  if (/image/.test(mode)) return 'image';
  if (/video/.test(mode)) return 'video';
  if (/audio|speech|transcription/.test(mode)) return 'audio';
  const outputs = model.output_modalities || [];
  for (const kind of ['video','image','audio']) if (outputs.includes(kind)) return kind;
  if (outputs.includes('text')) return 'chat';
  // Names are only a suggestion. The import dialog always allows correction.
  const id = model.id.toLowerCase();
  if (/tts|whisper|speech|audio/.test(id)) return 'audio';
  if (isHappywanModelName(id) || /video|seedance|sora|veo|kling|wan[-_\d]/.test(id)) return 'video';
  if (/image|dall-e|flux|stable-diffusion|seedream/.test(id)) return 'image';
  return 'chat';
}
