const {randomUUID}=require('node:crypto');
const path=require('node:path');
const hostedContents=new Map();
async function modelsForOpenFilm(event){
 const row=hostedContents.get(event.sender?.id);
 if(!row||event.senderFrame!==event.sender.mainFrame||new URL(event.senderFrame.url).origin!==row.origin)return [];
 return row.models();
}

function createEditingView({BrowserWindow,WebContentsView,session,window,studio,models=async()=>[],authorizeWrite=async()=>{},onLost=()=>{}}){
 const partition='xz-editing-'+randomUUID(),native=session.fromPartition(partition);
 const allowed=new Set(studio.origins);
 const local=value=>{try{return allowed.has(new URL(value).origin);}catch{return false;}};
 native.setPermissionRequestHandler((_contents,_permission,respond)=>respond(false));
 native.setPermissionCheckHandler(()=>false);
 native.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','file://*/*']},
  ({url,method},respond)=>{
   const forbidden=method!=='GET'&&/\/(?:community\/(?:share|render)|api\/(?:open|update|sign-in|account|providers|prefs|agent)(?:[/?]|$))/.test(new URL(url).pathname);
   if(!local(url)||forbidden){respond({cancel:true});return;}
   if(['GET','HEAD','OPTIONS'].includes(method)){respond({cancel:false});return;}
   Promise.resolve().then(authorizeWrite).then(()=>respond({cancel:false}),()=>respond({cancel:true}));
  });
 const preferences={partition,backgroundThrottling:false,sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,spellcheck:false,preload:path.join(__dirname,'editing-view-preload.cjs')};
 const constrain=contents=>{
  const check=(event,url)=>{if(!local(event.url||url))event.preventDefault();};
  contents.on('will-frame-navigate',check);contents.on('will-redirect',check);
  contents.setWindowOpenHandler(()=>({action:'deny'}));
 };
 const view=new WebContentsView({webPreferences:preferences});
 constrain(view.webContents);
 view.webContents.once('render-process-gone',()=>{if(!closed)onLost();});
 const contentsId=view.webContents.id;
 hostedContents.set(contentsId,{origin:new URL(studio.url).origin,models});
 let currentRect,monitor,closed=false,detached;
 const visibility=()=>{
  if(closed||detached||window.isDestroyed())return;
  const [width,height]=window.getContentSize(),zoom=window.webContents.getZoomFactor();
  const valid=currentRect&&[currentRect.x,currentRect.y,currentRect.width,currentRect.height,currentRect.viewportWidth,currentRect.viewportHeight].every(Number.isFinite);
  let bounds;
  if(valid&&Math.abs(width/zoom-currentRect.viewportWidth)<=2&&Math.abs(height/zoom-currentRect.viewportHeight)<=2){
   const x=Math.max(0,Math.ceil(currentRect.x*zoom)),y=Math.max(0,Math.ceil(currentRect.y*zoom)),
    right=Math.min(width,Math.floor((currentRect.x+currentRect.width)*zoom)),
    bottom=Math.min(height,Math.floor((currentRect.y+currentRect.height)*zoom));
   if(right>x&&bottom>y)bounds={x,y,width:right-x,height:bottom-y};
  }
  if(bounds)view.setBounds(bounds);
  view.setVisible(!detached&&!!bounds&&!window.isMinimized()&&window.isVisible());
 };
 const events=['resize','restore','show','hide','minimize'];
 const resize=()=>{visibility();clearTimeout(monitor);monitor=setTimeout(visibility,100);monitor.unref();};
 for(const event of events)window.on(event,resize);
 view.setBounds({x:0,y:0,width:640,height:480});
 view.setVisible(false);
 window.contentView.addChildView(view);
 const ready=view.webContents.loadURL(studio.url).then(async()=>{
  const target=new URL(view.webContents.getURL());
  if(!local(target.href)||target.pathname!=='/projects/'+encodeURIComponent(studio.id))throw Error('OpenFilm 未载入当前工程');
  for(let i=0;i<120&&!closed;i++){
   const loaded=await view.webContents.executeJavaScript("!!document.querySelector('.workspace-shell [data-titlebar]') && !!document.querySelector('.workspace-shell iframe')").catch(()=>false);
   if(loaded)return;
   await new Promise(resolve=>setTimeout(resolve,150));
  }
  throw Error('OpenFilm 已启动，但时间轴未能载入');
 });
 void ready.catch(()=>{});
 function close(){
  if(closed)return;
  closed=true;clearTimeout(monitor);hostedContents.delete(contentsId);
  for(const event of events)window.off(event,resize);
  if(!window.isDestroyed())window.contentView.removeChildView(view);
  if(!view.webContents.isDestroyed())view.webContents.close({waitForBeforeUnload:false});
  if(detached&&!detached.isDestroyed())detached.destroy();
  native.webRequest.onBeforeRequest(null);
 }
 async function popOut(){
  if(closed)return;
  if(detached&&!detached.isDestroyed()){detached.focus();return;}
  detached=new BrowserWindow({width:1200,height:820,show:false,title:'行舟影视 · 剪辑',webPreferences:{sandbox:true,contextIsolation:true}});
  window.contentView.removeChildView(view);
  detached.contentView.addChildView(view);
  const resizeDetached=()=>{const [width,height]=detached.getContentSize();view.setBounds({x:0,y:0,width,height});};
  detached.on('resize',resizeDetached);
  detached.on('close',()=>{
   if(closed)return;
   detached.contentView.removeChildView(view);
   detached=null;
   if(!window.isDestroyed()){window.contentView.addChildView(view);visibility();}
  });
  resizeDetached();view.setVisible(true);detached.show();
 }
 async function playhead(){
  if(closed||view.webContents.isDestroyed()||!local(view.webContents.getURL()))return null;
  return view.webContents.executeJavaScript("(()=>{const el=document.querySelector('[data-timeline] [data-zoom-layer=content][role=slider]');const a=el?.getAttribute('aria-valuenow');const b=el?.getAttribute('aria-valuemax');return a&&b&&Number(a)>=0&&Number(a)<=Number(b)?Number(a):null})()").catch(()=>null);
 }
 return {ready,close,popOut,playhead,bounds(value){currentRect=value;visibility();}};
}
module.exports={createEditingView,modelsForOpenFilm};
