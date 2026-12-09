// Only replaceable project and asset display snapshots are eligible for eviction.
const prefix='xz-cloud-snapshot:';
const displaySuffix='(?:projects|(?:project|assets)-.+)';
const validSuffix=new RegExp('^'+displaySuffix+'$');
const scopedSnapshot=new RegExp('^'+prefix+'[^:]+:(?:[^:]+:)?'+displaySuffix+'$');
const legacySnapshot=new RegExp('^xz-collab-cache-'+displaySuffix+'$');
const ttl=7*86400000;
// Estimate UTF-16 bytes and leave the rest of the browser quota to durable preferences and data.
const budgetBytes=3*1024*1024;
const estimatedBytes=(key,json)=>2*(key.length+json.length);

function entries(storage) {
 const keys=typeof storage.key==='function'
   ? Array.from({length:storage.length},(_,index)=>storage.key(index))
   : Object.keys(storage);
 return keys.filter(key=>scopedSnapshot.test(key)||legacySnapshot.test(key)).flatMap(key=>{
   const json=storage.getItem(key);
   return typeof json==='string'?[{key,json,bytes:estimatedBytes(key,json)}]:[];
 });
}

function rowTimestamp(json){
  try{
    const {savedAt}=JSON.parse(json);
    return Number.isFinite(savedAt)?savedAt:-Infinity;
  }catch{return -Infinity;}
}

function oldestFirst(rows){
  return rows.map(row=>({...row,savedAt:legacySnapshot.test(row.key)?-Infinity:rowTimestamp(row.json)}))
    .sort((a,b)=>a.savedAt-b.savedAt||a.key.localeCompare(b.key));
}

export function persistAfterDroppingCloudSnapshots(storage,persist){
  for(const {key} of oldestFirst(entries(storage))){
    storage.removeItem(key);
    try{
      persist();
      return true;
    }catch(error){
      if(error.name!=='QuotaExceededError')throw error;
    }
  }
  return false;
}

export function createCloudCache(storage,accountId,now=Date.now,directory=''){
 const scope=prefix+encodeURIComponent(accountId||'local')+':'+(directory?encodeURIComponent(directory)+':':'');
 const expired=value=>!value||!Number.isFinite(value.savedAt)||now()-value.savedAt>ttl;
 try{
   const cutoff=now()-ttl;
   for(const {key,json} of entries(storage)){
     if(legacySnapshot.test(key)||rowTimestamp(json)<cutoff)storage.removeItem(key);
   }
 }catch{}
 return {
  read(suffix){if(!validSuffix.test(suffix))return null;try{const row=JSON.parse(storage.getItem(scope+suffix));if(expired(row)){storage.removeItem(scope+suffix);return null;}return row.value;}catch{return null;}},
  write(suffix,value){
   if(!validSuffix.test(suffix))return;
   try{
    const key=scope+suffix;
    const json=JSON.stringify({savedAt:now(),value});
    const bytes=estimatedBytes(key,json);
    if(bytes>budgetBytes)return;
    const remaining=entries(storage).filter(row=>row.key!==key);
    let total=remaining.reduce((sum,row)=>sum+row.bytes,bytes);
    if(total>budgetBytes){
      for(const row of oldestFirst(remaining)){
        if(total<=budgetBytes)break;
        storage.removeItem(row.key);
        total-=row.bytes;
      }
    }
    storage.setItem(key,json);
   }catch{
    // A quota rejection can be due to durable data. Do not evict more snapshots for this optional write.
   }
  },
 };
}
