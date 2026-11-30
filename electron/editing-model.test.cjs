const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs/promises');
const path=require('node:path');
const {tmpdir}=require('node:os');
const {editingModelRequest}=require('./editing-model.cjs');
const {requestText}=require('./text-provider.cjs');
const {runCodexText}=require('./codex-local.cjs');

const image={mimeType:'image/png',data:Buffer.from('synthetic image data').toString('base64')};
for(const [protocol,field,expected] of [['chat','messages','image_url'],['responses','input','input_image'],['anthropic','messages','image']]){
 test('剪辑路由沿用 '+protocol+' 并按协议转换图片',async()=>{
  const config=editingModelRequest({id:'fixture',model:'mock',endpoint:'https://fixture.invalid/v1',protocol,apiKey:'fixture-only'},
   {text:'审片',images:[image]});
  const result=await requestText(config,{fetchFn:async(url,options)=>{
   assert.equal(new URL(url).hostname,'fixture.invalid');
   assert.equal(JSON.parse(options.body)[field][0].content[1].type,expected);
   return Response.json({choices:[{message:{content:'完成'}}],output_text:'完成',content:[{type:'text',text:'完成'}]});
  }});
  assert.equal(result,'完成');
 });
}
test('本机 Codex 以临时图片参数读取素材，并用原有文本调度入口返回',async()=>{
 const dir=await fs.mkdtemp(path.join(tmpdir(),'xz-edit-model-test-'));
 try{
  const script=path.join(dir,'codex.cjs');
  await fs.writeFile(script,`const fs=require('node:fs');
const args=process.argv.slice(2);
if(args[0]==='login'){console.log('Logged in using ChatGPT');process.exit(0)}
const image=args[args.indexOf('--image')+1];
if(fs.readFileSync(image,'utf8')!=='synthetic image data')process.exit(9);
process.stdin.resume();
process.stdin.on('end',()=>fs.writeFileSync(args[args.indexOf('-o')+1],'完成'));
`);
  const {codexImages,...config}=editingModelRequest({id:'local',provider:'codexLocal',model:'gpt-6-sol'},{text:'审片',images:[image]});
  const result=await requestText(config,{codexRun:(input,options)=>runCodexText(input,{
   ...options,editingImages:codexImages,command:{executable:process.execPath,prefixArgs:[script]},
  })});
  assert.equal(result,'完成');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
