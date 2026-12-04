const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const ui=fs.readFileSync(require('node:path').join(__dirname,'../src/v06/CollabWorkspace.jsx'),'utf8').replace(/\r\n/g,'\n');
const section=ui.slice(ui.indexOf('function AssetsSection('),ui.indexOf('function StoryboardSection('));
const handler=section.match(/const generateBatch = async \(baselineOnly=false\) => \{[\s\S]*?\n  \};/)[0];
async function fixture({canEdit=true,hold=false,updatingReferencePreference=false,remoteNoReferenceImage=false,libtv=false}={}){
 const {runArtImageBatch}=await import('../core/artImageBatch.js');
 const recovery=await import('../core/assetImageRecovery.js');
 const asset={id:'p',name:'道具',category:'prop',description:'完整道具描述'},project={id:crypto.randomUUID(),style:''};
 const extra={...asset,id:'p2',name:'另一道具'},assets=libtv?[asset,extra]:[asset],submitted=[];
 const {libtvScope,libtvSlotLabel}=await import('../core/libtvSlotSelection.js');
 const activity=(await import('../core/assetImageActivity.js')).assetImageActivity(project.id,'a');
 const helper=ui.slice(ui.indexOf('const attachImageToAsset'),ui.indexOf('function AssetImageBox'));
 let selected=assets.map(a=>a.id),paid=0,release,markStarted;const wait=hold?new Promise(resolve=>release=resolve):null;
 const paidStarted=new Promise(resolve=>markStarted=resolve);
 const scope={ASSET_CATEGORIES:{prop:"道具"},activity,onImageAttached:()=>{},category:asset.category,project,assets,selectedIds:selected,baselineIds:[],canEdit,showArchived:false,batchBusy:false,referencePreference:{updating:{current:updatingReferencePreference}},batchRunning:{current:false},batchProfile:libtv?{id:'mock',provider:'libtv',libtvSlotId:'B',libtvIdentity:'B-team',libtvOwnerKey:'a',libtvSpaceName:'团队'}:{id:'mock'},batchSize:'1024x1024',imageConcurrency:libtv?1:2,accountId:'a',
  imagePlan:()=>assets.filter(a=>selected.includes(a.id)).map(asset=>({asset})),generatingAssetIdsRef:{current:new Set()},stopImages:{current:false},setBatchKind:()=>{},setBatchError:()=>{},setBatchBusy:()=>{},setImageProgress:()=>{},setGeneratingAssetIds:()=>{},setBatchSelectedIds:fn=>selected=fn(selected),
  runArtImageBatch,...recovery,libtvScope,libtvSlotLabel,api:{collabListAssets:async()=>assets.map(a=>({...a,noReferenceImage:remoteNoReferenceImage})),mediaGenerateImage:async p=>{submitted.push(p);paid++;markStarted();if(wait)await wait;return {filePath:'C:/qa/image.png'};},collabAttachGeneratedAssetImage:async()=>({id:'saved',url:'https://example.test/saved.png'})},
  refresh:async()=>{},draftStore:{read:()=>null},readAssetReferenceChoice:()=>'',resolveAssetImageReference:()=>null,requiresAssetImageReference:()=>false,characterAppearanceIssue:()=>null,assetImageReferences:()=>[],buildImagePrompt:a=>a.description,projectCharacterComposition:()=>({}),readableCloudError:e=>e.message};
 const generate=new Function(...Object.keys(scope),helper+'\n'+handler+'\nreturn generateBatch;')(...Object.values(scope));
 return {generate,submitted,get paid(){return paid;},get selected(){return selected;},release,paidStarted};
}
test('saved successes leave the selection even when a cloud refresh returns stale assets',async()=>{
 const f=await fixture();await f.generate();assert.deepEqual(f.selected,[]);await f.generate();assert.equal(f.paid,1);
});
test('same-tick double click cannot submit a second paid batch',async()=>{
 const f=await fixture({hold:true});const first=f.generate();await f.generate();await f.paidStarted;assert.equal(f.paid,1);f.release();await first;
});
test('both asset dispatches carry the same chosen LibTV slot and team space while a second asset waits',async()=>{
 const f=await fixture({libtv:true,hold:true});
 const work=f.generate();await f.paidStarted;
 assert.deepEqual(f.submitted.map(p=>p.assetId),['p']);f.release();await work;
 assert.deepEqual(f.submitted.map(p=>[p.assetId,p.libtvSlotId,p.libtvIdentity]),[['p','B','B-team'],['p2','B','B-team']]);
});
test('read-only account cannot submit a category batch',async()=>{const f=await fixture({canEdit:false});await f.generate();assert.equal(f.paid,0);});
test('saving a reference exemption blocks a paid category batch from stale asset data',async()=>{
 const f=await fixture({updatingReferencePreference:true});await f.generate();assert.equal(f.paid,0);
});
test('another collaborator’s current reference preference protects an asset still selected in this window',async()=>{
 const f=await fixture({remoteNoReferenceImage:true});await f.generate();assert.equal(f.paid,0);
});
