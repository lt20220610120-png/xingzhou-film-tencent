const pending=row=>row.provider==='libtv'&&row.libtvNodeId&&row.libtvProjectId&&!row.archived&&!['success','failed'].includes(row.status);
export async function refreshLibTVResults(api,rows,{sleepingOnly=false}={}){
 if(!api.generationRefresh)return;
 const targets=[...new Map(rows.filter(row=>pending(row)&&(!sleepingOnly||
  (row.libtvLastQueryAt&&Date.now()-(Math.max(row.libtvWakeAt||0,row.libtvLastChangeAt||0,Date.parse(row.createdAt)||0)||row.libtvLastQueryAt)>=86400000))).map(row=>[row.id,row])).values()];
 let failure;
 for(let index=0;index<targets.length;index+=3){
  await Promise.all(targets.slice(index,index+3).map(async row=>{
   try{await api.generationRefresh({id:row.id});}catch(error){failure||=error;}
  }));
 }
 if(failure)throw failure;
}
