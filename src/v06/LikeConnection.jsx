import React,{useEffect,useRef,useState} from 'react';
import {useWorkspacePolling} from './useWorkspacePolling.js';
import {likeProjectUrl,saveLikeProfile,ustoriMigrationUrl,LEGACY_USTORI_MESSAGE} from '../../core/likeConnector.js';

export function LikeConnection({setState,onClose,api=window.xingzhou}){
 const [info,setInfo]=useState(null),[url,setUrl]=useState(''),[pageId,setPageId]=useState('');
 const [code,setCode]=useState(null),[busy,setBusy]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[folder,setFolder]=useState('');
 const live=useRef(true);
 const refresh=useWorkspacePolling(async current=>{
  try{
   const result=await api.likeStatus();
   if(!current())return;
   setInfo(result);
   setUrl(value=>value||result.bindings?.find(b=>!b.legacy)?.projectUrl||result.pages?.find(p=>p.ready)?.url||'');
  }catch(e){if(current()&&!info)setError(e.message);throw e;}
 },{delay:4000});
 const act=async(name,fn)=>{
  setBusy(name);setError('');setNotice('');
  try{await fn();}catch(e){if(live.current)setError(e.message);}finally{if(live.current)setBusy('');}
 };
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 let target='',urlError='';
 try{if(url.trim())target=likeProjectUrl(url);}catch(e){urlError=e.message;}
 const pages=(info?.pages||[]).filter(p=>p.url===target&&p.ready&&p.canWrite&&p.models?.length);
 const selected=pages.find(p=>p.id===pageId)||pages[0];
 const status=info?.bindings?.some(b=>b.connected)?'UStori画布已连接':info?.extensionConnected?'浏览器已连接，请绑定画布':info?.paired?'已配对，等待打开 UStori 画布':'安装扩展并配对';
 const useBinding=b=>{setState(current=>saveLikeProfile(current,b));setNotice('已保存画布与网页可用型号。');};
 return <div className="like-connection libtv-connection">
  <div className="libtv-connection-status" role="status"><strong>{busy?busy+'…':status}</strong>
   {info?.submissionEnabled===false&&<small>候选版可核验连接和型号，视频生成等待官网验证。</small>}
   {[...new Set(info?.pages?.map(p=>p.error).filter(Boolean))].map(message=><small key={message}>{message}</small>)}
  </div>
  <section className="like-connection-step"><h3>浏览器扩展</h3>
   <p>首次连接时，在 Edge 或 Chrome 扩展管理页加载解压缩的扩展。以前已安装的，重新加载原扩展即可。</p>
   <div className="libtv-connection-actions">
    <button disabled={!!busy} onClick={()=>act('打开扩展文件夹',async()=>{const r=await api.likeExtensionFolder();if(live.current)setFolder(r.folder);})}>打开扩展文件夹</button>
    <button disabled={!!busy} onClick={()=>act('生成配对码',async()=>{const c=await api.likePairing();if(live.current)setCode(c);})}>{info?.paired?'重新配对':'生成配对码'}</button>
   </div>
   {folder&&<label>扩展文件夹<input readOnly value={folder}/></label>}
   {code&&<div className="like-pair-code" role="status"><strong>{code.code}</strong><small>在浏览器工具栏的「行舟影视 · UStori画布连接」中输入</small></div>}
  </section>
  <section className="like-connection-step"><h3>项目画布</h3>
   <label>UStori 项目网址<input value={url} placeholder="https://www.ustori.com/projects/…" onChange={e=>{setUrl(e.target.value);setPageId('');}}/></label>
   {urlError&&<small role="status">{urlError}</small>}
   <div className="libtv-connection-actions"><button disabled={!!busy||!target} onClick={()=>act('打开目标项目',()=>api.likeOpenProject({url:target}))}>打开目标项目</button><button disabled={!!busy} onClick={()=>act('刷新连接',refresh)}>刷新连接</button></div>
   <label>浏览器当前画布<select disabled={!!busy||!pages.length} value={selected?.id||''} onChange={e=>setPageId(e.target.value)}>
    {!pages.length&&<option value="">请在浏览器打开可编辑的项目画布</option>}
    {pages.map(p=><option key={p.id} value={p.id}>{p.canvasName||'当前画布'} · {p.canvasId.slice(-8)} · 标签页 {p.id.split(':')[0]}</option>)}
   </select></label>
   {selected&&<small>{selected.models.map(model=>model.name).join(' / ')}</small>}
   <button className="primary" disabled={!!busy||!selected} onClick={()=>act('保存画布绑定',async()=>{
    const b=await api.likeBind({projectUrl:target,canvasId:selected.canvasId,pageId:selected.id});
    if(live.current){useBinding(b);await refresh({afterCurrent:true});}
   })}>保存画布绑定</button>
  </section>
  {!!info?.bindings?.length&&<section className="like-connection-step"><h3>已保存画布</h3>
   {info.bindings.map(b=>{
    const migration=b.legacy&&ustoriMigrationUrl(b.projectUrl);
    return <div className="like-saved-binding" key={b.id}>
     <span><b>{b.name}</b><small>{b.legacy?LEGACY_USTORI_MESSAGE:b.projectUrl}</small></span>
     {b.legacy?migration&&<button disabled={!!busy} onClick={()=>act('打开迁移入口',()=>api.likeOpenProject({url:migration}))}>前往 UStori 重新绑定</button>:
      <><strong>{b.connected?'已连接':'等待打开'}</strong><button disabled={!!busy||!b.connected} onClick={()=>act('切换画布',()=>{setUrl(b.projectUrl);setPageId('');useBinding(b);})}>使用</button></>}
    </div>;
   })}
  </section>}
  {notice&&<p role="status">{notice}</p>}{error&&<p className="collab-error" role="alert">{error}</p>}
  <footer className="modal-actions"><button onClick={onClose}>完成</button></footer>
 </div>;
}
