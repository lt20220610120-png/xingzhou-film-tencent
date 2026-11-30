import React, {useEffect,useState} from 'react';
import {Copy, RefreshCw} from 'lucide-react';
import './RuntimeIncidentPanel.css';

const ranges={today:'今日','7d':'最近 7 天','30d':'最近 30 天'};
const operations={
  uncaught:'未捕获异常','unhandled-rejection':'未处理的异步错误','renderer-exit':'渲染进程退出','render-error':'界面渲染错误',
  'libtv-preparation':'LibTV 提交准备','libtv-submit':'LibTV 提交','local-share':'本机项目共享','save-conflict':'保存冲突','cloud-write':'云端写入','cloud-read':'云端读取',
};
const surfaces={main:'主进程',renderer:'渲染端',cloud:'业务服务'};
const modes={local:'本机',cloud:'云端',unknown:'未知'};
const time=value=>value?new Date(value).toLocaleString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'}):'—';
const rowValues=row=>[
  operations[row.operation], surfaces[row.surface], row.version, modes[row.mode], row.status||'—',
  row.last10, row.total, time(row.firstAt), time(row.lastAt),
];
const headings=['故障类型','发生端','版本','运行模式','HTTP','近 10 分钟','累计','首次发生','最近发生'];
const readError=error=>String(error?.message||'运行故障记录暂时无法读取，请刷新重试')
  .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i,'');

export function RuntimeIncidentPanel({api}){
  const [filters,setFilters]=useState({range:'today',operation:'',page:1});
  const [revision,setRevision]=useState(0);
  const [report,setReport]=useState(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  useEffect(()=>{
    let current=true;
    setLoading(true);setError('');setNotice('');
    Promise.resolve().then(()=>api.adminRuntimeIncidents(filters)).then(
      result=>{if(current)setReport(result);},
      reason=>{if(current){setError(readError(reason));setReport(null);}},
    ).finally(()=>{if(current)setLoading(false);});
    return ()=>{current=false;};
  },[api,filters,revision]);
  const update=change=>{
    setReport(null);setLoading(true);setFilters(previous=>({...previous,page:1,...change}));
  };
  const rows=report?.rows||[];
  const copy=async()=>{
    const title=`运行故障摘要 · ${ranges[report.range]} · 第 ${report.page} 页 · 北京时间`;
    const lines=rows.map(row=>rowValues(row).join(' | '));
    try{await navigator.clipboard.writeText([title,headings.join(' | '),...lines].join('\n'));setNotice('已复制脱敏摘要');}
    catch{setNotice('复制失败，请重试');}
  };
  return <section id="admin-incidents-panel" role="tabpanel" aria-labelledby="admin-incidents-tab" className="runtime-incidents-panel">
    <div className="runtime-incidents-toolbar">
      <label>时间范围<select value={filters.range} onChange={e=>update({range:e.target.value})}>{Object.entries(ranges).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
      <label>故障类型<select value={filters.operation} onChange={e=>update({operation:e.target.value})}><option value="">全部类型</option>{Object.entries(operations).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
      <button type="button" className="secondary" disabled={!rows.length||loading} onClick={copy}><Copy size={15}/>复制本页摘要</button>
      <button type="button" className="primary" disabled={loading} onClick={()=>setRevision(n=>n+1)}><RefreshCw size={15}/>{loading?'刷新中…':'刷新'}</button>
      {notice&&<span role="status">{notice}</span>}
    </div>
    {error&&<div className="auth-error" role="alert">{error}</div>}
    {report&&<>
      <div className="runtime-incident-metrics" aria-label="运行故障概览">
        <div>近 10 分钟 <strong>{report.last10}</strong></div>
        <div>{ranges[report.range]}累计 <strong>{report.total}</strong></div>
        <div>明细分组 <strong>{report.groups}</strong></div>
      </div>
      {rows.length?<table aria-label="运行故障明细"><thead><tr>{headings.map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{rows.map(row=><tr key={[row.surface,row.operation,row.version,row.mode,row.status].join(':')}>
        {rowValues(row).map((value,i)=><td key={headings[i]}>{value}{i===0&&<small>{row.operation}</small>}</td>)}
      </tr>)}</tbody></table>:<p className="admin-empty">{filters.operation?'该时间范围内暂无此类故障':'近期运行平稳，暂无故障记录'}</p>}
      {report.groups>report.pageSize&&<nav className="runtime-incidents-pages" aria-label="故障明细分页">
        <button className="secondary" disabled={loading||report.page===1} onClick={()=>update({page:report.page-1})}>上一页</button>
        <span>第 {report.page} 页 · 共 {Math.ceil(report.groups/report.pageSize)} 页</span>
        <button className="secondary" disabled={loading||report.page*report.pageSize>=report.groups} onClick={()=>update({page:report.page+1})}>下一页</button>
      </nav>}
    </>}
  </section>;
}
