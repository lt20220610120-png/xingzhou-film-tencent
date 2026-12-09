import {persistAfterDroppingCloudSnapshots} from './cloudCache.js';

const collaborationPreference=/^xz-(?:collab-navigation|storyboard-libtv-accounts|collab-image-route|generation-tools):/;

// Only UI preferences can use a session fallback. Data and checkpoints keep their original errors.
export function isOptionalPreference(key){
 const name=String(key);
 return collaborationPreference.test(name)||/^(?:xz-role$|xz-last-used-skill(?::|$)|xz-director-(?:last-project(?::|$)|last-pane(?::|$)|pane:|mode:|scene:|model:|quick-settings:|batch-settings:)|xz-model:|xz-canvas-last-route$|xz-admin-tab:|xz-collab-last-(?:section|project)(?::|$)|xz-creator-|xz-rewrite-pane:|xingzhou-film-v1-data-dir$)/.test(name);
}

export function protectPreferenceStorage(storage,prototype){
 const originalSet=prototype.setItem,originalGet=prototype.getItem,originalRemove=prototype.removeItem,memory=new Map();
 prototype.setItem=function(key,value){
  try{
    originalSet.call(this,key,value);
  }catch(error){
    if(this!==storage||!isOptionalPreference(key)||!['QuotaExceededError','SecurityError'].includes(error.name))throw error;
    const name=String(key),text=String(value);
    if(text.length>65536&&!collaborationPreference.test(name))throw error;
    if(error.name==='QuotaExceededError'){
      try{
        if(persistAfterDroppingCloudSnapshots(storage,()=>originalSet.call(storage,name,text))){
          memory.delete(name);
          return;
        }
      }catch(retryError){
        if(!['QuotaExceededError','SecurityError'].includes(retryError.name))throw retryError;
      }
    }
    memory.set(name,text);
    return;
  }
  if(this===storage)memory.delete(String(key));
 };
 prototype.getItem=function(key){return this===storage&&memory.has(String(key))?memory.get(String(key)):originalGet.call(this,key);};
 prototype.removeItem=function(key){if(this===storage)memory.delete(String(key));return originalRemove.call(this,key);};
 return ()=>{prototype.setItem=originalSet;prototype.getItem=originalGet;prototype.removeItem=originalRemove;};
}
