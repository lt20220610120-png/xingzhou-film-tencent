const fs = require('node:fs');
const path = require('node:path');
const {createHash,randomUUID} = require('node:crypto');
const {atomicWriteSync} = require('./atomic-json.cjs');
const {untilAbort} = require('./libtv-network.cjs');

const DAY = 86_400_000;
const ownerPattern = /^[a-f0-9]{32}$/;

function referenceKey({owner,identity,canvas,kind,strategy,digest,occurrence}){
 return createHash('sha256').update(JSON.stringify([owner,identity,canvas,kind,strategy,digest,occurrence])).digest('hex');
}

function usableId(value){return typeof value==='string'&&value.length>0&&value.length<=256&&value.trim()===value&&!/[\s\x00-\x1f]/.test(value);}

function responseNodeId(response){
 const values=[response?.nodeKey,response?.newNodeKey];
 const ids=values.filter(usableId);
 return ids.length&&new Set(ids).size===1?ids[0]:null;
}

function referenceNodeState(response,canvas,nodeId){
 const error=response?.error||response;
 const canvasId=error?.projectUuid||error?.projectId||response?.projectUuid||response?.projectId;
 if(canvasId&&canvasId!==canvas)return 'unknown';
 const errorNode=error?.nodeKey||error?.nodeId;
 if(error?.code==='NODE_NOT_FOUND'&&canvasId===canvas&&errorNode===nodeId)return 'missing';
 if(response?.error||typeof error?.code==='string')return 'unknown';
 const nodes=Array.isArray(response)?response:response?.matches||response?.nodes||response?.data?.nodes||[response?.node||response];
 const matched=Array.isArray(nodes)&&nodes.some(node=>responseNodeId(node)===nodeId);
 return matched?'found':'unknown';
}

function createLibTVReferenceCache(directory,{now=Date.now,ttl=30*DAY,maxRows=5000,maxBytes=8*1024*1024}={}){
 const accounts=new Map();
 function file(owner){return path.join(directory,owner+'.json');}
 function load(){
  const names=fs.existsSync(directory)?fs.readdirSync(directory):[];
  for(const name of names){
   const owner=path.basename(name,'.json');
   if(!ownerPattern.test(owner)||name!==owner+'.json')continue;
   try{
    const source=file(owner);
    if(fs.lstatSync(source).size>maxBytes)continue;
    const raw=JSON.parse(fs.readFileSync(source,'utf8'));
    const rows=new Map();
    for(const [key,row] of Object.entries(raw)){
     if(/^[a-f0-9]{64}$/.test(key)&&usableId(row?.nodeId)&&Number.isFinite(row.lastUsed)){
      rows.set(key,{nodeId:row.nodeId,attached:row.attached===true,lastUsed:row.lastUsed});
     }
    }
    if(rows.size)accounts.set(owner,rows);
   }catch{}
  }
 }
 const bytesFor=(key,row)=>Buffer.byteLength(JSON.stringify({[key]:row}));
 function put(owner,key,row){
  if(!ownerPattern.test(owner))throw Error('LibTV 本机参考索引账号无效');
  const rows=accounts.get(owner)||new Map();
  if(row){rows.set(key,row);accounts.set(owner,rows);}else rows.delete(key);
  const dirty=new Set([owner]);
  const active=[];
  let bytes=0;
  const oldest=now()-ttl;
  for(const [keyOwner,items] of accounts){
   for(const [hash,item] of items){
    if(item.lastUsed<oldest){items.delete(hash);dirty.add(keyOwner);continue;}
    const size=bytesFor(hash,item);
    active.push({owner:keyOwner,key:hash,lastUsed:item.lastUsed,size});bytes+=size;
   }
  }
  if(active.length>maxRows||bytes>maxBytes){
   active.sort((a,b)=>a.lastUsed-b.lastUsed);
   let count=active.length;
   for(const item of active){
    if(count<=maxRows&&bytes<=maxBytes)break;
    accounts.get(item.owner).delete(item.key);dirty.add(item.owner);count--;bytes-=item.size;
   }
  }
  for(const keyOwner of dirty){
   const items=accounts.get(keyOwner);
   if(items?.size)atomicWriteSync(file(keyOwner),JSON.stringify(Object.fromEntries(items)));
   else{
    try{fs.unlinkSync(file(keyOwner));}catch(error){if(error.code!=='ENOENT')throw error;}
    accounts.delete(keyOwner);
   }
  }
 }
 function get(material){
  const row=accounts.get(material.owner)?.get(referenceKey(material));
  return row&&now()-row.lastUsed<=ttl?row:undefined;
 }
 load();
 return {
  get,
  confirm(material,nodeId){
   if(!usableId(nodeId))throw Error('LibTV 参考上传结果未知');
   const row={nodeId,attached:false,lastUsed:now()};
   const key=referenceKey(material);
   const previous=accounts.get(material.owner)?.get(key);
   try{put(material.owner,key,row);}
   catch(error){
    const rows=accounts.get(material.owner);
    if(previous)rows?.set(key,previous);else rows?.delete(key);
    throw error;
   }
   return row;
  },
  markAttached(material,current){
   const row=get(material);
   if(row?.nodeId===current)put(material.owner,referenceKey(material),{...row,attached:true,lastUsed:now()});
  },
  remove(material,current){
   if(get(material)?.nodeId!==current)return false;
   put(material.owner,referenceKey(material),null);
   return true;
  },
 };
}

function createSharedReferenceUploads(directory){
 const entries=new Map(),inFlight=new Set();
 function join(key,source,signal,upload,observer,onCleanup){
  signal.throwIfAborted();
  let entry=entries.get(key);
  const shared=Boolean(entry);
  if(!entry){
   const cancellation=new AbortController();
   fs.mkdirSync(directory,{recursive:true});
   const filePath=path.join(directory,randomUUID()+path.extname(source));
   fs.renameSync(source,filePath);
   entry={cancellation,observers:new Set()};
   entries.set(key,entry);
   const current=entry;
   const report=progress=>{for(const listener of current.observers){try{listener?.(progress);}catch{}}};
   current.work=Promise.resolve().then(()=>upload({filePath,signal:cancellation.signal,report})).finally(async()=>{
    if(entries.get(key)===current)entries.delete(key);
    try{
     for(let attempt=0;;attempt++){
      try{await fs.promises.unlink(filePath);break;}
      catch(error){
       if(error.code==='ENOENT')break;
       if(attempt===3||!['EPERM','EBUSY','EACCES'].includes(error.code))throw error;
       await require('node:timers/promises').setTimeout(25*2**attempt);
      }
     }
    }finally{onCleanup?.();inFlight.delete(current.work);}
   });
   inFlight.add(current.work);
  }
  const waiter=observer||(()=>{});
  entry.observers.add(waiter);
  const current=entry;
  const result=untilAbort(current.work,signal).finally(()=>{
   current.observers.delete(waiter);
   if(!current.observers.size&&entries.get(key)===current){
    entries.delete(key);current.cancellation.abort(signal.reason);
   }
  });
  return {shared,result};
 }
 return {join,drain:()=>Promise.allSettled([...inFlight])};
}

module.exports={createLibTVReferenceCache,createSharedReferenceUploads,referenceKey,responseNodeId,referenceNodeState};
