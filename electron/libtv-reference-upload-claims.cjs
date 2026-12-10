const {randomUUID}=require('node:crypto');
const validOperationId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const CLAIM_TTL=5*60_000;
const MAX_CLAIMS=256;
const invalidClaim=()=>Object.assign(Error('LibTV 原图设置确认已过期，请重新点击提交。'),{code:'LIBTV_UPLOAD_PREFERENCE_CLAIM'});

function createLibTVReferenceUploadClaims({currentOwner,readPreferences,clock=Date.now}){
 const entries=new Map();
 return {
  reserve(sender,operationId){
   const owner=currentOwner(),now=clock();
   if(!sender||!owner||typeof operationId!=='string'||!validOperationId.test(operationId))throw invalidClaim();
   for(const [id,row] of entries)if(row.expiresAt<=now)entries.delete(id);
   if(entries.size>=MAX_CLAIMS||entries.has(operationId))throw invalidClaim();
   const ticket=randomUUID();
   entries.set(operationId,{ticket,owner,sender,alwaysOriginal:readPreferences().alwaysOriginal===true,expiresAt:now+CLAIM_TTL});
   return {ticket};
  },
  consume(sender,operationId,ticket){
   const row=entries.get(operationId);
   if(!row||row.ticket!==ticket||row.sender!==sender||row.owner!==currentOwner())throw invalidClaim();
   entries.delete(operationId);
   if(row.expiresAt<=clock())throw invalidClaim();
   return row.alwaysOriginal;
  },
 };
}
module.exports={createLibTVReferenceUploadClaims};
