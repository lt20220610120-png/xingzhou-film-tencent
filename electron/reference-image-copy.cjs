function encodeReferenceJPEG(image,mime,originalBytes,{maxEdge,quality}){
 try{
  const {width,height}=image.getSize();
  if (mime==='image/png') {
   const bitmap=typeof image.toBitmap==='function'?image.toBitmap():image.getBitmap();
   for (let i=3;i<bitmap.length;i+=4) if (bitmap[i]!==255) return null;
  }
  const edge=Math.max(width,height);
  const scaled=edge<=maxEdge?image:image.resize(width>=height?{width:maxEdge,quality:'best'}:{height:maxEdge,quality:'best'});
  const jpeg=scaled.toJPEG(quality);
  return jpeg.length && jpeg.length<=0.8*originalBytes ? jpeg : null;
 }catch{return null;}
}

// Encode only a disposable outbound copy. The selected project file is never opened for writing.
function compressReferenceImage(bytes,mime,{nativeImage,maxEdge=2304}={}) {
  if (!nativeImage || bytes.length<256*1024 || bytes.length>32*1024*1024
      || !['image/png','image/jpeg'].includes(mime)) return null;
  // Animated PNG and transparency both carry reference information.
  if (mime==='image/png' && bytes.includes(Buffer.from('acTL'))) return null;
  try {
    const image=nativeImage.createFromBuffer(bytes);
    const {width,height}=image.getSize();
    if (image.isEmpty() || width*height>40_000_000) return null;
    return encodeReferenceJPEG(image,mime,bytes.length,{maxEdge,quality:89});
  } catch { return null; }
}
module.exports={compressReferenceImage,encodeReferenceJPEG};
