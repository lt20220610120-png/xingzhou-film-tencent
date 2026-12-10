import {useWorkspacePolling} from './useWorkspacePolling.js';
import {useWorkspaceActive} from '../components/WorkspacePresence.jsx';
import LibTVProjectControl from './LibTVProjectControl.jsx';
import HoverInfo from './HoverInfo.jsx';
import {Info} from 'lucide-react';
import React,{useEffect,useRef,useState} from 'react';
import {saveLibTVProfiles} from '../../core/libtv.js';
import {libTVNetworkReport,libTVNetworkReportLine} from './libtvNetworkDiagnostics.js';
import {invalidateLibTVReads} from './libtvReads.js';
import {confirmAction} from '../components/workspace-dialog.js';
import {libtvSlotLabel,libtvQuotaLabel,libtvScope} from '../../core/libtvSlotSelection.js';
import {libTVError} from './libtvError.js';

function proxyAddress(value){
 const input=value.trim(),address=/^(https?|socks(?:4|5h?)?):\/\/([^/?#\\\s]+)\/?$/i.exec(input);
 if(!address)throw Error('请输入 HTTP、HTTPS 或 SOCKS5 代理地址。');
 if(address[2].includes('@'))throw Error('代理地址不能包含用户名或密码。');
 try{
  const url=new URL(input);
  if(!url.hostname||url.port==='0'||url.username||url.password||!['','/'].includes(url.pathname))throw Error();
 }catch{throw Error('请核对代理主机和端口。');}
 return input;
}

function LibTVNetworkSettings({api,scope,disabled,onTestingChange,onAccountCheck}){
 const [saved,setSaved]=useState(null),[mode,setMode]=useState('system'),[proxy,setProxy]=useState('');
 const [saving,setSaving]=useState(false),[testing,setTesting]=useState(false),[report,setReport]=useState(null);
 const [error,setError]=useState(''),[notice,setNotice]=useState('');
 const [alwaysOriginal,setAlwaysOriginal]=useState(null),[savingOriginal,setSavingOriginal]=useState(false);
 const uploadSupported=typeof api.libtvReferenceUploadPreferences==='function'&&typeof api.libtvSaveReferenceUploadPreferences==='function';
 const alive=useRef(true),pending=useRef(null);
 const active=useWorkspaceActive();
 const supported=typeof api.libtvNetworkSettings==='function';

 const cancel=async(announce=false)=>{
  if(!pending.current)return;
  pending.current=null;
  try{await api.libtvCancelConnectionTest?.();}
  catch{if(announce&&alive.current)setError('停止测试失败，请关闭连接设置后重试。');}
  finally{if(alive.current){setTesting(false);onTestingChange(false);if(announce)setNotice('连接测试已停止。');}}
 };
 useEffect(()=>{
  let current=true;
  alive.current=true;
  if(supported)api.libtvNetworkSettings().then(value=>{
   if(!current)return;
   setSaved(value);setMode(value.mode);setProxy(value.proxyUrl||'');
  }).catch(()=>{if(current)setError('读取本机网络设置失败。');});
  if(uploadSupported)api.libtvReferenceUploadPreferences().then(value=>{
   if(current)setAlwaysOriginal(value.alwaysOriginal);
  }).catch(()=>{if(current)setError('读取本机原图设置失败。');});
  return()=>{current=false;alive.current=false;void cancel();};
 },[api,supported,uploadSupported]);
 useEffect(()=>{if(!active)void cancel();},[active]);

 const save=async(nextMode)=>{
  setError('');setNotice('');setReport(null);
  let proxyUrl='';
  try{if(nextMode==='custom')proxyUrl=proxyAddress(proxy);}
  catch(reason){setError(reason.message);return;}
  setSaving(true);
  try{
   const value=await api.libtvSaveNetworkSettings({mode:nextMode,proxyUrl});
   invalidateLibTVReads(api);
   if(alive.current){setSaved(value);setMode(value.mode);setProxy(value.proxyUrl||'');setNotice('已应用本机网络设置。');onAccountCheck('unchecked');}
  }catch{if(alive.current){if(nextMode!=='custom')setMode(saved.mode);setError('应用网络设置失败，请检查配置或等待当前任务结束。');}}
  finally{if(alive.current)setSaving(false);}
 };
 const saveOriginal=async next=>{
  setError('');setSavingOriginal(true);
  try{
   const value=await api.libtvSaveReferenceUploadPreferences({alwaysOriginal:next});
   if(alive.current)setAlwaysOriginal(value.alwaysOriginal);
  }catch{if(alive.current)setError('保存本机原图设置失败。');}
  finally{if(alive.current)setSavingOriginal(false);}
 };
 const startTest=async()=>{
  if(pending.current)return;
  const ticket={};pending.current=ticket;
  setError('');setNotice('');setReport(null);setTesting(true);onTestingChange(true);
  let response;
  try{response=await api.libtvTestConnection(scope);}
  catch{response={ok:false,steps:[{stage:'account',ok:false,code:'NETWORK_ERROR'}]};}
  if(!alive.current||pending.current!==ticket)return;
  pending.current=null;
  const result=libTVNetworkReport(response);
  onAccountCheck(result.steps.find(step=>step.key==='account')?.ok===true);
  setReport(result);setTesting(false);onTestingChange(false);
 };
 const copy=async()=>{
  setNotice('');setError('');
  try{
   await navigator.clipboard.writeText([report.summary,...report.steps.map(libTVNetworkReportLine),report.suggestion].filter(Boolean).join('\n'));
   setNotice('已复制诊断信息。');
  }catch{setError('复制未完成，可选择诊断文字后复制。');}
 };
 const edited=mode!==saved?.mode||(mode==='custom'&&proxy.trim()!==saved?.proxyUrl);
 const locked=disabled||!saved||saving||testing;
 if(!supported)return null;
 return <section className="libtv-network-settings" aria-label="本机网络设置">
  <div className="libtv-network-fields">
   <label>网络模式<select aria-label="LibTV 网络模式" value={mode} disabled={locked} onChange={event=>{
    const next=event.target.value;setMode(next);setError('');setNotice('');setReport(null);
    if(next!=='custom')void save(next);
   }}>
    <option value="system">跟随系统（默认）</option>
    <option value="direct">直连（不走系统代理）</option>
    <option value="custom">自定义代理</option>
   </select></label>
   {mode==='custom'&&<label>代理地址<input aria-label="自定义代理地址" autoComplete="off" spellCheck={false} maxLength={320}
    placeholder="例如 socks5://127.0.0.1:7897" value={proxy} disabled={locked} onChange={event=>{
     setProxy(event.target.value);setError('');setNotice('');setReport(null);
    }}/></label>}
  </div>
  {uploadSupported&&<div className="libtv-upload-preference">
   <label><input type="checkbox" role="switch" checked={alwaysOriginal===true} disabled={locked||savingOriginal||alwaysOriginal===null} onChange={event=>void saveOriginal(event.target.checked)}/>始终上传原图</label>
   <HoverInfo label="原图上传说明" content="关闭时为符合条件的大图生成保留原尺寸的高保真临时副本。"><Info size={16}/></HoverInfo>
  </div>}
  <div className="libtv-connection-actions">
   {mode==='custom'&&<button type="button" className="secondary" disabled={locked||!edited||!proxy.trim()} onClick={()=>void save('custom')}>{saving?'应用中…':'应用代理'}</button>}
   <button type="button" className="secondary" title="连接测试不消耗积分" disabled={locked||edited} onClick={()=>void startTest()}>{testing?'正在测试…':'连接测试'}</button>
   {testing&&<button type="button" className="ghost" onClick={()=>void cancel(true)}>停止测试</button>}
   {report&&<button type="button" className="ghost" onClick={()=>void copy()}>复制诊断信息</button>}
  </div>
  {report&&<div className="libtv-network-report" role="status">
   <strong>{report.summary}</strong>
   <ul>{report.steps.map(step=><li key={step.key}>{libTVNetworkReportLine(step)}</li>)}</ul>
   {report.suggestion&&<small>{report.suggestion}</small>}
  </div>}
  {notice&&<small role="status">{notice}</small>}
  {error&&<p role="alert" className="collab-error">{error}</p>}
 </section>;
}

export function LibTVConnection({state,setState,onClose,api=window.xingzhou}) {
 const [status,setStatus]=useState(null),[busy,setBusy]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [accounts,setAccounts]=useState([]),[networkTesting,setNetworkTesting]=useState(false),[accountCheck,setAccountCheck]=useState(null);
 const [selected,setSelected]=useState(''),[remark,setRemark]=useState(''),[directory,setDirectory]=useState(null);
 const live=useRef(true),revision=useRef(0),actionLock=useRef(false);
 const slots=status?.slots||[],slot=slots.find(s=>s.libtvSlotId===(selected||status?.defaultSlotId));
 const locked=Boolean(busy)||networkTesting, configured=status?.loggedIn||status?.configured;
 const reachable=accountCheck??status?.loggedIn;
 const scope=slot?libtvScope(slot):{};
 const updateReads=()=>invalidateLibTVReads(api);
 const refresh=async(readModels=false,id=selected,knownStatus)=>{
  const epoch=++revision.current;
  const info=knownStatus||await api.libtvStatus(id?{libtvSlotId:id}:{});
  if(!live.current||epoch!==revision.current)return;
  const nextSlot=info.slots?.find(s=>s.libtvSlotId===(id||info.defaultSlotId)),target=nextSlot?libtvScope(nextSlot):{};
  setStatus(info);setDirectory(current=>current?.identity&&current.identity!==info.identity?null:current);setAccountCheck(null);setRemark(nextSlot?.remark||'');
  if(info.loginError)setError(libTVError(info.loginError));
  if(!info.loggedIn||info.pendingLogin){setDirectory(null);setAccounts([]);return;}
  const spaces=await api.libtvAccounts(target);
  if(!live.current||epoch!==revision.current)return;
  setAccounts(spaces);
  if(readModels){
   const models=await api.libtvModels(target);
   if(!live.current||epoch!==revision.current)return;
   setDirectory(models);
   if(!info.defaultSlotId||target.libtvSlotId===info.defaultSlotId)setState(s=>saveLibTVProfiles(s,models));
   setNotice(`已读取 ${models.imageModels.length} 个图片模型、${models.videoModels.length} 个视频模型。`);
  }
 };
 const action=async(name,fn)=>{
  if(actionLock.current)return;
  actionLock.current=true;setBusy(name);setError('');setNotice('');setAccountCheck(null);
  try{await fn();}catch(e){if(live.current)setError(libTVError(e));}
  finally{actionLock.current=false;if(live.current)setBusy('');}
 };
 useEffect(()=>{live.current=true;return()=>{live.current=false;revision.current++;};},[]);
 useWorkspacePolling(async current=>{
  if(status)return;
  try{await refresh();}
  catch(e){if(current())setError(libTVError(e));}
 },{repeat:false});
 useWorkspacePolling(async current=>{
  const epoch=revision.current;
  try{
   const info=await api.libtvStatus(selected?{libtvSlotId:selected}:{});
   if(!current()||epoch!==revision.current||actionLock.current)return;
   if(info.pendingLogin){setStatus(info);return;}
   updateReads();await refresh(info.loggedIn,selected,info);
   if(info.loginError)setError(libTVError(info.loginError));
   if(info.loginNotice)setNotice(info.loginNotice);
  }catch(e){if(current())setError(libTVError(e));}
 },{enabled:Boolean(status?.pendingLogin)&&!locked,delay:1000,immediate:false});
 const begin=id=>action('准备授权',async()=>{
  revision.current++;
  const info=await api.libtvLogin(id?{libtvSlotId:id}:{});
  if(live.current)setStatus(previous=>({...previous,...info}));
 });
 const mutate=(name,fn,id=selected)=>action(name,async()=>{await fn();updateReads();await refresh(true,id);});
 const select=id=>action('读取账号',async()=>{setSelected(id);setDirectory(null);setAccounts([]);await refresh(true,id);});
 const recordAccountCheck=next=>{revision.current++;setAccountCheck(next);};
 const chooseModel=(profile,id)=>action('读取模型参数',async()=>{
  const model=await api.libtvModelSchema({...scope,model:id,kind:profile.kind});
  setState(s=>({...s,mediaProfiles:s.mediaProfiles.map(p=>p.id===profile.id?{...p,model:id,capabilities:model,modelCatalog:p.modelCatalog.map(m=>m.id===id?model:m)}:p)}));
 });
 return <div className="libtv-connection">
  <div className="libtv-connection-status" role="status"><strong>{busy?busy+'…':status?.pendingLogin?'等待浏览器授权':reachable==='unchecked'?'LibTV 通道待测试':reachable?'LibTV 已连接':configured?'本机已授权 · 连接暂不可用':status?'LibTV 未连接':'检查授权状态…'}</strong>
   <span>{status?.loggedIn&&reachable===true?`${status.userName} · ${status.accountName}`:accountCheck===null&&status?.message?libTVError(status.message):''}</span>
  </div>
  {status?.pendingLogin?<section className="libtv-login-link" aria-label="本次浏览器授权">
   {status.loginUrl&&<input aria-label="一次性官方授权链接" value={status.loginUrl} readOnly onFocus={e=>e.target.select()}/>}
   <div className="libtv-connection-actions">
    <button type="button" className="primary" disabled={!status.loginUrl||locked} onClick={()=>action('复制链接',async()=>{await navigator.clipboard.writeText(status.loginUrl);setNotice('授权链接已复制。');})}>复制授权链接</button>
    <button type="button" disabled={!status.loginUrl||locked} onClick={()=>action('打开浏览器',()=>api.libtvSlotAction({action:'openLogin',loginBatchId:status.loginBatchId}))}>在默认浏览器打开</button>
    <button type="button" disabled={locked} onClick={()=>action('取消授权',async()=>{revision.current++;await api.libtvCancelLogin({loginBatchId:status.loginBatchId});await refresh();})}>取消等待</button>
   </div><small>请在本机已登录目标账号的浏览器打开。回调失败时，请检查浏览器是否允许访问本机回环地址。</small>
  </section>:<>
   <div className="libtv-connection-actions">
    <button type="button" className="primary" disabled={locked} onClick={()=>begin()}>新增账号</button>
    <button type="button" className="secondary" disabled={locked} onClick={()=>mutate('刷新连接',async()=>{})}>刷新连接与模型</button>
   </div>
   {slots.length>0&&<section className="libtv-slot-management" aria-label="已连接的 LibTV 账号">
    <label>LibTV 账号<select aria-label="管理 LibTV 账号" value={slot?.libtvSlotId||''} disabled={locked} onChange={e=>select(e.target.value)}>
     {slots.map(s=><option key={s.libtvSlotId} value={s.libtvSlotId}>{libtvSlotLabel(s)}{s.libtvSlotId===status.defaultSlotId?'（默认）':''}</option>)}
    </select></label>
    {slot&&<><div className="libtv-connection-actions"><input aria-label="LibTV 账号备注" placeholder="账号备注" maxLength={40} value={remark} onChange={e=>setRemark(e.target.value)}/>
     <button type="button" disabled={locked||remark===(slot.remark||'')} onClick={()=>mutate('保存备注',()=>api.libtvSlotAction({...scope,action:'rename',remark}))}>保存备注</button>
     <span>{libtvQuotaLabel(slot.quota)}</span>
     {slot.quota?.state==='insufficient'&&<button type="button" disabled={locked} onClick={()=>mutate('清除标记',()=>api.libtvSlotAction({...scope,action:'clearQuota'}))}>清除额度标记</button>}
    </div><div className="libtv-connection-actions">
     <button type="button" disabled={locked||slot.libtvSlotId===status.defaultSlotId} onClick={()=>mutate('切换默认账号',()=>api.libtvSlotAction({...scope,action:'default'}))}>设为默认</button>
     <button type="button" disabled={locked||status.running} onClick={()=>begin(slot.libtvSlotId)}>重新授权</button>
     <button type="button" className="danger" disabled={locked||status.running} onClick={async()=>{
      if(await confirmAction('断开此 LibTV 账号？已生成的结果会保留，恢复原任务需要再次连接该账号。',{danger:true})){
       await mutate('断开连接',async()=>{await api.libtvLogout(scope);setSelected('');},'');
      }
     }}>断开账号</button>
    </div></>}
   </section>}
  </>}
  <LibTVNetworkSettings key={scope.libtvSlotId||'default'} api={api} scope={scope} disabled={Boolean(busy)||status?.running||status?.pendingLogin} onTestingChange={setNetworkTesting} onAccountCheck={recordAccountCheck}/>
  {status?.loggedIn&&accounts.length>0&&<label>LibTV 个人 / 团队空间<select aria-label="LibTV 空间" disabled={locked||status.running} value={status.accountId} onChange={e=>mutate('切换空间',()=>api.libtvUseAccount({...scope,accountId:e.target.value}))}>{accounts.map(a=><option key={a.accountId} value={a.accountId}>{a.accountName}</option>)}</select></label>}
  {status?.loggedIn&&(!slot||slot.libtvSlotId===status.defaultSlotId)&&(state.mediaProfiles||[]).filter(p=>p.provider==='libtv'&&p.libtvOwnerKey===status.ownerKey).map(p=><label key={p.id}>{p.kind==='image'?'默认图片型号':'默认视频型号'}<select aria-label={p.kind==='image'?'LibTV 默认图片型号':'LibTV 默认视频型号'} value={p.model} disabled={locked} onChange={e=>chooseModel(p,e.target.value)}>{(directory?.[p.kind==='image'?'imageModels':'videoModels']||p.modelCatalog||[]).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>)}
  {status?.loggedIn&&<LibTVProjectControl key={slot?.libtvIdentity} api={api} ownerKey={status.ownerKey} scope={scope} disabled={locked||status.running}/>}
  <small>生成按 LibTV 官网规则消耗积分。</small>
  {notice&&<p role="status">{notice}</p>}{error&&<p role="alert" className="collab-error">{error}</p>}
  <footer className="modal-actions"><button type="button" className="secondary" onClick={onClose}>完成</button></footer>
 </div>;
}
