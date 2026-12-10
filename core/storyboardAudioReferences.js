const voiceId = value => typeof value === 'string' && /^voice:.+:[^:\r\n]+$/.test(value) ? value : '';
const legacyNote = /^分镜音频 \[([^\r\n]+)\]$/;
const audioExtension = /\.(?:mp3|wav|m4a|aac|ogg|flac|mp4)$/i;
const cachePrefix = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}_/i;
const basename = value => String(value || '').split(/[\\/]/).at(-1);
const objectKey = ref => ref.objectKey || ref.object_path || ref.objectPath;
const mediaUrl = ref => {
 const source = ref.url || '';
 return /^https:\/\/[^/]+\.cos\.[a-z0-9-]+\.(?:myqcloud\.com|tencentcos\.cn)\/projects\//i.test(source) ? source.split('?')[0] : source;
};

export const storyboardAudioNote = ref => {
 const id = ref.voiceReferenceId || ref.id;
 return typeof id === 'string' && id && id.length <= 180 ? '分镜音频 [' + id + ']' : '';
};

export const storyboardVoiceIdentity = ref => voiceId(ref.voiceReferenceId) || voiceId(ref.id) || voiceId(legacyNote.exec(ref.note || '')?.[1]);

export function characterVoiceName(key, profile = {}) {
 const [character, stage] = String(key).split('::');
 const stageLabel = {child:'年幼',elder:'老年'}[stage];
 const name = profile.association?.name || profile.manual?.name;
 if(!name&&profile.confirmed?.name?.endsWith('音色'))return profile.confirmed.name;
 return (name || character)+(stageLabel?' · '+stageLabel:'')+'音色';
}

export function characterVoiceFilename(name, ...sources) {
 const ext = sources.map(source=>audioExtension.exec(basename(source))?.[0]).find(Boolean) || '';
 const stem = String(name || '').replace(/[\\/<>:"|?*\x00-\x1f]/g, '_').trim().slice(0, 150);
 return stem + ext;
}

export function storyboardAudioFilename(ref, evidence = []) {
 const filename = ref.filename || ref.name || '';
 const cached = filename.replace(cachePrefix, '');
 if (filename !== cached && ref.originalFilename !== filename
   && ([ref.originalFilename, ...evidence].includes(cached) || legacyNote.test(ref.note || ''))) return cached;
 return filename;
}

const audioIds = row => new Set([row.id, row.mediaId, row.voiceReferenceId].filter(Boolean));

export function sameStoryboardAudio(ref, row) {
 if (ref.kind !== 'audio' || row.kind !== 'audio') return false;
 if(ref.voiceSlotKey||row.voiceSlotKey)return Boolean(ref.voiceSlotKey&&ref.voiceSlotKey===row.voiceSlotKey&&ref.projectId===row.projectId);
 const identity = storyboardVoiceIdentity(ref), otherIdentity = storyboardVoiceIdentity(row);
 if (identity && otherIdentity) return identity === otherIdentity;
 const ids = audioIds(ref);
 if ([...audioIds(row)].some(id => ids.has(id))) return true;
 if (objectKey(ref) && objectKey(ref) === objectKey(row)) return true;
 if (ref.localPath && ref.localPath === row.localPath) return true;
 if (ref.filePath && ref.filePath === row.filePath) return true;
 return !!ref.url && mediaUrl(ref) === mediaUrl(row);
}

export function findStoryboardAudioMedia(ref, media, projectId) {
 if (ref.kind !== 'audio' || [ref.projectId, ref.project_id].some(id => id && id !== projectId)) return;
 const identity = storyboardAudioNote(ref);
 const inProject = row => row.id && row.kind === 'audio' && (row.projectId || row.project_id) === projectId;
 return media.find(row => inProject(row) && (row.id===ref.mediaId || row.id===ref.id) && sameStoryboardAudio(ref,row))
  || media.find(row => inProject(row) && sameStoryboardAudio(ref, row))
  || (identity ? media.find(row => inProject(row) && row.note === identity) : undefined);
}
