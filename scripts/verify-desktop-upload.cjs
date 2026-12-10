// Run with Electron to exercise Chromium framing and the signed COS retry path.
const {app,net}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {createDesktopAPIFetch}=require('../electron/desktop-api-transport.cjs');
const {uploadToBucket,configureCosUploadSafety}=require('../electron/collab-service.cjs');

const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-cos-desktop-'));
app.setPath('userData',root);
app.setPath('sessionData',root);
configureCosUploadSafety({directory:root,accountForToken:token=>token==='synthetic-session'?'isolated-owner':undefined});

app.whenReady().then(async()=>{
 let server;
 try{
  const bytes=Buffer.from('desktop-upload-fixture'),received=[],objects=new Map();
  server=http.createServer((request,response)=>{
   const chunks=[];
   request.on('data',chunk=>chunks.push(chunk));
   request.on('end',()=>{
    const body=Buffer.concat(chunks);
    received.push({url:request.url,body,headers:request.headers});
    if(request.url==='/lost-receipt'||request.url==='/unknown-gateway'){
     objects.set(request.url,body);
     if(received.filter(item=>item.url===request.url).length===1){
      if(request.url==='/lost-receipt')request.socket.destroy();
      else response.writeHead(503).end();
      return;
     }
    }
    if(request.url==='/expired'){
     response.writeHead(403,{'Content-Type':'application/xml'});
     response.end('<Error><Code>AccessDenied</Code><Message>Request has expired</Message></Error>');
     return;
    }
    response.end('ok');
   });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port;
  await assert.rejects(net.fetch(url+'/',{method:'PUT',headers:{'Content-Length':String(bytes.length)},body:bytes}),/ERR_INVALID_ARGUMENT/);
  const fetch=createDesktopAPIFetch(net);
  for(const headers of [{'Content-Length':String(bytes.length)},{'content-length':String(bytes.length)}]){
   const result=await fetch(url+'/',{method:'PUT',headers:{...headers,Authorization:'fixture','Content-Type':'image/png'},body:bytes});
   assert.equal(await result.text(),'ok');
  }
  assert.equal(received.length,2);
  for(const item of received){
   assert.deepEqual(item.body,bytes);
   assert.equal(item.headers.authorization,'fixture');
   assert.equal(Number(item.headers['content-length']),bytes.length);
  }

  const fixture=path.join(root,'fixture.mp4');
  fs.writeFileSync(fixture,bytes);
  let signCalls=0;
  const waits=[];
  let clockValue=Date.now();
  const upload=route=>uploadToBucket('isolated-project',fixture,'video','synthetic-session',undefined,{
   requestSignature:async()=>{
    signCalls++;
    return {url:url+route,objectKey:'projects/isolated-project/video/fixture.mp4',authorization:'signed-fixture',expiresAt:clockValue+840_000};
   },
   putObject:fetch,clock:()=>clockValue,wait:async ms=>{waits.push(ms);clockValue+=ms;},
  });
  assert.equal((await upload('/lost-receipt')).objectKey,'projects/isolated-project/video/fixture.mp4');
  assert.equal(signCalls,1);
  assert.equal(objects.size,1);
  assert.deepEqual(objects.get('/lost-receipt'),bytes);
  const retries=received.filter(item=>item.url==='/lost-receipt');
  assert.equal(retries.length,2);
  assert.ok(retries.every(item=>item.body.equals(bytes)&&item.headers.authorization==='signed-fixture'));
  assert.ok(waits.length===0||waits.length===1&&waits[0]===3000);
  waits.length=0;
  const unknown=await upload('/unknown-gateway');
  assert.equal(unknown.url,url+'/unknown-gateway');
  assert.equal(signCalls,2);
  assert.deepEqual(waits,[3000]);
  const gatewayRetries=received.filter(item=>item.url==='/unknown-gateway');
  assert.equal(gatewayRetries.length,2);
  assert.ok(gatewayRetries.every(item=>item.body.equals(bytes)&&item.headers.authorization==='signed-fixture'));
  assert.equal(objects.size,2);

  await assert.rejects(upload('/expired'),{code:'COS_UPLOAD_RESULT_UNKNOWN',status:403});
  assert.equal(signCalls,3);
  assert.equal(received.filter(item=>item.url==='/expired').length,1);
  assert.deepEqual(fs.readFileSync(fixture),bytes);
  const markers=JSON.parse(fs.readFileSync(path.join(root,'cos-unconfirmed-uploads.json'),'utf8'));
  assert.equal(markers.length,1);
  assert.match(markers[0],/^[a-f0-9]{64}$/);
  const report={baselineError:'ERR_INVALID_ARGUMENT',fixedUploads:2,bytesIdentical:true,
   cosLostResponse:{signatures:1,putRequests:retries.length,objects:1},
   cosUnknownGateway:{signatures:1,putRequests:gatewayRetries.length,objects:1,backoffMs:waits[0]},
   expiredLeftUnchanged:true,externalCalls:0,paidCalls:0};
  if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(report));
  console.log(JSON.stringify(report));
 }catch(error){console.error(error);process.exitCode=1;}
 finally{
  server?.close();
  app.exit(process.exitCode||0);
 }
});
