import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {storyboardWorkspaceProject,storyboardVideoMatcher} from './storyboardWorkspaces.js';
import {projectVideoRows} from './projectVideoPool.js';
import {validateStoryboardSubmission} from './storyboardPublication.js';
import {mergeStoryboardSaveReceipt} from './storyboardSaveReceipt.js';

const require=createRequire(import.meta.url);
const {draftSelections}=require('../electron/jianying-draft.cjs');
const shared=require('../cloud-backend/shared/storyboard-workspaces.cjs');

test('storyboards, historical and scoped videos, export, and late receipts honor the current version',async()=>{
 const legacy={id:'original',label:'1-1-1',content:'长版'};
 const next={id:'sbv:alternate',sourcePromptId:'original',label:'1-1-1',content:'短版',storyboardPublicationId:'alt-pub'};
 const scope='edition:short';
 const project={id:'p',myRole:'producer',episodes:[{id:'e',prompts:[legacy],storyboardPrompts:[legacy],storyboardEditions:{[scope]:{storyboardPrompts:[next]}}}]};
 const old=storyboardWorkspaceProject(project,'legacy'),short=storyboardWorkspaceProject(project,scope);
 assert.deepEqual(short,shared.storyboardWorkspaceProject(project,scope));
 const job=(id,shotId,extra={})=>({id,projectId:'p',kind:'video',shotId,status:'success',...extra});
 const jobs=[job('old','original'),job('new','sbv:alternate',{storyboardVersionId:scope}),job('other','original',{storyboardVersionId:'edition:other'})];
 const media=[{id:'cloud',kind:'video',note:'1-1-1 [shot:sbv:alternate] [prompt-version:edition:short]'}];
 assert.deepEqual(projectVideoRows(old,jobs,media).map(row=>row.id),['old']);
 assert.deepEqual(projectVideoRows(short,jobs,media).map(row=>row.id),['new','cloud']);
 assert.deepEqual(draftSelections(short,jobs.filter(storyboardVideoMatcher(short)),media,{}).map(row=>row.videos.map(v=>v.id)),[['new','cloud']]);
 const saved={id:'p',storyboardReceipt:{episodeId:'e',workspaceVersionId:scope,publicationId:'alt-pub',shot:{...next,content:'短版修改'},separate:true}};
 const edited=mergeStoryboardSaveReceipt(project,saved);
 assert.equal(edited.episodes[0].storyboardPrompts[0].content,'长版');
 assert.equal(edited.episodes[0].storyboardEditions[scope].storyboardPrompts[0].content,'短版修改');
 const value={shotId:next.id,projectId:'p',storyboardPublicationId:'alt-pub'};
 await assert.rejects(validateStoryboardSubmission({getProject:async()=>project,value,accountId:'u'}),/分镜不存在/);
 assert.equal((await validateStoryboardSubmission({getProject:async()=>project,value:{...value,storyboardVersionId:scope},accountId:'u'})).storyboardVersionId,scope);
});
