export function artAnalysisCounts(summary){
 return `本机已保存 ${summary.completed} 集候选清单；${summary.published} 集已发布${summary.pending?`；${summary.pending} 集有本地未发布内容`:''}。`;
}

// Restored and live runs use the same checkpoint and labels.
export function artAnalysisRunView(summary,run){
 const counts=artAnalysisCounts(summary),workflow=summary.workflow;
 const publication=Number.isInteger(run?.remainingPrompts)&&Number.isInteger(run?.publishedPrompts)?
  `已发布 ${run.publishedPrompts}/${run.publishedPrompts+run.remainingPrompts} 条提示词。`:'';

 const errors=Array.isArray(run?.errors)?run.errors:run?.error?[run.error]:[];
 const base={errors,backgroundError:run?.backgroundError||'',error:'',notice:counts};
 switch(run?.status){
  case 'paused': {
   const detail=errors[0]||'请核对当前步骤后继续';
   return {...base,status:'paused',error:/暂停/.test(detail.slice(0,16))?detail:`分析暂停 · ${detail}`};
  }
  case 'pending':
   return {...base,status:'pending',notice:`本轮分析已跑完 · 尚有局部待核对／待补项。 ${publication} ${counts}`,error:errors[0]||''};
  case 'stopped':
   return {...base,status:'stopped',notice:`分析已停止，已完成清单已保存。 ${counts}`};
  case 'awaiting-review':
   return {...base,status:'awaiting-review',notice:`${counts} ${workflow?.message||'等待人工核实'}`};
  case 'complete':
   return {...base,status:'completed',notice:run.publishedPrompts===undefined?`${counts} ${workflow?.message||''}`:`全剧 ${run.publishedPrompts} 条提示词已自动核实发布`};
  case 'running':
   return {...base,status:'stopped',notice:`上轮分析已中断，可继续未完成。 ${counts}`};
  default:
   return {...base,status:summary.pending?'pending':'idle'};
 }
}
