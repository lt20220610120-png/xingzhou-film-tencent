const {randomUUID}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const {verifiedDataFile,containedDirectory}=require('./workspace-file.cjs');
const {writeJsonAtomic}=require('./atomic-json.cjs');
const {revisionOf,editVersions,episodeSources}=require('./editing-workspace.cjs');
const {editingProjectStore,assembleEntry,replaceEntrySources,attachEditingMedia,readJson,readOptional}=require('./editing-project-store.cjs');
const {assertEditingAccess,editingMediaTag,editingMediaIdentity,editingLibrary,materializeEditingAsset,viewOfMaterial}=require('./editing-library.cjs');
const {discoverOpenFilm,startEditingStudio,loadFilmParser}=require('./editing-openfilm.cjs');
const {deliverEditing}=require('./editing-delivery.cjs');
const {derivePlatformVersion}=require('./editing-derivatives.cjs');
const {createEditingView}=require('./editing-view.cjs');
const {transcribeFilm,writeVtt,filmCues}=require('./editing-caption.cjs');
const {prepareEditingPreset}=require('./editing-preset.cjs');
const {applyEditingProposal,reviewFilm}=require('./editing-operations.cjs');
const {editingConversation,parsed}=require('./editing-assistant.cjs');

function describeEdit(edit){
 if(edit.kind==='insert')return '插入 '+edit.materialId+'，素材 '+edit.from+'–'+edit.to+' 秒，时间轴 '+edit.at+' 秒';
 if(edit.kind==='trim')return '调整片段 '+edit.clipId+' 的入出点至 '+edit.from+'–'+edit.to+' 秒';
 if(edit.kind==='volume')return '调整片段 '+edit.clipId+' 的音量为 '+Math.round(edit.volume*100)+'%';
 return '检查编辑指令';
}

const settingsFilename='editing-studio-location.json';
const builtInSkills=[['domestic','国内短剧'],['company','公司下沉剧'],['overseas','海外短剧'],['review','内容质检']];
const allowed=new Set(['load','close','choose-installation','probe-installation','add-version','add-entry','import-skill','open','bounds',
 'pop-out','sync','accept','export','derive','chat','configure','share','download','place','captions','review','apply','disconnect','import-audio','show-deliveries','preset']);
function createProjectEditing(env){
 let scope,serial=Promise.resolve();
 const installationCache=new Map();
 const queue=work=>{const next=serial.then(work,work);serial=next.catch(()=>{});return next;};
 function revoke(waitForJobs=false){
  const old=scope;
  scope=null;
  old?.controller.abort(Error('剪辑工作区已离开'));
  old?.view?.close();
  clearInterval(old?.lease);
  old?.opening?.abort();
  if(!old)return Promise.resolve();
  return Promise.allSettled([old.studio?.stop(),...(waitForJobs?old.jobs:[])]).then(()=>{});
 }
 const same=(scopeValue,input)=>scopeValue?.clientId===input.clientId&&scopeValue?.projectId===input.projectId&&scopeValue?.storyboardVersionId===input.storyboardVersionId;
 const report=(ctx,change)=>{if(scope===ctx)env.notify({clientId:ctx.clientId,...change});};
 function checkScope(ctx){
  ctx.signal.throwIfAborted();
  if(scope!==ctx||ctx.owner!==env.account()||env.directory()!==ctx.dataDir||env.storageLocked())throw Error('项目、账号或资料目录已变化');
 }
 async function checkAccess(ctx,{write=false,full=false}={}){
  checkScope(ctx);
  const raw=await env.getProject(ctx.projectId,{accessOnly:!full});
  checkScope(ctx);
  assertEditingAccess(raw,ctx.owner,{write});
  return full?env.projectVersion(raw,ctx.storyboardVersionId):raw;
 }
 async function install(ctx,{refresh=false}={}){
  const saved=await readJson(path.join(ctx.dataDir,settingsFilename));
  const key=saved?.path||'auto';
  if(refresh)installationCache.delete(key);
  if(!installationCache.has(key)){
   installationCache.set(key,discoverOpenFilm({preferredPath:saved?.path,execPath:process.execPath}));
  }
  return installationCache.get(key);
 }
 async function library(ctx,fresh=false){
  if(!fresh&&ctx.library)return ctx.library;
  const project=await checkAccess(ctx,{full:true});
  const [media,assets,ledger,index]=await Promise.all([env.listMedia(ctx.projectId),env.listAssets(ctx.projectId),env.ledger(ctx),ctx.store.read()]);
  const result=await editingLibrary(project,env.jobs(),media,assets,ledger);
  for(const row of index.audio||[]){
   try{const filePath=await verifiedDataFile(path.resolve(ctx.store.root,row.relative),ctx.store.root);
    result.materials.push({identity:row.id,label:row.title,category:row.category,filePath,kind:'audio'});
   }catch{/* 移动后文件缺失时不显示失效素材 */}
  }
  checkScope(ctx);
  ctx.library={...result,project,media};
  return ctx.library;
 }
 async function init(input){
  if(!/^[a-z0-9:-]{1,100}$/i.test(String(input.clientId))||typeof input.projectId!=='string'||!input.projectId)throw Error('请先打开项目');
  if(same(scope,input))return scope;
  await revoke();
  const owner=env.account();
  if(!owner||env.storageLocked())throw Error('请先登录行舟影视');
  const controller=new AbortController(),ctx={clientId:input.clientId,projectId:input.projectId,
   storyboardVersionId:input.storyboardVersionId,owner,dataDir:env.directory(),controller,signal:controller.signal,jobs:new Set()};
  scope=ctx;
  try{await checkAccess(ctx);ctx.store=await editingProjectStore(ctx,ctx.dataDir);checkScope(ctx);return ctx;}
  catch(error){if(scope===ctx)await revoke();throw error;}
 }
 async function info(ctx){
  const [lib,index,installation]=await Promise.all([library(ctx,true),ctx.store.read(),install(ctx)]);
  const status=await Promise.all(lib.episodes.map(async row=>{
   const entry=await ctx.store.entry('episode:'+row.number,'episodes');
   const {render,...editing}=await ctx.store.entryStatus(entry);
   const {text,...episode}=row;
   return {...episode,...editing};
  }));
  const shares=lib.media.flatMap(row=>{
   const id=editingMediaIdentity(row.note);
   if(!id||id[0]!==ctx.storyboardVersionId)return [];
   return [{id:row.id,versionId:id[1],entryId:id[2],filename:row.filename,url:row.url,createdAt:row.createdAt}];
  });
  return {episodes:status,versions:editVersions(index.versions),entries:index.entries,derivations:index.derivations||{},
   materials:lib.materials.map(viewOfMaterial),skills:[...builtInSkills.map(([id,title])=>({id,title})),...index.skills.map(({id,title})=>({id,title}))],
   installation:installation?{version:installation.version}:null,shares,cloud:lib.project.storageMode!=='local',
   editable:!(lib.project.locked||lib.project.is_locked)};
 }
 async function entryFor(ctx,input){
  const id=input.entryId,version=input.versionId,records=await ctx.store.read();
  if(version==='episodes'){
   const data=await library(ctx);
   if(!data.episodes.some(row=>'episode:'+row.number===id))throw Error('集数不属于当前项目');
  }else if(!(records.entries[version]||[]).some(row=>row.id===id))throw Error('剪辑条目不存在');
  return ctx.store.entry(id,version);
 }
 const verifyLocal=ctx=>()=>checkScope(ctx);
 const getFile=(ctx,row)=>materializeEditingAsset(row,{dataDir:ctx.dataDir,mediaDir:env.mediaDir(),download:env.download});
 async function pickLatest(ctx,entry,episode,probe,data){
  const chosen=data.groups.filter(group=>group.episode===episode&&group.shotId).flatMap(group=>group.latest?[group.latest]:[]);
  const clips=[];
  for(const row of chosen){
   checkScope(ctx);
   const attached=await attachEditingMedia(entry,{...row,identity:(row.localResult?'job:':'media:')+row.id},r=>getFile(ctx,r));
   const metadata=await probe.read(attached.file,'video');
   if(!metadata?.duration)throw Error(row.label+' 的视频时长不可读');
   clips.push({source:attached.relative,shotId:row.shotId,label:row.label,duration:metadata.duration/1000000});
  }
  return clips;
 }
 async function ensureTimeline(ctx,entry,parser){
  if((await ctx.store.entryStatus(entry)).ready)return;
  const lib=await library(ctx,true);
  const episode=entry.versionId==='episodes'?Number(entry.id.split(':')[1]):null;
  const hasVideo=episode&&lib.groups.some(group=>group.episode===episode&&group.shotId&&group.latest);
  const probe=hasVideo?await env.probe(ctx.dataDir):null;
  try{
   const clips=probe?await pickLatest(ctx,entry,episode,probe,lib):[];
   const title=episode?'第'+episode+'集':(await ctx.store.read()).entries[entry.versionId].find(row=>row.id===entry.id).title;
   await assembleEntry({entry,clips,title,aspect:lib.project.aspectRatio,parser,guard:verifyLocal(ctx)});
  }finally{probe?.close();}
 }
 async function runText(ctx,{text,signal,images,model}){
  await checkAccess(ctx,{write:true});
  return env.text({model,text,images,signal:signal?AbortSignal.any([ctx.signal,signal]):ctx.signal});
 }
 async function disconnect(ctx){
  clearInterval(ctx.lease);ctx.lease=null;
  ctx.view?.close();ctx.view=null;
  ctx.opening?.abort(Error('已切换剪辑条目'));
  const old=ctx.studio;ctx.studio=null;ctx.entry=null;
  await old?.stop();
 }
 async function connect(ctx,input){
  const entry=await entryFor(ctx,input);
  const installation=await install(ctx);
  if(!installation)return {connected:false};
  await disconnect(ctx);
  checkScope(ctx);
  const parser=await loadFilmParser(installation);
  await ensureTimeline(ctx,entry,parser);
  const opening=new AbortController();
  ctx.opening=opening;
  const studio=await startEditingStudio({installation,projectDir:entry.dir,signal:AbortSignal.any([ctx.signal,opening.signal]),ask:value=>runText(ctx,value)});

  try{
   checkScope(ctx);
   ctx.studio=studio;ctx.entry=entry;
   ctx.view=createEditingView({...env.viewOptions(),studio,onLost:()=>{
    if(scope===ctx&&ctx.studio===studio){
     report(ctx,{connectionError:'OpenFilm 编辑器已停止，请重试连接'});
     void disconnect(ctx).catch(()=>{});
    }
   },authorizeWrite:()=>checkAccess(ctx,{write:true}),models:async()=>{
    await checkAccess(ctx,{write:true});
    return env.models?.()||[];
   }});
   ctx.view.bounds(ctx.rect);
   await ctx.view.ready;
   checkScope(ctx);
   if(ctx.library?.project.storageMode!=='local'){
    let checking=false;
    ctx.lease=setInterval(()=>{
     if(checking)return;
     checking=true;
     void checkAccess(ctx,{write:true}).catch(error=>{
      const status=Number(error.status||error.statusCode);
      if(scope===ctx&&[403,404,410,423].includes(status)){
       report(ctx,{unavailable:error.message});
       ctx.proposal=null;
       return revoke().catch(()=>{});
      }
     }).finally(()=>{checking=false;});
    },2500);
    ctx.lease.unref();
   }
   return {connected:true,version:installation.version};
  }catch(error){await disconnect(ctx);await studio.stop();throw error;}
 }
 async function render(ctx,entry,selection,skill,installation){
  const using=ctx.studio&&ctx.entry?.dir===entry.dir?ctx.studio:null;
  const studio=using||await startEditingStudio({installation,projectDir:entry.dir,signal:ctx.signal});
  const before=await ctx.store.entryStatus(entry);
  try{
   const result=await deliverEditing({runtime:studio,entry,selection,skill,signal:ctx.signal,
    onProgress:progress=>report(ctx,{progress})});
   const video=result.outputs.find(row=>row.kind==='video'&&path.extname(row.file).toLowerCase()==='.mp4');
   checkScope(ctx);
   const meta=await readJson(entry.manifest)||{};
   if(video)await writeJsonAtomic(entry.manifest,{...meta,render:path.relative(entry.dir,video.file),renderRevision:before.revision});
   return result;
  }finally{if(!using)await studio.stop();}
 }
 async function preset(ctx,entry,parser,installation,input){
  const active=ctx.studio&&ctx.entry?.dir===entry.dir?ctx.studio:null;
  const studio=active||await startEditingStudio({installation,projectDir:entry.dir,signal:ctx.signal});
  try{return await prepareEditingPreset({ctx,entry,studio,parser,installation,skill:input.skill,library:await library(ctx),
   getFile:row=>getFile(ctx,row),probe:(file,kind)=>env.duration(ctx.dataDir,file,kind),guard:verifyLocal(ctx)});}
  finally{if(!active)await studio.stop();}
 }
 async function platform(ctx,input,installation){
  const lib=await library(ctx,true),index=await ctx.store.read(),
   edition=editVersions(index.versions).find(item=>item.id===input.versionId&&item.kind==='platform');
  if(!edition)throw Error('请选择 30 秒或 45 秒分集');
  const parser=await loadFilmParser(installation);
  const states={},episodes=[];
  for(const row of lib.episodes){
   const current=await ctx.store.entry('episode:'+row.number,'episodes'),state=await ctx.store.entryStatus(current);
   if(row.total||state.manual||state.renderCurrent)episodes.push(row);
   if(state.manual||state.accepted)states[current.id]={manual:true};
   if(state.render&&state.renderCurrent){
    try{states[current.id]={render:await verifiedDataFile(path.resolve(current.dir,state.render),current.dir)};}
    catch{/* 可从已保存的剪辑工程重新导出 */ }
   }
  }
  const sources=episodeSources(episodes.map(row=>({number:row.number,ready:row.total>0&&row.finished===row.total})),states);
  const probe=await env.probe(ctx.dataDir);
  try{
   return await derivePlatformVersion({sources,edition,store:ctx.store,parser,aspect:lib.project.aspectRatio,guard:verifyLocal(ctx),
    resolveSource:async row=>{
     const current=await ctx.store.entry('episode:'+row.episode,'episodes');
     await ensureTimeline(ctx,current,parser);
     if(row.mode==='assemble')await preset(ctx,current,parser,installation,input);
     const film=parser.readFilmFile(await readOptional(current.film)).doc;
     const file=row.render||(await render(ctx,current,['mp4'],input.skill,installation)).outputs.find(output=>output.kind==='video')?.file;
     if(!file)throw Error('第'+row.episode+'集主体剪辑未完成');
     const media=await probe.read(file,'video');
     if(!media?.duration)throw Error('第'+row.episode+'集的成片不可读');
     return {file,directory:current.dir,film,duration:media.duration/1000000,cues:await filmCues(current,film),cuts:film.tracks.flatMap(track=>track.clips.filter(clip=>/\.(?:mp4|mov|webm)$/i.test(clip.src)).map(clip=>clip.at))};
    }});
  }finally{probe.close();}
 }
 async function place(ctx,input,entry,parser){
  const lib=await library(ctx,true),asset=lib.materials.find(row=>row.identity===input.materialId);
  if(!asset)throw Error('所选素材不属于当前项目');
  const attached=await attachEditingMedia(entry,asset,row=>getFile(ctx,row));
  const html=await readOptional(entry.film),read=parser.readFilmFile(html);
  if(read.problems.length)throw Error('工程有待核对的时间轴');
  const duration=asset.kind==='image'?3:await env.duration(ctx.dataDir,attached.file,asset.kind);
  const at=(await ctx.view?.playhead()??0)/1000;
  if(ctx.entry?.dir!==entry.dir||!ctx.studio)throw Error('请先打开当前剪辑工程');
  const clip={id:'asset-'+revisionOf(asset.identity+Date.now()).slice(0,20),src:attached.relative,at,time:[0,duration],attrs:{title:asset.label||'素材'}};
  checkScope(ctx);
  await ctx.studio.projectRequest('edit',{method:'POST',body:{base:revisionOf(html).slice(0,16),ops:[
   {op:'insert',newTrack:0,newTrackAttrs:{title:asset.kind==='audio'?'声音素材':'素材'},clip},
  ]}});
  return {placed:true};
 }
 async function addCaptions(ctx,entry,installation,input,html,film){
    if(film.tracks.some(track=>track.captions))throw Error('已有字幕轨，已保留现有字幕');
    let cues=await transcribeFilm({film,entry,installation,skill:input.skill,signal:ctx.signal});
    if(input.proofread&&cues.length){
     const lib=await library(ctx),number=Number(entry.id.split(':')[1]),evidence=lib.episodes.find(row=>row.number===number)?.text||lib.script.slice(0,40000);
     const base=cues.map(({text})=>text);
     const correction=parsed(await runText(ctx,{signal:ctx.signal,text:'按剧本核对同音错字，只修明确听写错误。保留句数、顺序、口语，不补写漏说的剧本文字。输出 {"lines":["校字"]}。\n'+
      JSON.stringify({script:evidence,lines:base})}));
     if(!Array.isArray(correction?.lines)||correction.lines.length!==cues.length)throw Error('模型未按原有字幕逐句校字，请重试或直接转写');
     cues=cues.map((row,i)=>{
      const candidate=correction.lines[i];
      const count=value=>[...value].length;
      return typeof candidate==='string'&&Math.abs(count(candidate)-count(row.text))<=2?{...row,text:candidate.trim()||row.text}:row;
     });
    }
    const src=await writeVtt(entry,cues);
    checkScope(ctx);
    await ctx.studio.projectRequest('edit',{method:'POST',body:{base:revisionOf(html).slice(0,16),ops:[
     {op:'captions',captions:{src,label:'原声字幕',kind:'subtitles',srclang:input.skill==='overseas'?undefined:'zh'}},
    ]}});
    return {cues:cues.length};
 }
 async function handle(input){
  if(!allowed.has(input.action))throw Error('剪辑操作无效');
  if(input.action==='close'){if(same(scope,input))await revoke();return true;}
  if(input.action==='disconnect'){if(same(scope,input))await disconnect(scope);return true;}
  if(input.action==='open'&&same(scope,input)&&scope.opening&&!scope.studio)scope.opening.abort(Error('已切换剪辑条目'));
  if(input.action==='bounds'){if(same(scope,input)){scope.rect=input.rect;scope.view?.bounds(input.rect);}return true;}
  if(input.action==='load')return queue(async()=>info(await init(input)));
  const ctx=scope;
  if(!same(ctx,input))throw Error('请先打开剪辑工作区');
  if(input.action==='pop-out'){await checkAccess(ctx,{write:true});return ctx.view?.popOut();}
  const doing=queue(async()=>{
   await checkAccess(ctx,{write:!['download','probe-installation','show-deliveries','review'].includes(input.action)});
   if(input.action==='configure')return true;
   if(input.action==='probe-installation'){await install(ctx,{refresh:true});return info(ctx);}
   if(input.action==='choose-installation'){
    ctx.view?.bounds(null);
    const selected=await env.chooseInstallation();
    if(!selected)return null;
    if(!await discoverOpenFilm({preferredPath:selected,execPath:process.execPath}))throw Error('所选位置没有可用的 OpenFilm 0.5.x');
    checkScope(ctx);
    await writeJsonAtomic(path.join(ctx.dataDir,settingsFilename),{path:selected});
    return info(ctx);
   }
   if(input.action==='add-version')return ctx.store.changeVersion(input);
   if(input.action==='add-entry')return ctx.store.createEntry(input);
   if(input.action==='import-audio'){
    ctx.view?.bounds(null);
    const paths=await env.chooseAudio();
    if(!paths.length)return {imported:0};
    const folder=await containedDirectory(ctx.store.root,['audio']);
    const index=await ctx.store.read();
    index.audio||=[];
    let imported=0;
    for(const source of paths){
     checkScope(ctx);
     const extension=path.extname(source).toLowerCase(),stat=await fs.stat(source);
     if(!/^\.(?:wav|mp3|m4a|aac|ogg|flac)$/i.test(extension)||!stat.isFile()||!stat.size||stat.size>128*1024*1024)continue;
     const digest=await require('./file-digest.cjs').sha256File(source,{signal:ctx.signal});
     const name=digest+extension,id='audio:'+digest;
     if(index.audio.some(row=>row.id===id))continue;
     await fs.copyFile(source,path.join(folder,name),require('node:fs').constants.COPYFILE_EXCL).catch(error=>{if(error.code!=='EEXIST')throw error;});
     index.audio.push({id,title:path.basename(source,extension),category:input.category==='sfx'?'音效':'配乐',relative:'audio/'+name});
     imported++;
    }
    checkScope(ctx);
    await ctx.store.save(index);ctx.library=null;
    return {imported};
   }
   if(input.action==='import-skill'){
    ctx.view?.bounds(null);
    const skill=await env.chooseSkill();
    if(!skill)return null;
    checkScope(ctx);
    return ctx.store.importSkill(skill.name,skill.content);
   }
   if(input.action==='chat'){
    const lib=await library(ctx,true),index=await ctx.store.read();
    const text=String(input.text||'').trim().slice(0,16000);
    if(!text)throw Error('请输入剪辑指令');
    const installation=await install(ctx),entry=ctx.entry;
    const html=entry?await readOptional(entry.film):null;
    const film=html&&installation?(await loadFilmParser(installation)).readFilmFile(html).doc:null;
    const named=index.skills.find(row=>row.title&&text.includes(row.title));
    const skill=named?.id||(/海外|出海|英语/.test(text)?'overseas':/下沉|县城/.test(text)?'company':/检查|质检/.test(text)?'review':input.skill||'domestic');
    const rule=index.skills.find(row=>row.id===skill)?.content||(builtInSkills.some(([id])=>id===skill)?await env.readSkill(skill):'');
    if(film&&/^检查剪辑[。！!]?$/u.test(text)){
     const audit=await reviewFilm({film,entry,installation,signal:ctx.signal,isCurrent:verifyLocal(ctx)});
     ctx.proposal=null;
     return {text:audit.issues.length?audit.issues.slice(0,12).map(row=>row.at.toFixed(2)+' 秒 '+row.issue).join('\n'):'未发现字幕重叠、重复片段或黑画面',proposal:null};
    }
    const captions=/^(?:离线)?(?:逐词)?转写(?:字幕)?(?:并校字)?[。！!]?$/u.test(text);
    const arrange=/^(?:按|用)(?:国内短剧|公司下沉剧|海外短剧)(?:风格)?装配(?:工程)?[。！!]?$/u.test(text);
    if(film&&(captions||arrange)){
     const summary=captions?'离线转写当前时间轴声音并新增原声字幕轨。现有字幕轨会保留。':'按「'+builtInSkills.find(([id])=>id===skill)?.[1]+'」整理当前工程，保留已手调片段与已有锁定轨道。';
     ctx.proposal={id:randomUUID(),base:revisionOf(html),entry:entry.dir,action:captions?'captions':'preset',skill,proofread:text.includes('校字')};
     return {text:summary,proposal:{id:ctx.proposal.id,count:1,summary:[summary]}};
    }
    const request=await editingConversation({library:lib,film,rule,text,history:input.history,playhead:await ctx.view?.playhead(),
     signal:ctx.signal,ask:value=>runText(ctx,value),install:installation,getFile:row=>getFile(ctx,row)});
    checkScope(ctx);
    ctx.proposal=entry&&request.edits.length&&html?{...request,entry:entry.dir,base:revisionOf(html)}:null;
    return {text:request.text,proposal:ctx.proposal?{id:request.id,count:request.edits.length,summary:request.edits.map(describeEdit)}:null};
   }
   if(input.action==='download'){
    const lib=await library(ctx,true),asset=lib.media.find(row=>row.id===input.mediaId&&editingMediaIdentity(row.note)?.[0]===ctx.storyboardVersionId);
    if(!asset)throw Error('找不到当前提示词版本的共享成片');
    ctx.view?.bounds(null);
    return env.saveShared(asset);
   }
   const installation=await install(ctx);
   if(!installation)throw Error('请先连接本机 OpenFilm');
   if(input.action==='open')return connect(ctx,input);
   if(input.action==='derive')return platform(ctx,input,installation);
   const entry=await entryFor(ctx,input),parser=await loadFilmParser(installation);
   if(input.action==='captions'||input.action==='review'||input.action==='apply'){
    if(!ctx.studio||ctx.entry?.dir!==entry.dir)throw Error('请先打开当前剪辑工程');
    const html=await readOptional(entry.film),film=parser.readFilmFile(html).doc;
    if(!film)throw Error('OpenFilm 工程无法解析');
    if(input.action==='review')return reviewFilm({film,entry,installation,signal:ctx.signal,isCurrent:verifyLocal(ctx)});
    if(input.action==='apply'){
     const proposal=ctx.proposal;
     if(!proposal||proposal.id!==input.proposalId||proposal.entry!==entry.dir)throw Error('剪辑建议已失效');
     if(revisionOf(html)!==proposal.base)throw Error('时间轴已变化，请重新生成建议');
     const result=proposal.action==='preset'?await preset(ctx,entry,parser,installation,proposal):proposal.action==='captions'?
      {applied:(await addCaptions(ctx,entry,installation,proposal,html,film)).cues}:
      await applyEditingProposal({entry,parser,studio:ctx.studio,proposal,library:await library(ctx,true),
       getFile:row=>getFile(ctx,row),probe:(file,kind)=>env.duration(ctx.dataDir,file,kind),guard:verifyLocal(ctx)});
     ctx.proposal=null;return result;
    }
    return addCaptions(ctx,entry,installation,input,html,film);
   }
   if(input.action==='preset')return preset(ctx,entry,parser,installation,input);
   if(input.action==='show-deliveries'){
    const dir=await containedDirectory(entry.dir,['deliveries']);
    return env.openDirectory(dir);
   }
   if(input.action==='place')return place(ctx,input,entry,parser);
   if(input.action==='sync'){
    if(entry.versionId!=='episodes')throw Error('剧集工作区才支持定点同步原镜头');
    const data=await library(ctx,true),episode=Number(entry.id.split(':')[1]);
    const probe=await env.probe(ctx.dataDir);
    try{
     const clips=await pickLatest(ctx,entry,episode,probe,data);
     return replaceEntrySources({entry,next:Object.fromEntries(clips.map(row=>[row.shotId,row])),parser,guard:verifyLocal(ctx),studio:ctx.entry?.dir===entry.dir?ctx.studio:null});
    }finally{probe.close();}
   }
   if(input.action==='accept'){
    const state=await ctx.store.entryStatus(entry);
    if(!state.ready)throw Error('本集还没有剪辑工程');
    const meta=await readJson(entry.manifest)||{};
    await writeJsonAtomic(entry.manifest,{...meta,accepted:state.revision});return true;
   }
   if(input.action==='export'){
    const entries=input.all?(input.versionId==='episodes'?(await library(ctx)).episodes.map(row=>'episode:'+row.number):
     ((await ctx.store.read()).entries[input.versionId]||[]).map(row=>row.id)):[input.entryId];
    let completed=0,errors=[];
    for(const id of entries)try{
     const selected=await entryFor(ctx,{...input,entryId:id});
     await ensureTimeline(ctx,selected,parser);
     const out=await render(ctx,selected,input.formats,input.skill,installation);
     completed+=out.outputs.length;errors.push(...out.errors);
    }catch(error){if(ctx.signal.aborted)throw error;errors.push(error.message);}
    return {completed,errors};
   }
   if(input.action==='share'){
    if(await env.isLocal(ctx.projectId))throw Error('本机项目不上传剪辑成果');
    const state=await ctx.store.entryStatus(entry);
    if(!state.render||!state.renderCurrent)throw Error('请先导出当前剪辑的 MP4');
    const file=await verifiedDataFile(path.resolve(entry.dir,state.render),entry.dir);
    const note=editingMediaTag(ctx.storyboardVersionId,entry.versionId,entry.id);
    const content=revisionOf(state.render);
    const sameResult=(await env.listMedia(ctx.projectId)).find(row=>row.note===note+' '+content&&row.kind==='video');
    if(sameResult)return sameResult;
    checkScope(ctx);
    return env.upload({projectId:ctx.projectId,filePath:file,kind:'video',note:note+' '+content},()=>checkAccess(ctx,{write:true}),ctx.signal);
   }
   throw Error('剪辑操作无效');
  });
  ctx.jobs.add(doing);
  try{return await doing;}finally{ctx.jobs.delete(doing);}
 }
 return {handle,revoke};
}
module.exports={createProjectEditing};
