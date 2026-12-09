import {inferDirectorEpisodeNumber} from './scriptImport.js';
import {collabEpisodeNumber} from './collabEpisodes.js';

function key({accountId='',projectId,section,versionId}){
 const base=`xz-collab-navigation:${encodeURIComponent(accountId)}:${encodeURIComponent(projectId)}:${section}`;
 return versionId?`${base}:${encodeURIComponent(versionId)}`:base;
}
export function readCollabNavigation(scope,storage=globalThis.localStorage){
 try {const value=JSON.parse(storage?.getItem(key(scope))||'{}');return value&&typeof value==='object'&&!Array.isArray(value)?value:{};}catch{return {};}
}
export function rememberCollabNavigation(scope,patch,storage=globalThis.localStorage){
 const value={...readCollabNavigation(scope,storage),...patch};
 try{storage?.setItem(key(scope),JSON.stringify(value));}catch{/* Browsing still works when storage is unavailable. */}
 return value;
}
export const restoredCollabEpisode=(saved,episodes,fallback=episodes[0]?.episodeNumber)=>episodes.some(e=>e.episodeNumber===saved)?saved:fallback;

export function readStoryboardNavigation(scope,storage=globalThis.localStorage){
 const saved=readCollabNavigation(scope,storage);
 return scope.versionId&&!Object.hasOwn(saved,'episodeNumber')
  ?readCollabNavigation({...scope,versionId:undefined},storage):saved;
}

export function storyboardEpisodeNumber(episode,index){
 try {return collabEpisodeNumber(episode);} catch {return index===undefined?undefined:inferDirectorEpisodeNumber(episode,index+1);}
}

export function restoredStoryboardEpisode(position,episodes){
 if(!Number(position.episodeNumber))return undefined;
 return episodes.find(row=>row.id===position.episodeId)||
  episodes.find((row,index)=>storyboardEpisodeNumber(row,position.episodeId?undefined:index)===Number(position.episodeNumber));
}
