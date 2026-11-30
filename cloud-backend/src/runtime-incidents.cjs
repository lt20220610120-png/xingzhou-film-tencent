const {isIncidentOperation,runtimeIncident,queuedReporter}=require('../shared/runtime-incident.cjs');

const labels={
 main:'主进程',renderer:'渲染端',cloud:'业务服务',
 uncaught:'未捕获异常','unhandled-rejection':'未处理的异步错误','renderer-exit':'渲染进程退出',
 'render-error':'界面渲染错误','libtv-preparation':'LibTV 提交准备','libtv-submit':'LibTV 提交',
 'local-share':'本机项目共享','save-conflict':'保存冲突','cloud-write':'云端写入','cloud-read':'云端读取',
};
const pageSize=50;
function incidentReminder({surface,operation,count,versions,statuses}){
 const label=labels[surface]+' · '+labels[operation];
 return {
  subject:'行舟影视运行告警 · '+label,
  text:`${label}在最近 10 分钟内累计触发 ${count} 次，已达到告警阈值（5 次）。\n涉及版本：${versions.join('、')}\nHTTP 状态：${statuses.map(status=>status||'未记录').join('、')}\n\n请打开行舟影视桌面端「管理后台 → 运行故障看板」查看详情。`,
 };
}

function incidentFilters({range='today',operation='',page=1}={}){
 if(!['today','7d','30d'].includes(range)||operation!==''&&!isIncidentOperation(operation)||!Number.isSafeInteger(page)||page<1||page>1000){
  throw Object.assign(new Error('请选择有效的故障类型与时间范围'),{status:400});
 }
 return {range,operation,page};
}

function createIncidentLedger(pool){
 return {
  async record(value,{alerts=true}={}){
   const incident=runtimeIncident(value,value?.surface,value?.version);
   if(!incident)return null;
   const {surface,operation,version,mode,status}=incident;
   const client=await pool.connect();
   try{
    await client.query('begin');
    // Serialize concurrent arrivals for this fault type across worker processes.
    await client.query('select pg_advisory_xact_lock(7216381,hashtext($1))',[surface+':'+operation]);
    const {rows:[{occurred_at:time}]}=await client.query(
     'insert into runtime_incidents(surface,operation,version,mode,status) values($1,$2,$3,$4,$5) returning occurred_at::text as occurred_at',
     [surface,operation,version,mode,status]);
    let reminder=null;
    if(alerts){
     const {rows:[summary]}=await client.query(`
      select count(*)::int as count, array_agg(distinct version order by version) as versions,
             array_agg(distinct status order by status) as statuses
        from runtime_incidents
       where surface=$1 and operation=$2 and occurred_at>$3::timestamptz-interval '10 minutes' and occurred_at<=$3`,[surface,operation,time]);
     if(summary.count>=5){
      const claim=await client.query(`
       insert into runtime_alert_cooldown(surface,operation,claimed_at) values($1,$2,$3)
       on conflict(surface,operation) do update set claimed_at=excluded.claimed_at
        where runtime_alert_cooldown.claimed_at<=excluded.claimed_at-interval '30 minutes'
       returning claimed_at`,[surface,operation,time]);
      if(claim.rowCount)reminder={surface,operation,...summary,versions:summary.versions.slice(0,16)};
     }
    }
    await client.query('commit');
    return reminder;
   }catch(error){
    await client.query('rollback').catch(()=>{});
    throw error;
   }finally{client.release();}
  },
  async list(filters){
   const {range,operation,page}=incidentFilters(filters);
   const {rows:[result]}=await pool.query(`
    with clock as (
      select statement_timestamp() as now,
       case $1::text when 'today' then date_trunc('day',statement_timestamp(),'Asia/Shanghai')
       when '7d' then statement_timestamp()-interval '7 days' else statement_timestamp()-interval '30 days' end as start
    ), groups as (
      select surface,operation,version,mode,status,
        count(*) filter(where occurred_at>=clock.start)::int as total,
        count(*) filter(where occurred_at>clock.now-interval '10 minutes')::int as "last10",
        min(occurred_at) filter(where occurred_at>=clock.start) as "firstAt",
        max(occurred_at) as "lastAt"
      from runtime_incidents cross join clock
      where occurred_at>=least(clock.start,clock.now-interval '10 minutes') and ($2::text='' or operation=$2)
      group by surface,operation,version,mode,status
      having count(*) filter(where occurred_at>=clock.start)>0
    ), paged as (
      select * from groups order by "lastAt" desc,surface,operation,version,mode,status limit $3 offset $4
    )
    select (select count(*)::int from groups) as "groups",
      (select coalesce(sum(total),0)::int from groups) as "total",
      (select coalesce(sum("last10"),0)::int from groups) as "last10",
      coalesce((select jsonb_agg(to_jsonb(paged) order by "lastAt" desc,surface,operation,version,mode,status) from paged),'[]') as rows,
      clock.now as "updatedAt"
    from clock`,[range,operation,pageSize,(page-1)*pageSize]);
   return {...result,range,operation,page,pageSize};
  },
  prune:()=>pool.query(`delete from runtime_incidents where id in
   (select id from runtime_incidents where occurred_at<now()-interval '30 days' order by occurred_at limit 10000)`),
 };
}

function openRuntimeIncidents({databaseUrl,mailer,recipient,logger=console}){
 const {Pool}=require('pg');
 const pool=new Pool({connectionString:databaseUrl,max:2,connectionTimeoutMillis:1000,statement_timeout:2500,idleTimeoutMillis:10000});
 pool.on('error',()=>logger.error('runtime_incident_pool_unavailable'));
 const ledger=createIncidentLedger(pool);
 const configured=typeof recipient==='string'&&/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(recipient)&&Boolean(mailer);
 const notify=queuedReporter(async alert=>{
  try{await mailer.sendMail({...incidentReminder(alert),to:recipient});}
  catch{logger.error('runtime_incident_email_unavailable');}
 },{parallel:1,capacity:40});
 return {
  list:ledger.list,prune:ledger.prune,close:()=>pool.end(),
  report:queuedReporter(async incident=>{
   try{
    const alert=await ledger.record(incident,{alerts:configured});
    if(alert)notify(alert);
   }catch{logger.error('runtime_incident_store_unavailable');}
  }),
 };
}

module.exports={createIncidentLedger,openRuntimeIncidents,incidentReminder,incidentFilters};
