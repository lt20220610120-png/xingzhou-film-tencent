const {randomUUID}=require('node:crypto');

function createEditingView({BrowserWindow,WebContentsView,session,window,studio}){
 const partition='xz-editing-'+randomUUID(),native=session.fromPartition(partition);
 const allowed=new Set(studio.origins);
 const local=value=>{try{return allowed.has(new URL(value).origin);}catch{return false;}};
 native.setPermissionRequestHandler((_contents,_permission,respond)=>respond(false));
 native.setPermissionCheckHandler(()=>false);
 native.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','file://*/*']},
  ({url,method},respond)=>{
   const forbidden=method!=='GET'&&/\/(?:community\/(?:share|render)|api\/(?:open|update|sign-in|account|providers|prefs|agent)(?:[/?]|$))/.test(new URL(url).pathname);
   respond({cancel:!local(url)||forbidden});
  });
 const preferences={partition,sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,spellcheck:false};
 const constrain=contents=>{
  const check=(event,url)=>{if(!local(event.url||url))event.preventDefault();};
  contents.on('will-frame-navigate',check);contents.on('will-redirect',check);
  contents.setWindowOpenHandler(()=>({action:'deny'}));
 };
 const view=new WebContentsView({webPreferences:preferences});
 constrain(view.webContents);
 let currentRect,monitor,closed=false,detached;
 const visibility=()=>{
  if(closed||window.isDestroyed())return;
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
 view.setVisible(false);
 window.contentView.addChildView(view);
 const ready=view.webContents.loadURL(studio.url);
 void ready.catch(()=>{});
 function close(){
  if(closed)return;
  closed=true;clearTimeout(monitor);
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
module.exports={createEditingView};
