const wake=()=>{
 try{void chrome.runtime.sendMessage({kind:'wake'}).catch(()=>{});}
 catch{clearInterval(heartbeat);}
};
const heartbeat=setInterval(wake,3000);
document.addEventListener('visibilitychange',wake);
window.addEventListener('pageshow',wake);
wake();
