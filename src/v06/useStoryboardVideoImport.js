import {useRef,useState} from 'react';

export function useStoryboardVideoImport({api,project,onImported}){
 const running=useRef(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const importVideo=async shotId=>{
  if(running.current||!shotId)return;
  running.current=true;setBusy(true);setError('');setNotice('');
  try{
   const result=await api.projectVideoImport({projectId:project.id,storyboardVersionId:project.storyboardVersionId,shotId});
   if(result?.imported?.length){
    setNotice(`已导入 ${result.imported.length} 条视频`);
    await onImported?.(result.imported);
   }
   if(result?.errors?.length)setError(result.errors.map(({name,message})=>`${name}：${message}`).join('；'));
  }catch(cause){setError(cause.message||'导入失败，请重试');}
  finally{running.current=false;setBusy(false);}
 };
 return {importVideo,busy,error,notice};
}
