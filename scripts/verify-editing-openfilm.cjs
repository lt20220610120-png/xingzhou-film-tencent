const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {deliverEditing}=require('../electron/editing-delivery.cjs');
const {tmpdir}=require('node:os');
const {discoverOpenFilm,loadFilmParser,startEditingStudio}=require('../electron/editing-openfilm.cjs');
const {filmDocument,replaceSources}=require('../electron/editing-workspace.cjs');

async function verify(){
 const install=await discoverOpenFilm({preferredPath:process.argv[2]});
 assert.ok(install,'需要本机安装的 OpenFilm 0.5');
 const root=await fs.mkdtemp(path.join(tmpdir(),'xz-edit-studio-check-'));
 let studio;
 try{
  const assets=path.join(root,'assets');
  await fs.mkdir(assets);
  const fixture=path.resolve(__dirname,'../electron/fixtures/preview-seek.mp4');
  const {ffmpegOf}=require('../electron/editing-caption.cjs');
  execFileSync(ffmpegOf(install),['-hide_banner','-loglevel','error','-i',fixture,'-f','lavfi','-i','sine=frequency=420:sample_rate=48000:duration=3',
   '-c:v','copy','-c:a','aac','-shortest',path.join(assets,'a.mp4')],{windowsHide:true});
  await fs.copyFile(fixture,path.join(assets,'b.mp4'));
  const html=filmDocument({title:'隔离样本',width:320,height:180,clips:[{id:'take-a',shotId:'shot-1',src:'assets/a.mp4',duration:3}]});
  await fs.writeFile(path.join(root,'film.html'),html);
  const parser=await loadFilmParser(install);
  const read=parser.readFilmFile(html);
  assert.deepEqual(read.problems,[]);
  assert.equal(read.doc.tracks[0].clips[0].attrs['data-xz-shot'],'shot-1');
  read.doc.tracks[0].clips[0].volume=.5;
  read.doc.tracks[0].clips[0].time=[.5,2];
  const swap=replaceSources(read.doc,{'shot-1':{source:'assets/a.mp4'}},{'shot-1':{source:'assets/b.mp4',duration:3}});
  const encoded=parser.filmHtml(swap.document,html);
  assert.equal(parser.readFilmFile(encoded).doc.tracks[0].clips[0].volume,.5);
  assert.deepEqual(parser.readFilmFile(encoded).doc.tracks[0].clips[0].time,[.5,2]);
  const calls=[];
  studio=await startEditingStudio({installation:install,projectDir:root,ask:async({text})=>{
   calls.push(text);return text.includes('translate')?'{"lines":["Hello"]}':'测试文本';
  }});
  const cap=await studio.projectRequest('caption-tracks/translate',{
   method:'POST',body:{text:'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n你好\n',language:'en'},
  });
  assert.match(cap.text,/Hello/);
  assert.equal(calls.length,1);
  const records=await studio.projectRequest('exports?view=queue');
  assert.deepEqual(records.exports,[]);
  const writing=await studio.request('/api/projects/'+studio.id+'/agent-write',{method:'POST',body:{prompt:'写一句话'}});
  assert.equal(writing.text,'测试文本');
  await fs.mkdir(path.join(root,'captions'),{recursive:true});
  await fs.writeFile(path.join(root,'captions','sample.vtt'),'WEBVTT\n\n00:00:00.500 --> 00:00:02.000\n示例字幕\n');
  await studio.projectRequest('edit',{method:'POST',body:{base:require('../electron/editing-workspace.cjs').revisionOf(html).slice(0,16),ops:[
   {op:'captions',captions:{src:'captions/sample.vtt',label:'对白'}},
  ]}});
  if(process.argv.includes('--export')){
   const result=await deliverEditing({runtime:studio,entry:{dir:root},selection:['mp4','wav','jianying','capcut','premiere','fcp','srt','vtt']});
   assert.deepEqual(result.errors,[]);
   assert.ok(result.outputs.length>=8);
   for(const kind of ['video','audio','nle','subtitles'])assert.ok(result.outputs.some(row=>row.kind===kind));
   console.log('PASS OpenFilm native exports',result.outputs.map(row=>[row.kind,path.basename(row.file)]));
  }
  if(process.argv.includes('--export')){
   const {editingProjectStore}=require('../electron/editing-project-store.cjs');
   const {derivePlatformVersion}=require('../electron/editing-derivatives.cjs');
   const store=await editingProjectStore({owner:'fixture',projectId:'project',storyboardVersionId:'legacy'},root);
   const original=await store.entry('episode:1');
   const source=path.join(original.dir,'source.mp4');
   await fs.copyFile(path.join(assets,'a.mp4'),source);
   const metadata=parser.readFilmFile(await fs.readFile(path.join(root,'film.html'),'utf8')).doc;
   const segment=await derivePlatformVersion({sources:[{episode:1,mode:'reuse'}],edition:{id:'platform:30',seconds:30},
    store,parser,guard:()=>{},aspect:'16:9',resolveSource:async()=>({file:source,directory:root,film:metadata,duration:3,cues:[{start:.5,end:2,text:'示例字幕'}]})});
   assert.deepEqual(segment.reused,[1]);
   const derived=await store.entry('part:1','platform:30');
   const parsedDerived=parser.readFilmFile(await fs.readFile(derived.film,'utf8')).doc;
   assert.equal(parsedDerived.tracks[0].clips[0].volume,0);
   assert.equal(parsedDerived.tracks[1].clips[0].sound,true);
   const subtitleResult=await deliverEditing({entry:derived,selection:['srt','vtt']});
   assert.equal(subtitleResult.outputs.length,2);
   assert.match(await fs.readFile(subtitleResult.outputs[0].file,'utf8'),/00:00:00,500 --> 00:00:02,000/);
  }
  const pid=studio.pid;
  await studio.stop();
  assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
  console.log('PASS real OpenFilm',install.version,'native format, source replacement, translation host callback and process shutdown');
 }finally{await studio?.stop();await fs.rm(root,{recursive:true,force:true,maxRetries:2});}
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
