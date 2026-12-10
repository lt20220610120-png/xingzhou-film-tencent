const assert=require('node:assert/strict'),test=require('node:test');
const {createLibTVReferenceUploadClaims}=require('./libtv-reference-upload-claims.cjs');

test('a renderer operation uses its one-use click preference through delayed preflight',()=>{
 let current=false,owner='account0',now=100;
 const sender={},other={};
 const claims=createLibTVReferenceUploadClaims({currentOwner:()=>owner,readPreferences:()=>({alwaysOriginal:current}),clock:()=>now});
 const operationId='a5d1387b-d522-4d9f-93b9-cc9854f0275b';
 const {ticket}=claims.reserve(sender,operationId);
 current=true;
 assert.throws(()=>claims.consume(other,operationId,ticket),{code:'LIBTV_UPLOAD_PREFERENCE_CLAIM'});
 assert.equal(claims.consume(sender,operationId,ticket),false);
 assert.throws(()=>claims.consume(sender,operationId,ticket),{code:'LIBTV_UPLOAD_PREFERENCE_CLAIM'});
 const subsequent=claims.reserve(sender,operationId);
 assert.notEqual(subsequent.ticket,ticket);
 assert.throws(()=>claims.reserve(sender,operationId),{code:'LIBTV_UPLOAD_PREFERENCE_CLAIM'});
 assert.equal(claims.consume(sender,operationId,subsequent.ticket),true);
 const changed=claims.reserve(sender,operationId);
 owner='different session';
 assert.throws(()=>claims.consume(sender,operationId,changed.ticket),{code:'LIBTV_UPLOAD_PREFERENCE_CLAIM'});
 const expiredId='28633219-5bea-41e9-8d03-e0756e149985',expired=claims.reserve(sender,expiredId);
 now+=5*60_000+1;
 assert.throws(()=>claims.consume(sender,expiredId,expired.ticket),{code:'LIBTV_UPLOAD_PREFERENCE_CLAIM'});
});
