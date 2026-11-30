const {contextBridge,ipcRenderer}=require('electron');

if(process.isMainFrame&&location.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(location.hostname)){
 contextBridge.exposeInMainWorld('xzEditingModels',{list:()=>ipcRenderer.invoke('openfilm-host-models')});
 contextBridge.executeInMainWorld({func:()=>{
  let selected='';
  const element=(type,props)=>({$$typeof:Symbol.for('react.transitional.element'),type,key:null,props});
  function sync(select){
   void globalThis.xzEditingModels.list().then(rows=>{
    const selectedRow=rows.find(row=>row.id===selected);
    if(!selectedRow)selected='';
    const initial=new Option('跟随行舟当前模型','');
    select.replaceChildren(initial,...rows.map(row=>new Option(row.label,row.id)));
    select.value=selected;
   }).catch(()=>{});
  }
  globalThis.openfilmHost={...globalThis.openfilmHost,canvasWriting:{
   Picker:({triggerClassName}={})=>element('select',{
    className:triggerClassName||'',title:'行舟 API 文本模型','aria-label':'行舟 API 文本模型',
    ref:select=>{if(select){if(!select.options.length)select.add(new Option('跟随行舟当前模型',''));sync(select);}},onFocus:event=>sync(event.currentTarget),
    onChange:event=>{selected=event.currentTarget.value;},
   }),
   selection:()=>selected?{agent:'xingzhou',options:{profileId:selected}}:null,
  }};
 }});
}
