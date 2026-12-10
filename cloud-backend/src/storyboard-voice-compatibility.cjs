const {isDeepStrictEqual} = require('node:util');

const list = value => Array.isArray(value) ? value : [];
const audio = ref => ref?.kind === 'audio';
const slotKey = ref => audio(ref) && typeof ref.voiceSlotKey === 'string' ? ref.voiceSlotKey : '';
const conflict = () => Object.assign(Error('这次修改无法保留已有角色音色位置。请升级到 2.8.242 或以上，刷新后再保存。'), {
  status: 409, code: 'STORYBOARD_VOICE_UPGRADE_REQUIRED',
});

function legacyKey(ref) {
  const noted = /^分镜音频 \[(voice:.+)\]$/.exec(ref?.note || '')?.[1];
  return [ref?.voiceReferenceId, ref?.id, noted]
    .map(value => /^voice:(.+):[^:\r\n]+$/.exec(value || '')?.[1])
    .find(Boolean) || '';
}

function sameIndependentAudio(before, after) {
  if (!after) return false;
  const ids = value => [value.id, value.mediaId].filter(Boolean);
  const first = ids(before), second = ids(after);
  if (first.length && second.length) return first.some(id => second.includes(id));
  return isDeepStrictEqual(before, after);
}

function preserveShotVoice(before, after) {
  const previous = before.generationConfig.references;
  if (!Array.isArray(after.generationConfig?.references)) {
    after.generationConfig = {...after.generationConfig, references: previous};
    return;
  }
  if (isDeepStrictEqual(previous, after.generationConfig.references)) return;
  const slots = new Set(previous.map(slotKey).filter(Boolean));
  const key = ref => {
    const explicit = slotKey(ref);
    const oldKey = audio(ref) && (ref?.id?.startsWith?.('voice-slot:') ? ref.id.slice('voice-slot:'.length) : legacyKey(ref));
    return explicit || (slots.has(oldKey) ? oldKey : '');
  };
  const next = [...after.generationConfig.references];
  const previousAudio = previous.filter(audio);
  const lastSlot = previousAudio.findLastIndex(slotKey);
  const anchors = previousAudio.slice(0, lastSlot).filter(ref => !slotKey(ref));
  const incomingAnchors = next.filter(ref => audio(ref) && !key(ref));
  if (!anchors.every((anchor, index) => sameIndependentAudio(anchor, incomingAnchors[index]))) throw conflict();

  let ordinal = 0;
  for (let position = 0; position < previous.length; position++) {
    const ref = previous[position];
    if (!audio(ref)) continue;
    const voice = slotKey(ref);
    if (voice) {
      const audioPositions = next.flatMap((item, index) => audio(item) ? [index] : []);
      const matches = audioPositions.filter(index => key(next[index]) === voice);
      if (matches.length > 1 || (matches.length && matches[0] !== audioPositions[ordinal])) throw conflict();
      if (matches.length) {
        next[matches[0]] = ref;
      } else {
        const left = ordinal === 0 ? 0 : audioPositions[ordinal - 1] + 1;
        const right = audioPositions[ordinal] ?? next.length;
        next.splice(Math.min(Math.max(position, left), right), 0, ref);
      }
    }
    ordinal++;
  }
  if (next.some(ref => slotKey(ref) && !slots.has(slotKey(ref)))) throw conflict();
  after.generationConfig = {...after.generationConfig, references: next};
}

function *shots(episodes) {
  for (const episode of list(episodes)) {
    if (!episode) continue;
    const identity = episode.id || episode.episodeNumber || episode.number || episode.title;
    const groups = [
      [['source'], episode.prompts],
      [['storyboard'], episode.storyboardPrompts],
      ...Object.entries(episode.storyboardEditions || {}).map(([id, edition]) => [['storyboard-edition', id], edition?.storyboardPrompts]),
      ...list(episode.promptEditions).map(edition => [['prompt-edition', edition?.id], edition?.work?.prompts]),
      ...list(episode.collaborationEditions).map(edition => [['collaboration-edition', edition?.id], edition?.work?.prompts]),
    ];
    for (const [path, rows] of groups) for (const shot of list(rows)) {
      if (shot?.id || shot?.label) yield [JSON.stringify([identity, ...path, shot.id || shot.label]), shot];
    }
  }
}

function preserveStoryboardVoiceSlots(before, after, payload) {
  if (payload?.storyboardVoiceProtocol === 1) return after;
  const protectedShots = [...shots(before)].filter(([, shot]) => list(shot.generationConfig?.references).some(slotKey));
  if (!protectedShots.length) return after;
  const next = structuredClone(after);
  const byId = new Map();
  for (const [id, shot] of shots(next)) byId.set(id, byId.has(id) ? null : shot);
  for (const [id, original] of protectedShots) {
    const incoming = byId.get(id);
    if (!incoming) throw conflict();
    preserveShotVoice(original, incoming);
  }
  return next;
}

module.exports = {preserveStoryboardVoiceSlots};
