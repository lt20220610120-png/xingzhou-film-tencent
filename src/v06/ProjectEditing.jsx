import React,{useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {Clapperboard,CloudUpload,ExternalLink,Folder,Plus,RefreshCw,Download,Scissors,PanelRightClose,MessageSquare,Send,SlidersHorizontal,Layers} from 'lucide-react';
import {Dialog} from './GlobalTools.jsx';
import {MediaPreview} from './MediaPreview.jsx';
import {readableCloudError} from '../../core/collabAssetDrafts.js';
import {mediaSource} from '../../core/generationReferences.js';
import './ProjectEditing.css';

const exportOptions=[['mp4','成片 MP4'],['wav','分轨 WAV'],['jianying','剪映'],['capcut','CapCut'],['premiere','Premiere'],['fcp','Final Cut Pro'],['srt','SRT'],['vtt','VTT']];
const preference=(key,fallback)=>{try{return localStorage.getItem(key)||fallback;}catch{return fallback;}};
const remember=(key,value)=>{try{localStorage.setItem(key,value);}catch{}};

export function ProjectEditing({project,api,accountId,canEdit}){
 const [clientId]=useState(()=>crypto.randomUUID());
 const key='xz-editing:'+JSON.stringify([accountId,project.id,project.storyboardVersionId]);
 const [versionId,setVersion]=useState(()=>preference(key+':version','episodes'));
 const [entryId,setEntry]=useState(()=>preference(key+':entry:'+versionId,preference(key+':entry','')));
 const [info,setInfo]=useState(null),[notice,setNotice]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState('');
 const [ready,setReady]=useState(false),[dialog,setDialog]=useState(''),[name,setName]=useState(''),[type,setType]=useState('30');
 const [skills,setSkill]=useState(()=>preference(key+':skill:'+versionId,'domestic'));
 const [connectionError,setConnectionError]=useState(''),[attempt,reconnect]=useState(0),[exported,setExported]=useState(false);
 const [materials,setMaterials]=useState(false),[kind,setKind]=useState('all'),[query,setQuery]=useState(''),[page,setPage]=useState(1),[preview,setPreview]=useState(null);
 const [assistant,setAssistant]=useState(true),[prompt,setPrompt]=useState(''),[turns,setTurns]=useState([]),[proposal,setProposal]=useState(null),[proofread,setProofread]=useState(false);
 const [formats,setFormats]=useState(['mp4']),[all,setAll]=useState(false),[progress,setProgress]=useState(null);
 const frame=useRef(null),stamp=useRef(0),alive=useRef(false);
 const perform=useCallback((action,params={})=>{
  if(!api.projectEditing)return Promise.reject(Error('请在行舟影视桌面端打开剪辑'));
  return api.projectEditing({action,clientId,projectId:project.id,storyboardVersionId:project.storyboardVersionId,...params});
 },[api,clientId,project.id,project.storyboardVersionId]);
 const update=useCallback(async()=>{
  const result=await perform('load');
  if(alive.current)setInfo(result);
  return result;
 },[perform]);
 const fail=useCallback(cause=>{if(alive.current)setError(readableCloudError(cause));},[]);
 useEffect(()=>{
  alive.current=true;
  void update().catch(fail);
  const remove=api.onProjectEditing?.(event=>{if(event.clientId===clientId){setProgress(event.progress||null);if(event.connectionError){stamp.current++;setReady(false);setConnectionError(event.connectionError);}if(event.unavailable){stamp.current++;setReady(false);setError(event.unavailable);setInfo(value=>value&&({...value,editable:false}));}}});
  return ()=>{alive.current=false;stamp.current++;remove?.();void perform('close').catch(()=>{});};
 },[api,perform,update,clientId,fail]);
 const version=info?.versions.find(row=>row.id===versionId)||info?.versions[0];
 const entries=version?.kind==='episodes'?(info?.episodes||[]).map(row=>({...row,id:'episode:'+row.number})):info?.entries[version?.id]||[];
 const choice=entries.find(row=>row.id===entryId)||(version?.kind==='episodes'&&entries.find(row=>row.finished>0))||entries[0];
 const current={versionId:version?.id,entryId:choice?.id};
 const unlocked=canEdit&&info?.editable;
 const stage=Boolean(choice&&info?.installation&&unlocked&&!connectionError);
 useEffect(()=>{
  const revision=++stamp.current;
  setReady(false);setConnectionError('');
  if(!choice?.id||!info?.installation||!unlocked){
   if(info)void perform('disconnect').catch(()=>{});
   return;
  }
  void perform('open',current).then(status=>{
   if(alive.current&&stamp.current===revision)setReady(status?.connected===true);
  }).catch(cause=>{
   if(alive.current&&stamp.current===revision)setConnectionError(readableCloudError(cause));
  });
 },[current.entryId,current.versionId,info?.installation?.version,unlocked,attempt,perform]);
 useLayoutEffect(()=>{
  if(!stage||!frame.current)return;
  let last='',pending;
  function send(){
   cancelAnimationFrame(pending);
   pending=requestAnimationFrame(()=>{
    const element=frame.current;
    const covering=dialog||preview||materials||document.querySelector('[aria-modal=true]:not([hidden])');
    const box=element?.getBoundingClientRect(),viewportWidth=window.innerWidth,viewportHeight=window.innerHeight;
    const rect=box&&!covering&&!document.hidden&&box.bottom>0&&box.top<viewportHeight?
     {x:box.x,y:Math.max(box.y,0),width:box.width,height:Math.min(box.bottom,viewportHeight)-Math.max(box.top,0),viewportWidth,viewportHeight}:null;
    const signature=JSON.stringify(rect);
    if(last===signature)return;
    last=signature;
    void perform('bounds',{rect}).catch(()=>{});
   });
  }
  const geometry=new ResizeObserver(send);
  geometry.observe(frame.current);
  const overlays=new MutationObserver(records=>{
   if(records.some(item=>item.type==='attributes'||[...item.addedNodes,...item.removedNodes].some(node=>node.nodeType===1)))send();
  });
  overlays.observe(document.body,{childList:true,subtree:false,attributes:false});
  document.addEventListener('scroll',send,true);document.addEventListener('visibilitychange',send);window.addEventListener('resize',send);
  send();
  return ()=>{cancelAnimationFrame(pending);geometry.disconnect();overlays.disconnect();document.removeEventListener('scroll',send,true);
   document.removeEventListener('visibilitychange',send);window.removeEventListener('resize',send);void perform('bounds',{rect:null}).catch(()=>{});};
 },[stage,perform,dialog,preview,assistant,materials]);
 function chooseVersion(id){setVersion(id);setSkill(preference(key+':skill:'+id,'domestic'));setEntry(preference(key+':entry:'+id,''));remember(key+':version',id);setTurns([]);setProposal(null);setExported(false);}
 function chooseEntry(id){setEntry(id);remember(key+':entry:'+version.id,id);setTurns([]);setProposal(null);setExported(false);}
 async function execute(action,params={},success,refresh=false){
  setError('');setNotice('');setBusy(action);
  try{const result=await perform(action,{...current,...params});
   if(!alive.current)return;
   if(refresh)await update();
   if(typeof success==='function')success(result);else if(success)setNotice(success);
   return result;
  }catch(cause){fail(cause);}
  finally{if(alive.current){setBusy('');setProgress(null);}}
 }
 const library=(info?.materials||[]).filter(row=>(kind==='all'||kind===row.kind)&&(!query||String(row.label).toLowerCase().includes(query.toLowerCase())));
 const clips=version?.kind==='episodes'?(info?.materials||[]).filter(row=>row.kind==='video'&&row.episode===choice?.number):[];
 const shares=(info?.shares||[]).filter(row=>row.versionId===version?.id&&(row.entryId===choice?.id||!choice));
 const showPreview=row=>setPreview({...row,url:row.url,filePath:row.filePath});
 const disabled=!!busy||!unlocked;
 async function ask(text){
  const request=text.trim();if(!request||disabled)return;
  setPrompt('');setProposal(null);
  setTurns(rows=>[...rows,{role:'user',text:request}]);
  const instruction=request==='编排高光'?'从全剧采用的镜头挑选一个有完整因果的高光，保留必要对白，列出片源和入出点，只建议插入当前高光工程。':request;
  const result=await execute('chat',{text:instruction,skill:skills,history:turns});
  if(result){setTurns(rows=>[...rows,{role:'assistant',text:result.text}]);setProposal(result.proposal);}
 }
 const status=choice?.manual?'已手调':choice?.renderCurrent?'已导出':choice?.ready?'已装配':choice?.total?choice.finished+'/'+choice.total:'空时间轴';
 const connection=ready?'OpenFilm '+info.installation.version:connectionError?'OpenFilm 连接异常':info?.installation?choice&&unlocked?'正在连接 OpenFilm':'OpenFilm 尚未打开':'未检测到 OpenFilm';
 const entryButton=()=>{setName('');setDialog('entry');};
 const derive=()=>execute('derive',{skill:skills},result=>setNotice('已生成 '+result.count+' 段 · 复用 '+result.reused.length+' 集 · 补剪 '+result.assembled.length+' 集'),true);
 const button=(label,Icon,onClick,off=false,extra={})=><button type="button" aria-label={label} title={label} disabled={off} onClick={onClick} {...extra}><Icon size={16}/><span>{label}</span></button>;
 return <section className="project-editing" aria-label="剪辑工作区">
  <header className="editing-tools">
   <div className="editing-title"><strong title={choice?.title}>{choice?.title||version?.title||'剪辑'}</strong>{choice&&<small title={status}>{status}</small>}</div>
   <div className="editing-actions">
    <button className="editing-connection" data-state={ready?'ready':connectionError?'error':'waiting'} disabled={!info} title={connectionError||connection} onClick={()=>setDialog('connection')}><i/>{connection}</button>
    {button('同步最新视频',RefreshCw,()=>execute('sync',{},result=>setNotice('已换片 '+result.replaced.length+' 条'+(result.added?.length?'，补齐 '+result.added.length+' 条':'')+(result.skipped.length?'，保留待核对 '+result.skipped.length+' 条':'')),true),disabled||!ready||version?.kind!=='episodes')}
    {button('全剧素材',Layers,()=>setMaterials(value=>!value),!info,{'aria-expanded':materials})}
    {button('独立窗口',ExternalLink,()=>execute('pop-out'),!ready)}
    {info?.cloud&&button('上传到云端',CloudUpload,()=>setDialog('share'),disabled||!choice)}
    {button('导出',Download,()=>setDialog('export'),disabled||!choice||!info?.installation,{className:'primary editing-export'})}
    {!assistant&&button('展开对话',MessageSquare,()=>setAssistant(true),false,{className:'editing-chat-toggle','aria-expanded':false})}
   </div>
  </header>
  {error&&<div className="editing-feedback editing-error" role="alert">{error}</div>}
  {(notice||progress)&&<div className="editing-feedback" role="status">{notice||('已导出 '+progress.finished+'/'+progress.total)}{exported&&<button disabled={Boolean(busy)} onClick={()=>execute('show-deliveries')}>打开本机导出目录</button>}</div>}
  {info&&<div className="editing-layout">
   <aside className="editing-rail" aria-label="剪辑条目">
    <div className="editing-tabs" aria-label="剪辑版本">{info.versions.map(item=><button type="button" key={item.id} aria-pressed={version?.id===item.id} onClick={()=>chooseVersion(item.id)}>{item.title}</button>)}
     {unlocked&&<button aria-label="添加剪辑版本" title="添加剪辑版本" onClick={()=>{setName('');setDialog('version');}}><Plus size={16}/></button>}
    </div>
    <div className="editing-entries">
     {entries.map(item=><button className="editing-episode" aria-current={choice?.id===item.id?'true':undefined} key={item.id} onClick={()=>chooseEntry(item.id)}>
       <span title={item.title}>{item.title}</span>{version.kind==='episodes'&&<small><i data-complete={Boolean(item.total&&item.finished===item.total)}/>{item.finished}/{item.total} 镜头{item.manual?' · 手调':''}</small>}
     </button>)}
    </div>
    {unlocked&&['highlights','custom'].includes(version?.kind)&&entries.length>0&&<button className="editing-derive" onClick={entryButton}><Plus size={15}/>新建条目</button>}
    {version?.kind==='platform'&&unlocked&&entries.length>0&&<button className="editing-derive" disabled={disabled||!info.installation} onClick={derive}>智能分集</button>}
   </aside>
   <div className="editing-center">
    {stage?<div className="editing-studio-frame" ref={frame} aria-label={ready?"OpenFilm Studio":undefined}>{!ready&&<span>正在连接 OpenFilm</span>}</div>:<div className="editing-fallback">
     <Scissors size={25}/>
     {!unlocked?<strong>项目只读</strong>:!choice?<><strong>{version?.kind==='platform'?'还没有分集':'还没有剪辑条目'}</strong>
      {version?.kind==='platform'?<button disabled={disabled||!info.installation} onClick={derive}>启动智能分集</button>:<button onClick={entryButton}><Plus size={16}/>新建条目</button>}</>:
      <><strong>{connection}</strong>{connectionError&&<span>{connectionError}</span>}{(!info.installation||connectionError)&&<button onClick={()=>setDialog('connection')}>连接设置</button>}</>}
     {!unlocked&&!!clips.length&&<div className="editing-preview-grid">{clips.slice(0,18).map(row=><button key={row.id} onClick={()=>showPreview(row)}><video muted preload="none" src={mediaSource(row)}/><span>{row.label}</span></button>)}</div>}
    </div>}
    {!!shares.length&&<div className="editing-shares" aria-label="共享成片">{shares.map(row=><button key={row.id} disabled={!!busy} onClick={()=>execute('download',{mediaId:row.id})}><Download size={14}/>{row.filename||'下载共享成片'}</button>)}</div>}
   </div>
   {assistant&&<aside className="editing-assistant" aria-label="剪辑对话">
    <div className="editing-rail-heading"><div><strong>对话</strong><small title={choice?.title}>{choice?'正在剪辑 '+choice.title:'选择剪辑条目'}</small></div>
     <button aria-label="剪辑设置" title="剪辑设置" onClick={()=>setDialog('settings')}><SlidersHorizontal size={16}/></button>
     <button aria-label="收起对话" title="收起对话" onClick={()=>setAssistant(false)}><PanelRightClose size={16}/></button></div>
    <div className="editing-turns" aria-live="polite">{turns.map((row,i)=><p key={i} data-role={row.role}>{row.text}</p>)}</div>
    {ready&&!turns.length&&<div className="editing-quick">{[version?.kind==='highlights'?'编排高光':'按国内短剧装配','检查剪辑','离线转写字幕'].map(cmd=><button key={cmd} disabled={disabled} onClick={()=>void ask(cmd)}>{cmd}</button>)}</div>}
    {proposal&&<button disabled={disabled} onClick={()=>setDialog('proposal')}>核对 {proposal.count} 项建议</button>}
    <form onSubmit={event=>{event.preventDefault();void ask(prompt);}}><textarea aria-label="剪辑指令" placeholder="告诉我你想怎么剪" value={prompt} onChange={event=>setPrompt(event.target.value)}/>
     <button type="submit" aria-label="发送" title="发送" disabled={!prompt.trim()||disabled}><Send size={16}/></button></form>
   </aside>}
  </div>}
  <Dialog open={dialog==='connection'} title="OpenFilm 连接设置" onClose={()=>setDialog('')}>
   <p>{connection}</p>{connectionError&&<p className="editing-error" role="status">{connectionError}</p>}
   <div className="editing-library-tools">
    <button disabled={Boolean(busy)} onClick={()=>execute('choose-installation',{},result=>{if(result){setInfo(result);setDialog('');reconnect(value=>value+1);}})}><Folder size={15}/>选择 OpenFilm 0.5.x</button>
    <button className="primary" disabled={Boolean(busy)} onClick={()=>execute('probe-installation',{},result=>{setInfo(result);setDialog('');reconnect(value=>value+1);})}>重新探测</button>
   </div>
  </Dialog>
  <Dialog open={dialog==='settings'} title="剪辑设置" onClose={()=>setDialog('')}>
   <div className="editing-library-tools"><label>默认剪辑 Skill<select value={skills} onChange={event=>{setSkill(event.target.value);remember(key+':skill:'+version?.id,event.target.value);}}>{info?.skills.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
   <button disabled={disabled} onClick={()=>execute('import-skill',{},null,true)}>导入自定义 Skill</button></div>
  </Dialog>
  <Dialog open={materials} title="全剧素材" onClose={()=>setMaterials(false)}>
    {unlocked&&<div className="editing-library-tools"><button disabled={disabled} onClick={()=>execute('import-audio',{category:'music'},result=>setNotice('已导入 '+result.imported+' 首配乐'),true)}>导入配乐</button>
     <button disabled={disabled} onClick={()=>execute('import-audio',{category:'sfx'},result=>setNotice('已导入 '+result.imported+' 个音效'),true)}>导入音效</button></div>}
    <div className="editing-library-tools"><select aria-label="素材类别" value={kind} onChange={event=>{setKind(event.target.value);setPage(1);}}>
      <option value="all">全部素材</option><option value="video">镜头视频</option><option value="image">美术图片</option><option value="audio">项目声音</option></select>
     <input aria-label="搜索素材" placeholder="搜索素材" value={query} onChange={event=>{setQuery(event.target.value);setPage(1);}}/></div>
    <div className="editing-library-list">{library.slice((page-1)*24,page*24).map(row=><div key={row.id}><span>{row.label}</span><button onClick={()=>{setMaterials(false);showPreview(row);}}>预览</button>
     {ready&&unlocked&&<button disabled={disabled} onClick={()=>execute('place',{materialId:row.id},'已放入时间轴')}>放入时间轴</button>}</div>)}</div>
    {!library.length&&<p>暂无素材</p>}{library.length>24&&<div className="editing-library-tools"><button disabled={page===1} onClick={()=>setPage(page-1)}>上一页</button><span>{page}/{Math.ceil(library.length/24)}</span><button disabled={page*24>=library.length} onClick={()=>setPage(page+1)}>下一页</button></div>}
  </Dialog>
  <Dialog open={dialog==='version'||dialog==='entry'} title={dialog==='version'?'添加剪辑版本':'新建剪辑条目'} onClose={()=>setDialog('')}>
   <form className="editing-dialog-form" onSubmit={async event=>{
    event.preventDefault();const adding=dialog==='version';
    const id=await execute(adding?'add-version':'add-entry',adding?{kind:type==='custom'?'custom':'platform',seconds:Number(type),title:name}:{title:name},null,true);
    if(id){if(adding)chooseVersion(id);else chooseEntry(id);setDialog('');}
   }}>{dialog==='version'&&<label>剪辑形态<select value={type} onChange={event=>setType(event.target.value)}><option value="30">30 秒分集</option><option value="45">45 秒分集</option><option value="custom">自定义版本</option></select></label>}
    {(dialog==='entry'||type==='custom')&&<label>名称<input maxLength={40} value={name} onChange={event=>setName(event.target.value)} required/></label>}
    <button type="submit" className="primary" disabled={disabled}>添加</button>
   </form>
  </Dialog>
  <Dialog open={dialog==='export'} title="导出剪辑" onClose={()=>setDialog('')}>
   <div className="editing-formats">{exportOptions.map(([id,label])=><label key={id}><input type="checkbox" checked={formats.includes(id)} onChange={event=>setFormats(rows=>event.target.checked?[...rows,id]:rows.filter(item=>item!==id))}/>{label}</label>)}</div>
   <div className="editing-library-tools"><button disabled={Boolean(busy)} onClick={()=>execute('show-deliveries')}>打开本机导出目录</button>{ready&&<button disabled={disabled} onClick={()=>setDialog('captions')}>字幕转写</button>}<label><input type="checkbox" checked={all} onChange={event=>setAll(event.target.checked)}/>导出本版本全部条目</label>
    <button className="primary" disabled={!formats.length||disabled} onClick={()=>{setDialog('');void execute('export',{formats,all,skill:skills},result=>{setNotice('本机已导出 '+result.completed+' 个成果');setExported(result.completed>0);if(result.errors?.length)setError(result.errors.join('；'));},true);}}>导出</button></div>
  </Dialog>
  <Dialog open={dialog==='captions'} title="本地逐词转写" onClose={()=>setDialog('')}>
   <label><input type="checkbox" checked={proofread} onChange={event=>setProofread(event.target.checked)}/>用当前文本模型按剧本校字</label>
   <button className="primary" disabled={disabled} onClick={()=>{setDialog('');void execute('captions',{skill:skills,proofread},result=>setNotice('已保存 '+result.cues+' 条时间轴字幕'));}}>开始转写</button>
  </Dialog>
  <Dialog open={dialog==='proposal'} title="应用剪辑建议" onClose={()=>setDialog('')}>
   <ul>{proposal?.summary?.map((line,index)=><li key={index}>{line}</li>)}</ul>
   <button className="primary" disabled={disabled||!proposal} onClick={()=>{setDialog('');void execute('apply',{proposalId:proposal?.id},result=>{setNotice('已应用 '+result.applied+' 项建议');setProposal(null);});}}>应用</button>
  </Dialog>
  <Dialog open={dialog==='share'} title="上传到云端" onClose={()=>setDialog('')}>
   <p>上传当前剪辑已导出的 MP4 成片。项目协作者可查看并下载。</p>
   <button className="primary" disabled={disabled} onClick={()=>{setDialog('');void execute('share',{},'成片已共享',true);}}>确认上传</button>
  </Dialog>
  {preview&&<MediaPreview item={preview} onClose={()=>setPreview(null)}/>}
 </section>;
}
