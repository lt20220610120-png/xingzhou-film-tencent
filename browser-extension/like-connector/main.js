// Chrome serializes this function into the selected top-level document. It has no window messaging API.
async function ustoriWorkbench(action,command,detail) {
  const SITE='https://www.ustori.com';
  const assets={main:'/static/main-BbiT6Ux-.js',client:'/static/likecanvas-CqOnRegi.js',models:'/static/videoModelDefaults-CRu_bqDq.js'};
  const kinds=['image','video','audio'];
  const unref=(value)=>value?.__v_isRef?value.value:value;
  const ok=(value)=>({ok:true,value});
  const sleep=(ms)=>new Promise(resolve=>setTimeout(resolve,ms));
  const visiblePage=()=>`${location.origin}${location.pathname}`;
  const project=()=>/^\/projects\/([a-f0-9]{24})\/?$/.exec(location.pathname)?.[1];
  const stop=(message)=>{throw Object.assign(new Error('UStori 工作台校验失败'),{ustoriMessage:message});};
  const empty=(value)=>value==null || value==='';
  const readyNumber=(value)=>Number.isSafeInteger(value) && value>=0;
  const id=(value)=>typeof value==='string' && /^[\w.-]{1,128}$/.test(value);
  const watched=new Set();
  const workbenches=[];

  function walk(vnode,visit) {
    if (!vnode || typeof vnode!=='object' || watched.has(vnode)) return;
    watched.add(vnode);
    if (vnode.component && !vnode.component.isUnmounted) {
      visit(vnode.component,vnode);
      walk(vnode.component.subTree,visit);
    }
    if (vnode.suspense?.activeBranch) walk(vnode.suspense.activeBranch,visit);
    if (Array.isArray(vnode.children)) vnode.children.forEach(child=>walk(child,visit));
  }

  function choices(rule,kind) {
    if (Array.isArray(rule?.options)) {
      const values=rule.options.map(entry=>entry && typeof entry==='object'?entry.value:entry);
      return [...new Set(values.map(value=>kind==='seconds' && typeof value==='string' && /^\d+$/.test(value)?Number(value):value))];
    }
    if (kind==='seconds' && rule?.type==='number' && readyNumber(rule.min) && readyNumber(rule.max) && rule.max>=rule.min && rule.max<=300
      && readyNumber(rule.step) && rule.step>0) {
      return Array.from({length:Math.floor((rule.max-rule.min)/rule.step)+1},(_,index)=>rule.min+index*rule.step);
    }
    return [];
  }

  function intersect(lists) {
    return lists[0]?.filter(value=>lists.every(list=>list.includes(value))) ?? [];
  }

  function modelOptions(model,modelContext,resolve) {
    const label=String(modelContext.getVideoModelBaseLabel?.(model) ?? model.label ?? '').trim();
    if (!/^seedance\s+2\.5(?:\s+flash)?$/i.test(label) || !id(model.value) || !model.t2v || !model.reference) return null;
    function mode(mode,params={}) {
      if (!model.api_controls?.[model[mode]]) return null;
      return resolve(model,{videoCategory:mode==='reference'?'image_ref':'t2v',params},mode);
    }
    const text=mode('t2v'),reference=mode('reference');
    if (!text?.args || !reference?.args || reference.hubProfile?.defaultConflict) return null;
    const raws=reference.hubProfile?.references;
    if (!raws) return null;
    const maxReferences={};
    for (const kind of kinds) {
      const declared=raws[`${kind}s`] ?? raws[kind];
      if (declared?.supported===false) maxReferences[kind]=0;
      else if (declared?.supported===true && readyNumber(declared.max)) maxReferences[kind]=declared.max;
      else return null;
    }
    if (readyNumber(raws.total?.max)) maxReferences.total=raws.total.max;
    else if (readyNumber(raws.max_total)) maxReferences.total=raws.max_total;
    const resolutions=intersect([text,reference].map(row=>choices(row.args.resolution))).filter(value=>typeof value==='string' && /^\d{2,4}p$/.test(value));
    const aspectRatios=intersect([text,reference].map(row=>choices(row.args.aspect_ratio))).filter(value=>typeof value==='string' && /^\d{1,3}:\d{1,3}$/.test(value));
    if (!resolutions.length || !aspectRatios.length) return null;
    const durationByResolution={};
    for (const resolution of resolutions) {
      const supported=aspectRatios.flatMap(aspect_ratio=>['t2v','reference'].map(name=>{
        const adjusted=mode(name,{resolution,aspect_ratio});
        if (!choices(adjusted?.args.resolution).includes(resolution) || !choices(adjusted?.args.aspect_ratio).includes(aspect_ratio)) return [];
        return choices(adjusted?.args.duration,'seconds');
      }));
      const legal=intersect(supported).filter(value=>Number.isInteger(value) && value>=1 && value<=300).sort((a,b)=>a-b);
      if (legal.length) durationByResolution[resolution]=legal;
    }
    const supportedResolutions=Object.keys(durationByResolution);
    const allowedSeconds=[...new Set(Object.values(durationByResolution).flat())].sort((a,b)=>a-b);
    if (!supportedResolutions.length || !allowedSeconds.length) return null;
    return {id:model.value,name:/flash$/i.test(label)?'Seedance 2.5 flash':'Seedance 2.5',allowedSeconds,aspectRatios,resolutions:supportedResolutions,durationByResolution,maxReferences};
  }

  try {
    if (location.origin!==SITE || window.top!==window) return {ok:false};
    const projectId=project();
    if (!projectId) return action==='inspect'?ok({url:visiblePage(),ready:false,error:'当前在 UStori 项目列表页，请先进入具体项目并打开目标画布。'}):{ok:false};
    const vue=document.querySelector('#app')?.__vue_app__;
    walk(vue?._container?._vnode ?? vue?._instance?.vnode,(component)=>{
      if (component.type?.__name==='Workbench') workbenches.push(component);
    });
    if (workbenches.length!==1) stop();
    const workbench=workbenches[0];
    const contexts={};
    for (const key of Reflect.ownKeys(workbench.provides??{})) {
      const name=/^Symbol\(workbench-([a-z-]+)-context\)$/.exec(String(key))?.[1];
      if (name) contexts[name]=workbench.provides[key];
    }
    const {app,graph,models:catalog,generation,references,overlays,'canvas-menus':menus,'shared-node-content':shared}=contexts;
    if (!app || !graph || !catalog || !generation || unref(app.projectId)!==projectId) stop();
    const selects=[];
    watched.clear();
    walk(workbench.subTree,(component,vnode)=>{
      if (![component.type?.name,component.type?.__name].includes('ElSelect')) return;
      const classes=[vnode.props?.class,component.vnode?.props?.class,component.attrs?.class].flatMap(value=>String(value??'').split(/\s+/));
      if (classes.includes('wb-snapshot-select')) selects.push(component);
    });
    if (selects.length!==1 || !id(unref(selects[0].props?.modelValue)) || unref(selects[0].props?.disabled)===true) stop();
    const select=selects[0];
    const expectedCanvas=unref(select.props.modelValue);
    const canvasName=String(unref(select.setupState?.selectedLabel) || '').slice(0,120);
    // Pin the observed public frontend revision. A future bundle can change model fields or paid request dispatch.
    if (![...document.querySelectorAll('script[type="module"][src]')].some(script=>script.src===SITE+assets.main)) stop();
    const [accountModule,clientModule,modelModule]=await Promise.all(Object.values(assets).map(source=>import(SITE+source)));
    if (typeof accountModule.a!=='function' || typeof accountModule.W!=='function' || typeof modelModule.m!=='function' || !clientModule.w) stop();
    const auth=accountModule.a(), client=clientModule.w;
    if (typeof auth.fetchUser!=='function' || typeof client.authHeaders!=='function') stop();
    if (command && ['validate','validateNode','click','recover'].includes(action)) await auth.fetchUser();
    function activeIdentity() {
      accountModule.W();
      const raw=unref(auth.user)?.id;
      if (unref(auth.userProfileLoadCompleted)!==true || !id(String(raw??'')) || String(workbench.props?.currentUserId??'')!==String(raw)
        || workbench.isUnmounted || select.isUnmounted || unref(select.props.modelValue)!==expectedCanvas || unref(app.projectId)!==projectId || project()!==projectId) stop();
      return String(raw);
    }
    const user=activeIdentity();
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(`xingzhou-film-ustori:${user}`));
    const accountId=[...new Uint8Array(hash)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
    if (activeIdentity()!==user) stop();
    const rawModels=unref(catalog.videoModels);
    const available=action==='inspect' && Array.isArray(rawModels)?rawModels.map(row=>modelOptions(row,catalog,modelModule.m)).filter(Boolean):[];
    const canWrite=unref(app.isReadonly)===false && typeof generation.generateNodeContent==='function' &&
      typeof shared?.persistGraph==='function' && typeof menus?.handleAddNodeFromPane==='function';
    if (action==='inspect') return ok({url:visiblePage(),projectId,canvasId:expectedCanvas,canvasName,accountId,ready:true,canWrite,models:available,structure:assets.main});
    function check(writing) {
      if (Date.now()>=command.deadline || activeIdentity()!==user || accountId!==command.accountId || expectedCanvas!==command.canvasId
        || projectId!==command.projectId || command.projectUrl!==`${SITE}/projects/${projectId}` || writing && (!canWrite || unref(app.isReadonly)!==false)) stop();
    }
    const workbenchPath=`/api/projects/${projectId}/workbench`;
    function readWorkbench(suffix){
      check(false);
      return window.fetch(workbenchPath+suffix,{headers:client.authHeaders(),cache:'no-store',redirect:'error',
        signal:AbortSignal.timeout(Math.max(1,Math.min(10000,command.deadline-Date.now())))});
    }
    function checkModel() {
      const row=(unref(catalog.videoModels)??[]).find(model=>model.value===command.modelId);
      const model=row && modelOptions(row,catalog,modelModule.m);
      const refs=command.references;
      if (!model || !model.durationByResolution[command.resolution]?.includes(command.seconds) || !model.aspectRatios.includes(command.aspectRatio)
        || !Array.isArray(refs) || !kinds.every(kind=>refs.filter(ref=>ref.kind===kind).length<=model.maxReferences[kind])
        || (model.maxReferences.total!=null && refs.length>model.maxReferences.total)) stop();
      if (refs.length) {
        const params={duration:command.seconds,resolution:command.resolution,aspect_ratio:command.aspectRatio};
        const effective=modelModule.m(row,{videoCategory:'image_ref',params},'reference');
        const declarations=effective?.hubProfile?.references;
        if (!declarations || effective.hubProfile.defaultConflict) stop();
        for (const kind of kinds) {
          const count=refs.filter(ref=>ref.kind===kind).length;
          const declared=declarations[`${kind}s`] ?? declarations[kind];
          if (count && (declared?.supported!==true || !readyNumber(declared.max) || count>declared.max || count<(declared.min??0))) stop();
          if (declared?.required && !count) stop();
        }
      }
      return row;
    }
    const nodes=()=>unref(graph.nodes)??[];
    const markerTitle=`行舟影视 ${command.marker}`;
    const marked=(node)=>node?.type==='video' && (node.data?.filmUstoriAttempt===command.marker || node.data?.title===markerTitle);
    const originalPrompt=()=>command.prompt.replace(/\r\n?/g,'\n');
    function matchesPreparedNode(node,edges,sourceIds) {
      return marked(node) && node.data.model===command.modelId &&
        Number(node.data.params?.duration)===command.seconds && node.data.params?.resolution===command.resolution &&
        node.data.params?.aspect_ratio===command.aspectRatio && node.data.prompt?.replace(/\r\n?/g,'\n')===originalPrompt() &&
        sameSources(edges,node.id,sourceIds);
    }
    const active=(nodeId)=>{
      const markedNodes=nodes().filter(marked);
      if (markedNodes.length!==1 || (nodeId && markedNodes[0].id!==nodeId)) stop();
      return markedNodes[0];
    };
    async function snapshot() {
      check(false);
      const response=await readWorkbench('/snapshot/'+encodeURIComponent(expectedCanvas));
      const body=await response.json();
      check(false);
      const content=body?.data?.content;
      if (!response.ok || body.success!==true || body.data._id!==expectedCanvas || !Array.isArray(content?.nodes) || !Array.isArray(content?.edges))
        stop('UStori 未返回已绑定画布的保存记录。');
      return content;
    }

    if (action==='recover') {
      check(false);
      const recoverId=detail?.nodeId ?? command.nodeId;
      const persisted=(await snapshot()).nodes.filter(marked);
      if (persisted.length!==1 || recoverId && persisted[0].id!==recoverId) return ok({status:'reconciliation-required',nodeId:recoverId});
      const {id:nodeId,data}=persisted[0];
      const local=nodes().find(node=>node.id===nodeId && marked(node));
      const observedTask=String(data?.taskId || local?.data?.taskId || detail?.providerTaskId || command.providerTaskId || '');
      if (command.providerTaskId && observedTask!==command.providerTaskId) stop();
      if (data?.videoUrl) return ok({status:'succeeded',nodeId,providerTaskId:observedTask,resultUrl:data.videoUrl});
      if (!observedTask) return ok({status:'reconciliation-required',nodeId});
      if(!id(observedTask))stop();
      const response=await readWorkbench('/video/task/'+encodeURIComponent(observedTask));
      const body=await response.json();
      check(false);
      if (!response.ok || body?.success!==true) return ok({status:'reconciliation-required',nodeId,providerTaskId:observedTask});
      const row=body.data??{};
      const status=String(row.status??'').toLowerCase();
      if (status==='completed' && Array.isArray(row.result?.videos) && typeof row.result.videos[0]==='string')
        return ok({status:'succeeded',nodeId,providerTaskId:observedTask,resultUrl:row.result.videos[0]});
      if (status==='failed') return ok({status:'failed',nodeId,providerTaskId:observedTask});
      return ok({status:['queued','running'].includes(status)?status:'reconciliation-required',nodeId,providerTaskId:observedTask});
    }
    check(true);
    const selectedModel=checkModel();
    if (action==='validate') {
      const limits=Object.fromEntries(kinds.map(kind=>[kind,command.references.filter(ref=>ref.kind===kind).length]));
      for (const match of command.prompt.matchAll(/@(image|video|audio)(\d+)\b/g)) if (Number(match[2])<1 || Number(match[2])>limits[match[1]]) stop();
      return ok(true);
    }
    const cacheKey=Symbol.for(`xingzhou-film-ustori:${command.commandId}`);
    if (action==='assetChunk') {
      const {reference,offset,total,mime,data}=detail;
      if (!readyNumber(offset) || !readyNumber(total) || total<1 || total>100*1024*1024 || !mime.startsWith(`${reference.kind}/`)) stop();
      const cache=globalThis[cacheKey]??=new Map();
      if (!cache.has(reference.index)) {
        cache.set(reference.index,{chunks:[],offset:0,total,mime});
        setTimeout(()=>{delete globalThis[cacheKey];},Math.max(0,command.deadline-Date.now())+5000);
      }
      const file=cache.get(reference.index);
      if (file.total!==total || file.mime!==mime || offset>file.offset) stop();
      if (offset===file.offset) {
        const bytes=Uint8Array.from(atob(data),char=>char.charCodeAt(0));
        if (!bytes.length || file.offset+bytes.length>total) stop();
        file.chunks.push(bytes);file.offset+=bytes.length;
      }
      return ok({offset:file.offset});
    }
    if (action==='upload') {
      const file=globalThis[cacheKey]?.get(detail.index);
      if (!file || file.offset!==file.total || typeof overlays?.onCanvasUploadChange!=='function') stop();
      const old=new Set(nodes().map(node=>node.id));
      const extension=({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','video/mp4':'mp4','video/webm':'webm',
        'video/quicktime':'mov','audio/aac':'aac','audio/wav':'wav','audio/x-wav':'wav','audio/mpeg':'mp3','audio/mp4':'m4a','audio/ogg':'ogg','audio/flac':'flac'})[file.mime];
      const filename=extension&&!/\.[a-z\d]{2,5}$/i.test(detail.name)?`${detail.name}.${extension}`:detail.name;
      const asset=new File(file.chunks,filename,{type:file.mime});
      globalThis[cacheKey].delete(detail.index);
      await overlays.onCanvasUploadChange({target:{files:[asset],value:''}});
      for (let i=0;i<100;i++) {
        check(true);
        const candidates=nodes().filter(node=>!old.has(node.id) && node.type===detail.kind);
        if (candidates.length>1) stop();
        const source=candidates[0];
        if (source?.data?.[`${detail.kind}Url`]) return ok(source.id);
        if (source?.data?.status==='failed') stop();
        await sleep(250);
      }
      stop();
    }
    if (action==='prepareNode') {
      if (nodes().some(marked)) stop();
      const old=new Set(nodes().map(node=>node.id));
      menus.closeAddNodeMenu?.();
      menus.handleAddNodeFromPane('video');
      check(true);
      const added=nodes().filter(node=>!old.has(node.id) && node.type==='video');
      if (added.length!==1) stop();
      const node=added[0];
      const title=markerTitle;
      Object.assign(node.data,{title,filmUstoriAttempt:command.marker,model:command.modelId,
        videoCategory:detail.length?'image_ref':'t2v',params:{duration:command.seconds,resolution:command.resolution,aspect_ratio:command.aspectRatio}});
      const prompt=originalPrompt();
      const aliases=new Map(), indexes={image:0,video:0,audio:0};
      if (detail.length!==command.references.length || detail.length && typeof references?.attachCanvasNodeToSelected!=='function') stop();
      for (const [index,sourceId] of detail.entries()) {
        const kind=command.references[index].kind;
        const source=nodes().find(row=>row.id===sourceId && row.type===kind && row.data?.[`${kind}Url`]);
        if (!source) stop();
        const alias=`@${kind}${++indexes[kind]}`;
        source.data.title=alias.slice(1);
        graph.selectedNodeId.value=node.id;
        references.attachCanvasNodeToSelected(source);
        aliases.set(alias,source.id);
      }
      const mentions=[...prompt.matchAll(/@(image|video|audio)\d+\b/g)].map(match=>({
        mentionId:`mention-v2-${crypto.randomUUID().replaceAll('-','')}`,kind:'node',targetId:aliases.get(match[0]),
        labelSnapshot:match[0],start:match.index,end:match.index+match[0].length,referenceIdentity:`node:${aliases.get(match[0])}`,bindingOrigin:'existing',
      }));
      node.data.prompt=prompt;
      node.data.mentionDocument={mentionSchemaVersion:2,text:prompt,mentions};
      node.data.filmUstoriSourceNodes=detail;
      graph.selectedNodeId.value=node.id;
      shared.persistGraph();
      // The native save is debounced and can queue behind earlier asset saves.
      const saveDeadline=Math.min(command.deadline,Date.now()+30000);
      for (let attempt=0;attempt<75 && Date.now()<saveDeadline;attempt++) {
        const saved=await snapshot();
        const persisted=saved.nodes.find(row=>row.id===node.id);
        if(matchesPreparedNode(persisted,saved.edges,detail))return ok(node.id);
        await sleep(400);
      }
      stop('UStori 尚未确认原节点和参考素材已保存，未提交生成。');
    }
    if (action==='validateNode' || action==='click') {
      const node=active(detail.nodeId);
      const sourceIds=[...(node.data.filmUstoriSourceNodes||[])];
      if (node.data.taskId || node.data.videoUrl || node.data.isSubmitting || node.data.submissionState
        || graph.selectedNodeId.value!==node.id || !matchesPreparedNode(node,unref(graph.edges),sourceIds)) stop();
      if (action==='validateNode') {
        for (let i=0;i<24 && unref(generation.hubQuotePending);i++) {await sleep(250);check(true);}
        if (unref(generation.hubQuotePending) || !empty(unref(generation.hubInputError))) stop();
        return ok(true);
      }
      check(true);
      if (unref(generation.hubQuotePending) || !empty(unref(generation.hubInputError))) stop();
      const originalFetch=window.fetch;
      const endpoint=workbenchPath+'/video/generate';
      let sent=false,acceptance=Promise.resolve('');
      function guardedFetch(input,init) {
        const uri=new URL(typeof input==='string'?input:input?.url ?? input?.href,location.href);
        const method=String(init?.method||input?.method||'GET').toUpperCase();
        if(['GET','HEAD','OPTIONS'].includes(method)){
          return originalFetch.call(this,input,init);
        }
        if(uri.origin!==SITE || method!=='POST' || uri.search || typeof init?.body!=='string')stop();
        check(true);
        const wire=JSON.parse(init.body);
        // The native generator commits the current snapshot before it sends the paid request.
        if(uri.pathname===workbenchPath+'/snapshot'){
          const snapshotNode=Array.isArray(wire?.content?.nodes) && wire.content.nodes.find(row=>row.id===node.id);
          if(wire?.snapshot_id!==expectedCanvas || wire.create_new!==false ||
            !matchesPreparedNode(snapshotNode,wire.content.edges,sourceIds))stop();
          return originalFetch.call(this,input,init);
        }
        if(uri.pathname!==endpoint || wire?.node_id!==node.id)stop();
        const mode=command.references.length?'reference':'t2v';
        const options=modelModule.m(selectedModel,{videoCategory:node.data.videoCategory,params:node.data.params},mode)?.args;
        if (sent || graph.selectedNodeId.value!==node.id || !matchesPreparedNode(active(node.id),unref(graph.edges),sourceIds)
          || wire.snapshot_id!==expectedCanvas || wire.use_api_name!==command.modelId || wire.is_edit!==false || typeof modelModule.v!=='function'
          || Number(modelModule.v(wire.params,'duration',options?.duration))!==command.seconds
          || modelModule.v(wire.params,'resolution',options?.resolution)!==command.resolution
          || modelModule.v(wire.params,'aspect_ratio',options?.aspect_ratio)!==command.aspectRatio) stop();
        sent=true;
        const timeout=AbortSignal.timeout(Math.max(1,command.deadline-Date.now()));
        const signal=init.signal?AbortSignal.any([init.signal,timeout]):timeout;
        const pending=originalFetch.call(this,input,{...init,signal});
        acceptance=pending.then(response=>response.clone().json()).then(body=>body?.success===true && id(body.data?.task_id)?body.data.task_id:'',()=> '');
        return pending;
      }
      window.fetch=guardedFetch;
      try {
        await generation.generateNodeContent('video');
        return ok({sent,providerTaskId:await acceptance});
      } catch {
        if(sent)return ok({sent,providerTaskId:await acceptance});
        return {ok:false};
      } finally {
        if (window.fetch===guardedFetch) window.fetch=originalFetch;
      }
    }
    return {ok:false};
  } catch(error) {
    return action==='inspect'?ok({url:visiblePage(),ready:false,error:'UStori 网页结构或参数可能已调整，未提交生成，请核对。'}):
      {ok:false,error:error.ustoriMessage};
  }

  function sameSources(edges,nodeId,expected) {
    if (!Array.isArray(edges) || !Array.isArray(expected) || expected.length!==command.references.length) return false;
    const connected=new Set(edges.filter(edge=>edge.target===nodeId).map(edge=>edge.source));
    return connected.size===expected.length && expected.every(source=>connected.has(source));
  }
}
