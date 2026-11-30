const {test}=require('node:test');
const assert=require('node:assert/strict');
const {workspaceKey, editVersions, episodeSources, partitionEpisodes, replaceSources, revisionOf, filmDocument}=require('./editing-workspace.cjs');

test('剪辑工程身份由账号、项目和提示词版本共同决定',()=>{
 const identity={owner:'person',projectId:'project',storyboardVersionId:'original'};
 for(const key of ['owner','projectId','storyboardVersionId'])assert.notEqual(workspaceKey(identity),workspaceKey({...identity,[key]:'../second'}));
 assert.match(workspaceKey(identity),/^[a-f0-9]{64}$/);
});

test('默认版本与自定义版本保留独立身份',()=>{
 const variants=editVersions([{id:'custom:8',title:'精华',kind:'custom'}]);
 assert.deepEqual(variants.map(row=>row.id),['episodes','highlights','custom:8']);
});

test('部分已剪时选择复用成片、补剪和缺片三种来源',()=>{
 assert.deepEqual(episodeSources([{number:1,ready:true},{number:2,ready:true},{number:3,ready:false}],{'episode:1':{render:'render.mp4'}}),[
  {episode:1,mode:'reuse',render:'render.mp4'},{episode:2,mode:'assemble'},{episode:3,mode:'missing'},
 ]);
});

test('30秒重切优先在画面边界切分，避开正在说话的区间，其余素材连续无损',()=>{
 const plan=partitionEpisodes(62000,30,[28000,29500,59000],[{start:28700,end:31100}]);
 assert.deepEqual(plan,[{start:0,end:28000},{start:28000,end:59000},{start:59000,end:62000}]);
});

test('按稳定素材身份换片，保留修剪、音量和用户音轨',()=>{
 const picture={id:'original',src:'assets/old.mp4',at:2,time:[1,4],volume:.7,attrs:{'data-xz-shot':'a'}};
 const music={id:'music',src:'assets/music.wav',at:1,time:[0,4],volume:.3};
 const film={tracks:[{clips:[picture]},{id:'music-track',clips:[music]}]};
 const selected={a:{source:'assets/old.mp4'}};
 const result=replaceSources(film,selected,{a:{source:'assets/new.mp4',duration:5}});
 assert.deepEqual(result.document.tracks,[{clips:[{...picture,src:'assets/new.mp4'}]},{id:'music-track',clips:[music]}]);
 assert.equal(film.tracks[0].clips[0].src,'assets/old.mp4');
 assert.deepEqual(result.replaced,['a']);
 assert.deepEqual(replaceSources(film,selected,{a:{source:'short.mp4',duration:3}}).skipped,['a']);
});

test('未改动的工程与编排后保存的原生时间轴能区分',()=>{
 const html=filmDocument({title:'剧集 1 <剧>',width:180,height:320,clips:[{id:'take-a',shotId:'a',src:'assets/a.mp4',duration:6}]});
 assert.match(html, /&lt;剧&gt;/);
 assert.match(html, /data-xz-shot="a"/);
 assert.notEqual(revisionOf(html),revisionOf(html+'手调'));
});
