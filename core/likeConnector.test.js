import test from 'node:test';
import assert from 'node:assert/strict';
import {likeProjectUrl,saveLikeProfile,ustoriMigrationUrl,isRetiredLikeProfile} from './likeConnector.js';
import {storyboardGenerationModel} from './storyboardBatch.js';
import {profileModels} from './videoCatalog.js';

const project='https://www.ustori.com/projects/'+'a'.repeat(24);
const retired='https://likeai.pro/projects/'+'a'.repeat(24);
test('UStori normalizes project URLs and distinguishes discovery pages and retired links',()=>{
 assert.equal(likeProjectUrl(project+'/?returnTo=/all-projects?kind=drama#canvas'),project);
 assert.throws(()=>likeProjectUrl('https://www.ustori.com/all-projects?kind=drama'),/列表/);
 assert.throws(()=>likeProjectUrl(retired),/迁移/);
 assert.equal(ustoriMigrationUrl(retired+'?open=1'),project);
 assert.throws(()=>likeProjectUrl('https://www.ustori.com.evil.invalid/projects/'+'a'.repeat(24)));
 assert.throws(()=>likeProjectUrl(project.replace('www.','credentials@www.')));
 assert.equal(ustoriMigrationUrl(project),'');
});
test('one binding offers the website model catalog, prefers flash on creation and preserves an explicit choice',async()=>{
 const durations=Array.from({length:27},(_,i)=>i+4);
 const specs={kind:'video',ratios:['16:9'],resolutions:['720p'],durations,durationByResolution:{'720p':durations},maxImages:4};
 const models=[{id:'standard',name:'Seedance 2.5',...specs},{id:'flash',name:'Seedance 2.5 flash',...specs}];
 const state={mediaProfiles:[{id:'original',provider:'likeai',endpoint:'https://likeai.pro'}]};
 const binding={id:'b',ownerKey:'owner',projectUrl:project,models};
 const next=saveLikeProfile(state,binding);
 assert.equal(next.mediaProfiles[0],state.mediaProfiles[0]);
 assert.equal(isRetiredLikeProfile(next.mediaProfiles[0]),true);
 assert.equal(next.mediaProfiles[1].model,'flash');
 assert.equal(next.mediaProfiles[1].apiKey,'');
 assert.equal(isRetiredLikeProfile(next.mediaProfiles[1]),false);
 assert.deepEqual(profileModels(next.mediaProfiles[1],'video').map(model=>model.id),['standard','flash']);
 next.mediaProfiles[1].model='standard';
 assert.equal(saveLikeProfile(next,binding).mediaProfiles[1].model,'standard');
 assert.throws(()=>saveLikeProfile(state,{...binding,projectUrl:retired}),/迁移/);
 const aligned=await storyboardGenerationModel({state:next,value:{model:'flash',resolution:'720p'}});
 assert.equal(aligned.model.name,'Seedance 2.5 flash');
 assert.ok(aligned.durationPolicy.supportedDurations.includes(7));
 assert.ok(aligned.durationPolicy.supportedDurations.includes(13));
 await assert.rejects(storyboardGenerationModel({state:next,value:{model:'removed'}}),/所选型号/);
});
