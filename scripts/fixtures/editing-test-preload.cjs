const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('editingFixture',{
 call:request=>ipcRenderer.invoke('qa-project-editing',request),
 onProgress:callback=>{
  const listener=(_,value)=>callback(value);
  ipcRenderer.on('qa-editing-progress',listener);
  return ()=>ipcRenderer.removeListener('qa-editing-progress',listener);
 },
});
