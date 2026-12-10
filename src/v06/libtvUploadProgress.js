const MIB=1024*1024;
const amount=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1});

function transferSize(bytes){
 if(bytes>=MIB)return amount.format(bytes/MIB)+' MiB';
 if(bytes>=1024)return amount.format(bytes/1024)+' KiB';
 return amount.format(bytes)+' B';
}

export function libTVUploadProgressText(progress={}){
 const {completed,total,reused,pendingBytes,attempt,elapsedMs,waitingReuse}=progress;
 const parts=[];
 if(waitingReuse===true)parts.push('等待复用');
 if(Number.isInteger(total)&&total>0&&Number.isInteger(completed)){
  const ready='已就绪 '+completed+'/'+total;
  parts.push(reused>0?ready+'，其中复用 '+reused:ready);
 }
 if(pendingBytes>0)parts.push('剩余待传 '+transferSize(pendingBytes));
 if(attempt>0)parts.push('第 '+attempt+' 次尝试');
 if(elapsedMs>=1000)parts.push('已用 '+Math.floor(elapsedMs/1000)+' 秒');
 return parts.length?parts.join(' · '):'正在准备参考素材…';
}
