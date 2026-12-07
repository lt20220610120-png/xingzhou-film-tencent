import {recommendedPromptDuration,recommendedStoryboardTiming} from './promptDisplay.js';
import {normalizeVideoDurationLimit,savedDurationEstimate} from './videoDurationMetadata.js';
import {sameStoryboardTimingText} from './storyboardTimingSource.js';
import {DURATION_REQUIRING_DECLARATION,alignVideoDuration,normalizeCapabilities,supportsVideoDuration,videoDurationPolicy} from './modelCapabilities.js';
export {sameStoryboardTimingText} from './storyboardTimingSource.js';
export {alignVideoDuration as alignStoryboardDuration} from './modelCapabilities.js';

const integerSeconds = value => Number.isInteger(value) && value > 0 && value <= 3600;

export function savedStoryboardTiming(episode,shot,binding) {
 const timing=recommendedStoryboardTiming(binding,shot,episode?.prompts);
 return {...shot,...timing};
}
export const storyboardRecommendationLimit = timing => savedDurationEstimate(timing)?.maxDurationSeconds??normalizeVideoDurationLimit(timing?.maxDurationSeconds);
export const storyboardExecutionLimit = timing => storyboardRecommendationLimit(timing)===45?45:3600;

export function storyboardDurationPolicy(model, caps, resolution) {
 const declared=normalizeCapabilities(model.capabilities||model);
 const policy=videoDurationPolicy({durationRange:caps.durationRange,...declared},resolution);
 return {...policy,supportedDurations:policy.supportedDurations?.filter(integerSeconds).sort((a,b)=>a-b)??null};
}

export function storyboardDurationOptions(policy) {
 return policy.supportedDurations?.filter(seconds=>supportsVideoDuration(seconds,policy))??[];
}

export function storyboardDurationFallback(requested, policy, protocol) {
 const durations=storyboardDurationOptions(policy);
 if(durations.length)return durations.includes(requested)?requested:protocol==='autodl'&&durations.includes(5)?5:durations[0];
 const defaultSeconds=protocol?.startsWith('videos-')?4:5;
 return Number(requested)||alignVideoDuration(defaultSeconds,policy)||policy.durationRange?.min||defaultSeconds;
}

export function storyboardDurationMode(value) {
 if(value.durationMode==='recommended')return 'recommended';
 if(value.durationMode==='uniform'||value.durationManuallyAdjusted===true)return 'uniform';
 return value.durationAlignment==='ceil'?'recommended':'legacy';
}

export function storyboardEstimateIssue(timing) {
 const estimate=savedDurationEstimate(timing);
 if(!estimate)return timing?.durationStatus==='needs-review'?'原建议时长待复核，请先重估时长':'';
 if(estimate.status==='needs-review')return '建议时长待复核，请先重估时长';
 if(estimate.status!=='estimated')return `本条待估时${estimate.error?.message?' · '+estimate.error.message:''}`;
 if(estimate.needsResegment||estimate.capacityStatus==='超载需重分')return `超载需重分 · 自然 ${estimate.naturalSeconds} 秒`;
 return '';
}

export function storyboardTimingForDraft(timing, value, baseContent=timing?.content) {
 if(!timing)return {};
 const same=sameStoryboardTimingText(baseContent,timing.generationConfig,value.prompt,value);
 if(same||typeof baseContent!=='string'||timing.durationEstimate?.status==='pending')return timing;
 if(timing.durationEstimate)return {...timing,durationEstimate:{...timing.durationEstimate,status:'needs-review'}};
 if(recommendedPromptDuration(timing)!==null)return {...timing,durationStatus:'needs-review'};
 return timing;
}

export function storyboardDurationSelection({value,timing=value,policy={},fallback}) {
 const requested=Number(value.duration);
 const mode=storyboardDurationMode(value);
 const executionLimit=storyboardExecutionLimit(timing);
 if(mode==='uniform'){
  const label=value.durationManuallyAdjusted===true?'手调时长':'固定时长';
  const valid=integerSeconds(requested)&&supportsVideoDuration(requested,policy);
  const issue=requested>executionLimit?`${label}超过 ${executionLimit} 秒档上限，请调整秒数`
   :valid?'':`${label}不符合当前模型支持的秒数，请调整秒数或更换模型`;
  return {duration:Number.isFinite(requested)?requested:undefined,issue};
 }
 const issue=storyboardEstimateIssue(timing);
 const estimate=savedDurationEstimate(timing);
 if(mode==='legacy'){
  const maximum=estimate?.maxDurationSeconds??executionLimit;
  const duration=requested>=DURATION_REQUIRING_DECLARATION?requested:fallback;
  return {duration,issue:issue||(duration>maximum?`执行时长超过 ${maximum} 秒档上限，请调整设置`
   :supportsVideoDuration(duration,policy)?'':'执行时长不符合当前模型支持的秒数，请调整秒数或更换模型')};
 }
 const recommended=recommendedPromptDuration(timing)??(!timing?.durationEstimate?recommendedPromptDuration(value):null);
 const alignment=value.durationAlignment==='ceil'||Boolean(estimate);
 const duration=alignment?alignVideoDuration(recommended,policy,storyboardRecommendationLimit(timing))
  :requested===recommended&&fallback===recommended&&alignVideoDuration(recommended,policy)===recommended?recommended:null;
 const unavailable=!recommended?'本条缺少建议生成时长，请先核对导演提示词':`当前模型不支持建议时长 ${recommended} 秒，请更换模型或处理时长`;
 return {recommended,duration:duration??(requested>0?requested:fallback),aligned:duration!==null&&duration!==recommended,issue:issue||(duration===null?unavailable:'')};
}
