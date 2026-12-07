// Exercise the existing JSONB storage using a throwaway pg_virtualenv cluster.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {once} = require('node:events');
const {Pool} = require('pg');
const {createRepository} = require('../src/postgres-repository.cjs');
const {createServer} = require('../src/server.cjs');

async function run() {
  assert.match(process.env.PGPORT || '', /^\d+$/);
  assert.notEqual(process.env.PGPORT, '5432');
  assert.match(process.env.PG_CLUSTER_CONF_ROOT || '', /[\\/]pg_virtualenv\./, 'Use a throwaway pg_virtualenv cluster');
  const pool = new Pool({host:'127.0.0.1',port:Number(process.env.PGPORT),database:process.env.PGDATABASE||process.env.PGUSER});
  const repo = createRepository('', {pool});
  let gateway;
  try {
    assert.equal((await pool.query("select to_regclass('public.app_users') as users")).rows[0].users,null,'Use an empty throwaway database');
    await pool.query(await fs.readFile(path.join(__dirname,'../schema.sql'),'utf8'));
    async function account(username,isProducer=false) {
      const user=await repo.createUser({username,displayName:username,email:username+'@example.invalid',passwordHash:'fixture',role:'director',isAdmin:false,isProducer});
      await pool.query("insert into software_license_exemptions(user_id,reason) values($1,'isolated fixture')",[user.id]);
      const token=await repo.createSession(user.id,randomUUID());
      return {...user,token};
    }
    const owner=await account('owner_fixture',true),collaborator=await account('editor_fixture'),artist=await account('artist_fixture'),outsider=await account('outsider_fixture');
    gateway=createServer({API_SECRET:'isolated',DATABASE_URL:'postgres://127.0.0.1/unused'},{repository:repo,mailer:null,cosSigner:null});
    gateway.listen(0,'127.0.0.1');
    await once(gateway,'listening');
    async function gatewayAction(action,payload,user) {
      const response=await fetch(`http://127.0.0.1:${gateway.address().port}/api/gateway`,{method:'POST',redirect:'error',
        headers:{authorization:'Bearer '+user.token,'content-type':'application/json'},body:JSON.stringify({action,...payload})});
      return {status:response.status,body:await response.json()};
    }
    const projectId=randomUUID(), episodeId='episode', storyId='shot';
    const references=[{id:'picture-fixture',assetId:'asset-fixture',assetImageSlot:true,kind:'image'}];
    const timing={version:'2.0.0',status:'estimated',maxDurationSeconds:30,naturalSeconds:17,recommendedSeconds:17,needsResegment:false,capacityStatus:'正常',
      breakdown:{speechSeconds:7,nonparallelActionSeconds:8.8,pauseBufferSeconds:0.9},reason:'台词先发声，动作与气口接续。'};
    const original={id:storyId,label:'1-1-1',content:'原稿',recommendedDurationSeconds:17,
      generationConfig:{duration:12,durationMode:'uniform',durationManuallyAdjusted:true,model:'older-model',references}};
    const legacyShot={id:'legacy-shot',label:'1-1-2',content:'既有估时分镜',durationEstimate:timing};
    const episodes=[{id:episodeId,episodeNumber:1,content:'1-1 房间',prompts:[{...original,durationEstimate:timing},legacyShot],storyboardPrompts:[original,legacyShot]}];
    await pool.query('insert into collab_projects(id,name,owner_id,episodes) values($1,$2,$3,$4)',[projectId,'隔离测试',owner.id,JSON.stringify(episodes)]);
    await pool.query("insert into collab_members(project_id,user_id,username,role) values($1,$2,'editor_fixture','collaborator'),($1,$3,'art_fixture','artist')",[projectId,collaborator.id,artist.id]);
    const patch=(user,payload)=>gatewayAction('storyboard-patch',{projectId,...payload},user);
    const read=user=>gatewayAction('project-get',{projectId},user);
    const target={episodeId,shotId:storyId,editPolicy:'direct',ackOnly:true};
    const write={...target,base:{content:'原稿'},updates:{durationEstimate:timing}};
    assert.equal((await patch(outsider,write)).status,403);
    const receipt=await patch(collaborator,write);
    assert.equal(receipt.status,200,JSON.stringify(receipt.body));
    assert.deepEqual(receipt.body.storyboardReceipt.shot.durationEstimate,timing);
    const settings={operation:'settings',scope:'episode',episodeId,revision:'recommended',durationMode:'recommended',supportedDurations:[5,10,20,30],
      settings:{profileId:'fixture',model:'mock',ratio:'16:9',resolution:'720p'}};
    const protectedRow=(await patch(owner,settings)).body.episodes[0].storyboardPrompts[0];
    const expectedProtected={...original.generationConfig,...settings.settings,libtvMode:'auto',libtvParams:{},storyboardDefaultsRevision:'recommended'};
    assert.deepEqual(protectedRow.generationConfig,expectedProtected);
    assert.deepEqual((await read(collaborator)).body.episodes[0].storyboardPrompts[0].generationConfig,expectedProtected);
    const reset=await patch(owner,{...settings,revision:'reset',includeManualDuration:true});
    assert.equal(reset.body.episodes[0].storyboardPrompts[0].generationConfig.duration,20);
    const edited=await patch(collaborator,{...target,updates:{content:'人工改稿'}});
    assert.equal(edited.body.storyboardReceipt.shot.durationEstimate.status,'needs-review');
    assert.equal((await patch(owner,write)).status,409);
    assert.equal((await patch(owner,{...settings,revision:'blocked',recommendedDurations:{[storyId]:20}})).status,409);
    const stored=(await read(owner)).body.episodes[0];
    assert.equal(stored.prompts[0].content,'原稿');
    assert.equal(stored.storyboardPrompts[0].content,'人工改稿');
    assert.equal(stored.storyboardPrompts[0].durationEstimate.status,'needs-review');
    assert.deepEqual(stored.storyboardPrompts[0].generationConfig.references,references);
    assert.equal(stored.storyboardDefaultSettings.global.revision,'reset');
    const timingV3={...timing,version:'3.0.0',naturalSeconds:34,recommendedSeconds:30,capacityStatus:'略偏紧',
      breakdown:{speechSeconds:20,nonparallelActionSeconds:8,pauseBufferSeconds:5.6}};
    const refresh={...target,base:{content:'人工改稿',durationEstimate:stored.storyboardPrompts[0].durationEstimate},
      updates:{durationEstimate:timingV3}};
    assert.equal((await patch(outsider,refresh)).status,403);
    assert.equal((await patch(collaborator,{...refresh,updates:{durationEstimate:{...timingV3,version:'9.0.0'}}})).status,400);
    assert.equal((await patch(collaborator,{...refresh,updates:{durationEstimate:{...timingV3,recommendedSeconds:12}}})).status,400);
    const refreshed=await patch(collaborator,refresh);
    assert.equal(refreshed.status,200);
    assert.deepEqual(refreshed.body.storyboardReceipt.shot.durationEstimate,timingV3);
    assert.equal((await patch(owner,{...refresh,updates:{durationEstimate:timing}})).status,409);
    const mixed=await patch(owner,{...settings,revision:'mixed',recommendedDurations:{[storyId]:30,[legacyShot.id]:20}});
    assert.equal(mixed.status,200);
    const readBack=(await read(collaborator)).body.episodes[0];
    assert.deepEqual(readBack.storyboardPrompts.map(row=>[row.durationEstimate.version,row.generationConfig.duration]),[['3.0.0',30],['2.0.0',20]]);
    assert.deepEqual(readBack.storyboardPrompts[0].durationEstimate,timingV3);
    assert.deepEqual(readBack.storyboardPrompts[1].durationEstimate,timing);
    assert.deepEqual(readBack.prompts[0].durationEstimate,timing);

    const protocol={storyboardDurationProtocol:1};
    const timing45={...timingV3,maxDurationSeconds:45,naturalSeconds:48,recommendedSeconds:45,
      breakdown:{speechSeconds:20,nonparallelActionSeconds:22,pauseBufferSeconds:5.6}};
    const downgraded={version:'3.0.0',status:'pending',maxDurationSeconds:30,
      error:{code:'INVALID_SAVED_ESTIMATE',message:'已保存的估时资料不完整，请重新估时。'}};
    const cloudState=async(id=projectId)=>(await pool.query('select name,episodes,script,analysis_progress from collab_projects where id=$1',[id])).rows[0];
    async function rejectsUpgrade(action,payload,user=owner) {
      const id=payload.projectId||projectId;
      const before=await cloudState(id);
      const response=await gatewayAction(action,{projectId,...payload},user);
      assert.equal(response.status,409,JSON.stringify(response.body));
      assert.equal(response.body.code,'STORYBOARD_DURATION_UPGRADE_REQUIRED');
      assert.match(response.body.error,/升级.*2\.8\.237/);
      assert.deepEqual(await cloudState(id),before);
    }
    const save45={...target,...protocol,base:{content:'人工改稿',durationEstimate:timingV3},updates:{durationEstimate:timing45}};
    const newClient=await patch(collaborator,save45);
    assert.equal(newClient.status,200,JSON.stringify(newClient.body));
    assert.deepEqual(newClient.body.storyboardReceipt.shot.durationEstimate,timing45);
    const beforeOldRead=await cloudState();
    const oldRead=await read(collaborator);
    assert.equal(oldRead.status,200);
    assert.deepEqual(oldRead.body.episodes[0].storyboardPrompts[0].durationEstimate,timing45);
    assert.deepEqual(await cloudState(),beforeOldRead);
    const oldEstimate={...target,base:{content:'人工改稿',durationEstimate:downgraded},updates:{durationEstimate:timingV3}};
    await rejectsUpgrade('storyboard-patch',oldEstimate,collaborator);
    // Passing the wire estimate back untouched as a baseline must not bypass the protocol gate.
    await rejectsUpgrade('storyboard-patch',{...oldEstimate,base:{...oldEstimate.base,durationEstimate:timing45}},collaborator);
    await rejectsUpgrade('storyboard-patch',{...settings,revision:'old-batch',recommendedDurationSources:{[storyId]:{
      sourcePromptId:storyId,sourceContent:'人工改稿',durationEstimate:downgraded}}});
    const originalEpisodes=beforeOldRead.episodes;
    const oldSnapshot=structuredClone(originalEpisodes);
    oldSnapshot[0].storyboardPrompts[0].durationEstimate=downgraded;
    await rejectsUpgrade('project-update',{scope:'storyboard',updates:{episodes:oldSnapshot}},collaborator);
    await rejectsUpgrade('project-update',{updates:{episodes:oldSnapshot}});
    const oldPublication={operation:'publish',episodeNumber:1,publicationId:'legacy-publish',sceneIds:['1-1'],prompts:[
      {id:storyId,label:'1-1-1',content:'人工改稿',durationEstimate:downgraded},originalEpisodes[0].prompts[1]]};
    await rejectsUpgrade('storyboard-patch',oldPublication,artist);

    const unedited=structuredClone(originalEpisodes);
    delete unedited[0].storyboardPrompts[0].edited_at;
    assert.equal((await gatewayAction('project-update',{projectId,scope:'storyboard',...protocol,updates:{episodes:unedited}},owner)).status,200);
    const partial={...oldPublication,operation:'publish-partial',prompts:[{...oldPublication.prompts[0],content:'旧版部分发布改稿'}]};
    await rejectsUpgrade('storyboard-patch',partial,artist);

    const binding={projectId,baseRevision:0,writeId:'new-binding',data:{snapshot:{projectId,cards:[],entries:[{id:storyId,prompt:'原稿',durationEstimate:timing45}]},decisions:{}}};
    assert.equal((await gatewayAction('prompt-binding-save',{...binding,...protocol},artist)).status,200);
    const oldBinding=structuredClone(binding);
    oldBinding.baseRevision=1;
    oldBinding.writeId='old-binding';
    oldBinding.data.snapshot.entries[0].durationEstimate=downgraded;
    await rejectsUpgrade('prompt-binding-save',oldBinding,artist);

    const old30={episodeId,shotId:legacyShot.id,editPolicy:'direct',base:{content:legacyShot.content,durationEstimate:timing},updates:{durationEstimate:timingV3}};
    assert.equal((await patch(collaborator,old30)).status,200);
    const timing15={...timing,maxDurationSeconds:15,recommendedSeconds:15,capacityStatus:'略偏紧'};
    assert.equal((await patch(collaborator,{...old30,base:{...old30.base,durationEstimate:timingV3},updates:{durationEstimate:timing15}})).status,200);
    const batch=await patch(owner,{...settings,revision:'ordinary-batch',recommendedDurations:{[legacyShot.id]:15},supportedDurations:[15,30]});
    assert.equal(batch.status,200);
    assert.deepEqual(batch.body.episodes[0].storyboardPrompts[0].durationEstimate,timing45);
    assert.equal(batch.body.episodes[0].storyboardPrompts[1].generationConfig.duration,15);
    assert.deepEqual(batch.body.episodes[0].storyboardDefaultSettings.global.recommendedDurationReport.skipped,[storyId]);
    const rejectedNewStale=await patch(collaborator,{...oldEstimate,...protocol});
    assert.equal(rejectedNewStale.status,409);
    assert.notEqual(rejectedNewStale.body.code,'STORYBOARD_DURATION_UPGRADE_REQUIRED');
    const intentional=await patch(collaborator,{...oldEstimate,...protocol,base:{...oldEstimate.base,durationEstimate:timing45}});
    assert.equal(intentional.status,200,JSON.stringify(intentional.body));
    assert.deepEqual(intentional.body.storyboardReceipt.shot.durationEstimate,timingV3);

    const snapshotWith45=structuredClone((await cloudState()).episodes);
    snapshotWith45[0].prompts[0].durationEstimate=timing45;
    assert.equal((await gatewayAction('project-update',{projectId,...protocol,updates:{episodes:snapshotWith45}},owner)).status,200);
    const directorId=randomUUID(),sourceEpisode={...snapshotWith45[0],prompts:[{...snapshotWith45[0].prompts[0],durationEstimate:downgraded},legacyShot]};
    const sourceScript='第1集\n1-1 房间\n导演源改稿';
    await pool.query('insert into collab_projects(id,name,owner_id,genre,script,episodes) values($1,$2,$3,$4,$5,$6)',
      [directorId,'隔离导演源',owner.id,'[DIRECTOR_PROJECT]',sourceScript,JSON.stringify([sourceEpisode])]);
    const linked=await gatewayAction('project-link-director',{projectId,directorProjectId:directorId},owner);
    assert.equal(linked.status,200,JSON.stringify(linked.body));
    const beforeLinkedRead=await cloudState();
    assert.deepEqual((await read(owner)).body.episodes[0].prompts[0].durationEstimate,timing45);
    assert.deepEqual(await cloudState(),beforeLinkedRead);
    const directorUpdate={scope:'director-sync',updates:{script:sourceScript,episodes:[sourceEpisode]}};
    await rejectsUpgrade('project-update',directorUpdate);
    const intentionalSync=await gatewayAction('project-update',{projectId,...protocol,...directorUpdate},owner);
    assert.equal(intentionalSync.status,200,JSON.stringify(intentionalSync.body));
    assert.deepEqual(intentionalSync.body.episodes[0].prompts[0].durationEstimate,downgraded);

    const directorIdentity={projectId:directorId,directorProjectId:directorId};
    const latestDirector=async()=>{
      const {name,script,episodes}=await cloudState(directorId);
      return {name,script,episodes};
    };
    const previousDirector=await latestDirector();
    const director45=await gatewayAction('director-version-publish',{...directorIdentity,...protocol,submissionId:'current-publish-45',
      base:previousDirector,updates:{episodes:snapshotWith45}},owner);
    assert.equal(director45.status,200,JSON.stringify(director45.body));
    const latest45=await latestDirector();
    await rejectsUpgrade('director-version-publish',{...directorIdentity,submissionId:'legacy-publish-30',base:latest45,updates:{episodes:previousDirector.episodes}});
    const versions=await gatewayAction('director-version-list',directorIdentity,owner);
    const baseline=versions.body.versions.find(version=>version.status==='baseline');
    await rejectsUpgrade('director-version-restore',{...directorIdentity,versionId:baseline.id,mode:'restore',currentDocument:latest45});

    const {Y,LIVE_PROTOCOL,readDocument,editDocument}=await import('../shared/directorSharedDocument.mjs');
    const initialLive=await gatewayAction('director-live-sync',{...directorIdentity,protocol:LIVE_PROTOCOL},owner);
    assert.equal(initialLive.status,200,JSON.stringify(initialLive.body));
    const live=new Y.Doc();
    try {
      const {epoch,vector,update}=initialLive.body;
      Y.applyUpdate(live,Buffer.from(update,'base64'));
      const current=readDocument(live),edited=structuredClone(current);
      edited.episodes[0].prompts[0].durationEstimate=downgraded;
      editDocument(live,current,edited);
      const delta=Buffer.from(Y.encodeStateAsUpdate(live,Buffer.from(vector,'base64'))).toString('base64');
      await rejectsUpgrade('director-live-sync',{...directorIdentity,protocol:LIVE_PROTOCOL,epoch,update:delta,updateId:randomUUID()});
    } finally { live.destroy(); }

    const shareId=randomUUID();
    await pool.query('insert into collab_projects(id,name,owner_id,genre,episodes) values($1,$2,$3,$4,$5)',
      [shareId,'隔离本机共享项目',owner.id,'[COLLAB_PROJECT]',JSON.stringify(snapshotWith45)]);
    const shareState=await gatewayAction('project-local-state',{projectId:shareId},owner);
    assert.equal(shareState.status,200,JSON.stringify(shareState.body));
    await rejectsUpgrade('project-local-share',{projectId:shareId,requestId:randomUUID(),revision:shareState.body.revision,
      invitation:{username:collaborator.username,role:'collaborator'},project:{id:shareId,name:'隔离本机共享项目',episodes:previousDirector.episodes},assets:[],media:[]});

    console.log(JSON.stringify({jsonbRoundTrip:true,oldPromptPreserved:true,referenceSeatsPreserved:true,collaboratorReceipt:true,
      unauthorizedWritesDenied:true,manualProtection:true,protectedModelAndOutputSettingsSynced:true,alignedReset:true,staleProofRejected:true,
      mixedEstimateVersions:true,malformedEstimateRejected:true,reestimateV3:true,oldReadAndLinkedRefreshSafe:true,
      legacySingleBatchFullAndPartialPublicationProtected:true,legacyProjectAndDirectorSnapshotsProtected:true,legacyBindingProtected:true,
      legacyDirectorPublishRestoreAndDeltaProtected:true,legacyLocalToCloudShareProtected:true,
      legacy15And30StillWritable:true,currentClientCanReestimateTo30:true,authenticatedHttp:true,paidRequests:0}));
  } finally {
    if(gateway?.listening){
      const closed=once(gateway,'close');
      gateway.close();
      gateway.closeAllConnections();
      await closed;
    }
    await pool.end();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
