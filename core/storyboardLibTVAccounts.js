export function storyboardLibTVAccountsKey(accountId, projectId, versionId) {
  return 'xz-storyboard-libtv-accounts:'+JSON.stringify([accountId,projectId,versionId]);
}

export function readStoryboardLibTVAccounts(key, storage=globalThis.localStorage, fallback={}) {
  try { return JSON.parse(storage.getItem(key))||fallback; } catch { return fallback; }
}

export function writeStoryboardLibTVAccounts(key, choices, storage=globalThis.localStorage) {
  try { storage.setItem(key,JSON.stringify(choices)); } catch {}
}

export function setStoryboardLibTVTop(choices, slotId) {
  return {...choices,top:slotId};
}

export function storyboardLibTVShot(choices, {episodeId,sceneId,shotId}) {
  const episode=choices.episodes?.[episodeId];
  const scene=episode?.scenes?.[sceneId];
  return scene?.shots?.[shotId]??scene?.slotId??episode?.slotId??choices.project??'';
}

export function setStoryboardLibTVShot(choices, {episodeId,sceneId,shotId}, slotId) {
  const episode=choices.episodes?.[episodeId];
  const scene=episode?.scenes?.[sceneId];
  return {
    ...choices,episodes:{
      ...choices.episodes,[episodeId]:{
        ...episode,scenes:{
          ...episode?.scenes,[sceneId]:{...scene,shots:{...scene?.shots,[shotId]:slotId}},
        },
      },
    },
  };
}

export function applyStoryboardLibTVAccount(choices, {target,episodeId,sceneId,slotId,skipped=[]}) {
  const episode=choices.episodes?.[episodeId];
  let next;
  if(target==='project')next={...choices,project:slotId,episodes:{}};
  else if(target==='episode')next={...choices,episodes:{...choices.episodes,[episodeId]:{slotId}}};
  else if(target==='scene')next={
    ...choices,episodes:{
      ...choices.episodes,[episodeId]:{...episode,scenes:{...episode?.scenes,[sceneId]:{slotId}}},
    },
  };
  else return choices;
  return skipped.reduce((updated,location)=>setStoryboardLibTVShot(updated,location,storyboardLibTVShot(choices,location)),next);
}
