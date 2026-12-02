const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {atomicWriteSync} = require('./atomic-json.cjs');
const UUID = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/;
const PRIMARY = 'primary';
const hasFile = file => fs.existsSync(file);
const hasCredential = dir => ['credentials.enc','credentials.json'].some(name => hasFile(path.join(dir,name)));
const sha = value => crypto.createHash('sha256').update(value).digest('hex');

function unlink(file){
 for(let i=0;;i++)try{fs.unlinkSync(file);return;}catch(error){
  if(error.code==='ENOENT')return;
  if(i===5||!['EPERM','EACCES','EBUSY'].includes(error.code))throw error;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20*2**i);
 }
}

function createSlotStore(root,safeStorage,onError){
 const indexes=new Map(),contexts=new Map(),brand=Symbol('LibTV context');
 const accountsRoot=path.join(root,'accounts');
 function ownerKey(value){
  if(value?.[brand])return value.key;
  if(typeof value!=='string'||!value)throw Error('请先登录行舟影视账号');
  return sha(value).slice(0,32);
 }
 function scope(key,slotId,staging=false){
  if(slotId!==PRIMARY&&!UUID.test(slotId))throw Error('LibTV 账号槽位无效');
  const locator=[key,staging?'authorization':'slots',slotId].join('/');
  if(!contexts.has(locator)){
   const base=path.join(accountsRoot,key),dir=slotId===PRIMARY?base:path.join(base,staging?'authorization':'slots',slotId);
   contexts.set(locator,{[brand]:true,key,slotId,staging,dir,locator,leases:0,runs:0});
  }
  return contexts.get(locator);
 }
 function store(index){
  atomicWriteSync(index.file,JSON.stringify({defaultSlotId:index.defaultSlotId,slots:index.slots}));
 }
 function indexFor(value){
  const key=ownerKey(value);
  if(!indexes.has(key)){
   const dir=path.join(accountsRoot,key),file=path.join(dir,'slots.json');
   let data={defaultSlotId:'',slots:[]};
   if(hasFile(file)){
    try{
     data=JSON.parse(fs.readFileSync(file,'utf8'));
     if(!Array.isArray(data.slots)||data.slots.some(row=>!row||(row.slotId!==PRIMARY&&!UUID.test(row.slotId)))||
        new Set(data.slots.map(row=>row.slotId)).size!==data.slots.length)throw Error();
    }catch{throw Error('LibTV 账号记录无法读取，原文件已保留');}
   }
   // The first (pre-multi-account) slot keeps its original credential and canvas directory.
   if(!data.slots.some(row=>row.slotId===PRIMARY)&&hasCredential(dir)){
    data.slots.unshift({slotId:PRIMARY});if(!data.defaultSlotId)data.defaultSlotId=PRIMARY;
   }
   // A crash immediately after credential promotion may precede index publication.
   const slotDir=path.join(dir,'slots');
   if(hasFile(slotDir)&&fs.lstatSync(slotDir).isDirectory())for(const child of fs.readdirSync(slotDir,{withFileTypes:true})){
    if(child.isDirectory()&&UUID.test(child.name)&&hasCredential(path.join(slotDir,child.name))&&!data.slots.some(row=>row.slotId===child.name))
     data.slots.push({slotId:child.name});
   }
   if(!data.slots.some(row=>row.slotId===data.defaultSlotId&&hasCredential(scope(key,row.slotId).dir)))
    data.defaultSlotId=data.slots.find(row=>hasCredential(scope(key,row.slotId).dir))?.slotId||'';
   indexes.set(key,{key,file,...data});
  }
  return indexes.get(key);
 }
 function session(value,request={}){
  if(value?.[brand])return value;
  const index=indexFor(value),slotId=request?.libtvSlotId||index.defaultSlotId||PRIMARY;
  if(request?.libtvSlotId&&!index.slots.some(row=>row.slotId===slotId&&hasCredential(scope(index.key,slotId).dir)))throw Error('指定的 LibTV 账号已断开，请重新连接原账号');
  return scope(index.key,slotId);
 }
 function recoverStoredUser(s){
  const index=indexFor(s),row=rowFor(s);
  if(!row||row.userKey||!safeStorage?.isEncryptionAvailable())return;
  let credential;
  try{credential=JSON.parse(s.pendingSeal??safeStorage.decryptString(fs.readFileSync(path.join(s.dir,'credentials.enc'))));}catch{return;}
  if(typeof credential.useruuid==='string'&&credential.useruuid.trim()){
   row.userKey=sha(credential.useruuid.trim());
   if(Number.isSafeInteger(credential.activeAccountId))row.accountId=String(credential.activeAccountId);
   store(index);
  }
 }
 function remember(s,info){
  if(s.staging)return;
  const idx=indexFor(s);
  let row=idx.slots.find(v=>v.slotId===s.slotId);
  if(row?.userKey&&row.userKey!==info.userKey)throw Error('当前凭据的 LibTV 身份与原账号不同，请重新授权');
  if(!hasCredential(s.dir))return;
  if(!row){row={slotId:s.slotId};idx.slots.push(row);}
  const change={userKey:info.userKey,userName:info.userName,accountName:info.accountName,accountId:info.accountId,identity:info.identity,balance:info.balance??null};
  if(Object.keys(change).some(k=>row[k]!==change[k])||!idx.defaultSlotId){
   Object.assign(row,change);if(!idx.defaultSlotId)idx.defaultSlotId=s.slotId;
   store(idx);
  }
 }
 function rowFor(s){return indexFor(s).slots.find(row=>row.slotId===s.slotId);}
 function publicSlot(s,row){
  const insufficient=row.insufficient?.[row.identity];
  return {libtvSlotId:s.slotId,libtvOwnerKey:s.key,libtvIdentity:row.identity||'',libtvSpaceName:row.accountName||'',userName:row.userName||'LibTV 用户',accountName:row.accountName||'',remark:row.remark||'',
    quota:!hasCredential(s.dir)?{state:'disconnected'}:insufficient?{state:'insufficient',at:insufficient}:Number.isFinite(row.balance)?{state:'confirmed',balance:row.balance}:{state:'unknown'}};
 }
 function slots(id){const index=indexFor(id);return index.slots.filter(row=>hasCredential(scope(index.key,row.slotId).dir)).map(row=>publicSlot(scope(index.key,row.slotId),row));}
 function quota(s,space,failed,order,manual=false){
  const row=rowFor(s);if(!space||!row||!Number.isFinite(order))return;
  const previous=row.quotaOrder?.[space]||0;
  if(order<previous||(!manual&&order===previous))return;
  row.quotaOrder??={};row.quotaOrder[space]=order;
  if(failed){row.insufficient??={};row.insufficient[space]=new Date().toISOString();}
  else if(row.insufficient)delete row.insufficient[space];
  store(indexFor(s));
 }
 function downloadToken(s){
  // The CLI can read its bearer token from the environment. Team and multi-space bindings
  // require additional file-backed fields; do not silently drop them for those accounts.
  if(!s.singlePersonal||!safeStorage?.isEncryptionAvailable())return null;
  const row=rowFor(s);if(!row?.userKey)return null;
  let value;
  try{value=JSON.parse(s.pendingSeal??safeStorage.decryptString(fs.readFileSync(path.join(s.dir,'credentials.enc'))));}catch{return null;}
  return typeof value.usertoken==='string'&&value.usertoken.trim()&&typeof value.useruuid==='string'&&
   sha(value.useruuid.trim())===row.userKey&&(!value.activeTeamId||value.activeTeamId===0)&&
   (value.activeAccountId==null||String(value.activeAccountId)===row.accountId)?value.usertoken.trim():null;
 }
 function unseal(s){
  if(!safeStorage?.isEncryptionAvailable())throw Error('系统凭据加密暂不可用，无法连接 LibTV');
  if(s.leases)return;
  const plain=path.join(s.dir,'credentials.json'),sealed=path.join(s.dir,'credentials.enc');
  if(!hasFile(plain)&&(s.pendingSeal!=null||hasFile(sealed))){
   const contents=s.pendingSeal??safeStorage.decryptString(fs.readFileSync(sealed));
   // Direct exclusive creation avoids leaving a second plaintext .writing file after a crash.
   try{fs.writeFileSync(plain,contents,{flag:'wx',mode:0o600});}catch(error){if(error.code!=='EEXIST')unlink(plain);throw error;}
  }
 }
 function seal(s){
  if(s.leases)return;
  const plain=path.join(s.dir,'credentials.json'),sealed=path.join(s.dir,'credentials.enc');
  if(!hasFile(plain)&&s.pendingSeal==null)return;
  const text=hasFile(plain)?fs.readFileSync(plain,'utf8'):s.pendingSeal;
  try{
   if(!safeStorage?.isEncryptionAvailable())throw Error('系统凭据加密暂不可用');
   atomicWriteSync(sealed,safeStorage.encryptString(text));s.pendingSeal=null;
  }catch(error){s.pendingSeal=text;throw error;}
  finally{unlink(plain);}
 }
 function cleanup(s){
  if(!s.staging||s.leases)return;
  s.pendingSeal=null;
  fs.rmSync(s.dir,{force:true,recursive:true,maxRetries:4,retryDelay:50});contexts.delete(s.locator);
 }
 function recover(s){
  // Older versions may have been killed during atomicWriteSync of decrypted credentials.
  for(const name of fs.readdirSync(s.dir))if(/^credentials\.json\.\d+\.[a-f\d-]+\.writing$/.test(name))unlink(path.join(s.dir,name));
  if(!hasFile(path.join(s.dir,'credentials.json')))return;
  const plain=path.join(s.dir,'credentials.json');
  if(hasFile(path.join(s.dir,'credentials.enc'))){try{JSON.parse(fs.readFileSync(plain,'utf8'));}catch{unlink(plain);return;}}
  seal(s);
 }
 if(hasFile(accountsRoot))for(const entry of fs.readdirSync(accountsRoot,{withFileTypes:true})){
  if(!entry.isDirectory()||!/^[a-f\d]{32}$/.test(entry.name))continue;
  const primary=scope(entry.name,PRIMARY);
  for(const [sub,staging] of [['slots',false],['authorization',true]]){
   const parent=path.join(primary.dir,sub);
   if(!hasFile(parent)||!fs.lstatSync(parent).isDirectory())continue;
   for(const child of fs.readdirSync(parent,{withFileTypes:true})){
    if(!child.isDirectory()||!UUID.test(child.name))continue;
    const s=scope(primary.key,child.name,staging);
    try{if(staging)cleanup(s);else recover(s);}catch(error){onError(error);}
   }
  }
  try{recover(primary);}catch(error){onError(error);}
 }
 return {contexts,ownerKey,session,scope,indexFor,store,rowFor,remember,recoverStoredUser,slots,quota,downloadToken,hasCredential:s=>hasCredential(s.dir),seal,unseal,cleanup,
  stage:id=>scope(ownerKey(id),crypto.randomUUID(),true)};
}
function isInsufficient(text){
 if(/rate[ _-]?limit|too many requests|requests? per (?:minute|second)|频率|限流|每分钟请求/i.test(text))return false;
 return /(?:积分|余额|点数|算力|额度)(?:已)?(?:不足|用尽|耗尽)|insufficient[ _-]+(?:credits?|balance|points?|funds|quota)\b|(?:credits?|balance|points?|quota)[ _-]+(?:insufficient|exhausted)\b|not enough (?:credits?|points?)\b/i.test(text);
}
module.exports={createSlotStore,isInsufficient,unlink,PRIMARY};
