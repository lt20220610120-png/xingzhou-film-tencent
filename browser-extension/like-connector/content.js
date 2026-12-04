const wake=()=>chrome.runtime.sendMessage({kind:'wake'}).catch(()=>{});
setInterval(wake,3000);
document.addEventListener('visibilitychange',wake);
window.addEventListener('pageshow',wake);
wake();
