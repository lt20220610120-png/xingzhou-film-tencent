import {DEFAULT_DIRECTOR_PACE} from './directorDurationPolicy.js';
import {directorSceneInput,directorSettingsHash,sha256Text} from './directorQuickStore.js';
import {directorSceneCalibration} from './directorSceneBudget.js';
import {buildSceneSourceTape} from './directorSegmentation.js';

export const DIRECTOR_CALIBRATION_VERSION = 2;

export function restoreDirectorCalibration(saved, project) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;
  if (saved.version === DIRECTOR_CALIBRATION_VERSION || Number.isFinite(saved.unroundedTotalEstimatedSeconds)
    || !Number.isInteger(saved.totalEstimatedSeconds)) return saved;

  const episode = project?.episodes?.find(row => row.id === saved.episodeId);
  if (!episode) return saved;
  // Older baselines have no source hash. Their recorded scene identity and
  // the two legacy timing values below are the available verification.
  const source = directorSceneInput(project,episode,saved.sceneLabel);
  if (source == null || saved.sourceHash && saved.sourceHash !== sha256Text(source)) return saved;
  const reference = directorSceneCalibration(buildSceneSourceTape(source),{
    pace:saved.pace ?? DEFAULT_DIRECTOR_PACE, maxDurationSeconds:30,
  });
  if (!reference || reference.legacyTotalEstimatedSeconds !== saved.totalEstimatedSeconds
    || reference.legacyTimingScale !== saved.timingScale) return saved;

  const {unroundedTimingScale,unroundedTotalEstimatedSeconds} = reference;
  return {...saved,unroundedTimingScale,unroundedTotalEstimatedSeconds};
}

// The saved coefficient belongs to this generation, including runs made from
// a batch baseline or under the older integer calibration.
export function directorSceneGenerationMatches(record, {
  project, episode, source, maxDurationSeconds=record?.maxDurationSeconds, pace,
}) {
  if (!record) return false;
  const savedPace = record.pace ?? record.editorialBudget?.pace ?? DEFAULT_DIRECTOR_PACE;
  const selectedPace = pace ?? savedPace;
  if (record.sourceSnapshot !== undefined && record.sourceSnapshot !== source
    || record.sourceSnapshot === undefined && record.sourceHash && record.sourceHash !== sha256Text(source)
    || record.maxDurationSeconds !== undefined && record.maxDurationSeconds !== maxDurationSeconds
    || savedPace !== selectedPace) return false;
  if (!record.settingsHash) return true;

  const current = {project,episode,maxDurationSeconds,pace:selectedPace};
  const timingScale = record.timingScale ?? record.editorialBudget?.timingScale;
  if (record.settingsHash === directorSettingsHash({...current,timingScale})) return true;
  // Some plan budgets record an inferred coefficient that was absent from
  // the settings fingerprint because the request supplied no coefficient.
  return record.timingScale === undefined && timingScale !== undefined
    && record.settingsHash === directorSettingsHash(current);
}
