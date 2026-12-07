const maximumNaturalSeconds = require('./video-duration-capacities.json');
const VIDEO_DURATION_LIMITS = Object.freeze(Object.keys(maximumNaturalSeconds).map(Number));

const validVideoDurationLimit = value => VIDEO_DURATION_LIMITS.includes(value);
const maxNaturalDurationForLimit = limit => maximumNaturalSeconds[limit];

function normalizeVideoDurationLimit(value) {
  const seconds = Number(value);
  if (seconds === 45) return 45;
  return Number.isFinite(seconds) && seconds > 0 && seconds <= 15 ? 15 : 30;
}

function durationCapacity(naturalSeconds, limit) {
  if (naturalSeconds <= limit) return {capacityStatus:'正常',recommendedSeconds:naturalSeconds,needsResegment:false};
  if (naturalSeconds <= maxNaturalDurationForLimit(limit)) return {capacityStatus:'略偏紧',recommendedSeconds:limit,needsResegment:false};
  return {capacityStatus:'超载需重分',recommendedSeconds:naturalSeconds,needsResegment:true};
}

module.exports = {VIDEO_DURATION_LIMITS,validVideoDurationLimit,normalizeVideoDurationLimit,maxNaturalDurationForLimit,durationCapacity};
