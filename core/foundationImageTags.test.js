import test from 'node:test';
import assert from 'node:assert/strict';
import {compileEntryBinding,entryBindingSignature} from './promptArtBinding.js';
import {cleanStoryboardImageTags,foundationImageAnchors,normalizeFoundationImageTags} from './foundationImageTags.js';
import {matchBasicReferences} from './automaticReferences.js';
import {readPromptFoundation} from './promptFoundation.js';

const characters=['梁素棠','梁彩萍','许文斌','梁守义','马凤芝','韩小芹','亲戚若干','保镖甲','保镖乙'];
const people=characters.slice(0,7).map((name,i)=>name+'，'+(i===1?'手搭在桌沿上。':'站在屋内。')).join('；');
const prompt='1-2-4\n【基础设定】\n人物：'+people+'；保镖甲、保镖乙，挡在门前。\n场景：日，内，荷湾镇·梁家堂屋，安静。\n道具：蝴蝶发卡一枚，戴在梁彩萍鬓边；红盖头一方，起始由梁守义右手攥着，绣并蒂莲。\n音色：梁彩萍，语气刻薄逼问；梁素棠，语气平直澄清；许文斌，语气撒谎。\n【画面内容】\n画面保持原样。';
const strip = value => value.replace(/（参考@image\d+(?: @image\d+)*）/g,'');

test('confirmed broad and precise ranges preserve identities, all original punctuation, and independent parallel anchors',()=>{
 const entry={id:'p',label:'1-2-4',sceneId:'1-2',sceneReady:true,prompt};
 const data=[
  ...characters.map((name,i)=>[name,i===6?'亲戚群像':name,'character',i===7?'保镖甲、保镖乙，挡在门前。':i===8?name:name+'，'+(i===1?'手搭在桌沿上。':'站在屋内。')]),
  ['荷湾镇·梁家堂屋','堂屋','scene','日，内，荷湾镇·梁家堂屋，安静。'],
  ['蝴蝶发卡一枚','蝴蝶发卡','prop','蝴蝶发卡一枚，戴在梁彩萍鬓边'],
  ['红盖头一方','红盖头','prop','红盖头一方，起始由梁守义右手攥着，绣并蒂莲。'],
  ['梁彩萍','梁彩萍近景','character','梁彩萍'],
 ];
 const cards=data.map(([,name,category],i)=>({uid:'card'+i,assetId:'asset'+i,name,category,sceneIds:['1-2'],publishedSceneIds:['1-2'],images:[{id:'img'+i,url:'https://fixture/'+i+'.png'}]}));
 const snapshot={projectId:'p',entries:[entry],cards,voiceCards:[],issues:[]};
 const signature=entryBindingSignature(snapshot,entry);
 const needs=data.map(([, ,category,text],i)=>({category,text,start:prompt.indexOf(text),end:prompt.indexOf(text)+text.length,visibility:'visible',cardUid:'card'+i,imageId:'img'+i}));
 const result=compileEntryBinding(snapshot,entry,{signature,confirmed:true,needs,speakers:[]},{storyboardSlots:true,voiceEnabled:false});
 assert.deepEqual(result.references.map(r=>r.id),cards.map(c=>c.assetId));
 assert.equal(strip(result.prompt),prompt);
 assert.match(result.prompt,/梁彩萍（参考@image2 @image13），手搭在桌沿上。；/);
 assert.match(result.prompt,/亲戚若干（参考@image7），站在屋内。/);
 assert.match(result.prompt,/保镖甲（参考@image8）、保镖乙（参考@image9），/);
 assert.match(result.prompt,/日，内，荷湾镇·梁家堂屋（参考@image10），/);
 assert.match(result.prompt,/蝴蝶发卡一枚（参考@image11），.*红盖头一方（参考@image12），/);
});

test('legacy duplicate normalization bypasses the old match signature, retaining manual text, order, omissions and audio tags',()=>{
 const raw='【基础设定】\n人物：梁彩萍（参考@image2），手搭在桌沿上。（参考@image2）；保镖甲、保镖乙（参考@image1），人工手改。\n音色：梁彩萍，语气刻薄逼问（参考@audio3）；梁素棠（参考@audio1）；许文斌（参考@audio2）。\n【画面】\n这儿保留（参考@image2）。';
 const value={prompt:raw,autoReferenceSignature:'old',autoReferenceExclusions:['image:removed'],references:[{id:'乙',kind:'image'},{id:'萍',kind:'image'},{id:'first',kind:'audio'},{id:'legacy-copy',kind:'audio'},{id:'third',kind:'audio'}]};
 const next=cleanStoryboardImageTags(value);
 assert.equal(next.prompt,raw.replace('桌沿上。（参考@image2）；','桌沿上。；'));
 assert.strictEqual(next.references,value.references);
 assert.strictEqual(next.autoReferenceExclusions,value.autoReferenceExclusions);
 assert.strictEqual(cleanStoryboardImageTags(next),next);
 assert.equal(normalizeFoundationImageTags('【基础设定】\n道具：红盖头一方，绣并蒂莲。（参考@image1）',[],{relocate:true}),'【基础设定】\n道具：红盖头一方（参考@image1），绣并蒂莲。');
});

const place='石仙村贺家院门口';
const sceneRef={kind:'image',category:'scene',id:'gate',name:place};
const visuals=[...Array.from({length:7},(_,i)=>({id:'other-'+i,kind:'image'})),sceneRef];
const qualifiers=['白日','早晨','晨','正午','深夜','拂晓','破晓','入夜','室内','室外','日内','日外','夜内','夜外'];
for(const prefix of qualifiers) {
 test(prefix+' is a complete scene qualifier in fresh bindings, automatic matching and old drafts',()=>{
  const description=prefix+'，外，'+place+'，门半开。';
  const prompt='【基础设定】\n场景：'+description;
  assert.deepEqual(readPromptFoundation(prompt).scene[0].names,[place]);
  const expected=prompt.replace(place,place+'（参考@image1）');
  const automatic=matchBasicReferences({prompt,references:[]},[sceneRef]);
  assert.equal(automatic.prompt,expected);
  const entry={id:'p',label:'1-2-4',sceneId:'1-2',sceneReady:true,prompt};
  const card={uid:'scene',assetId:'gate',name:place,category:'scene',sceneIds:['1-2'],publishedSceneIds:['1-2'],images:[{id:'img',url:'https://fixture/gate.png'}]};
  const snapshot={projectId:'p',entries:[entry],cards:[card],voiceCards:[],issues:[]};
  const signature=entryBindingSignature(snapshot,entry);
  for(const text of [description,place,prefix]){
   const start=prompt.indexOf(text);
   const needs=[{category:'scene',text,start,end:start+text.length,visibility:'visible',cardUid:card.uid,imageId:'img'}];
   const result=compileEntryBinding(snapshot,entry,{signature,confirmed:true,needs,speakers:[]},{storyboardSlots:true,voiceEnabled:false});
   assert.deepEqual(result.references.map(ref=>ref.id),[card.assetId]);
   assert.equal(result.prompt,expected);
  }
  for(const misplaced of [prompt.replace(prefix,prefix+'（参考@image8）'),prompt.replace('，外，','，外（参考@image8），')]){
   const draft={prompt:misplaced,bindingCompiledPrompt:misplaced,references:visuals};
   const fixed=cleanStoryboardImageTags(draft);
   assert.strictEqual(fixed.references,visuals);
   assert.equal(fixed.prompt,expected.replace('@image1','@image8'));
   assert.equal(fixed.bindingCompiledPrompt,fixed.prompt);
   assert.strictEqual(cleanStoryboardImageTags(fixed),fixed);
  }
 });
}

test('legacy scene repair preserves manual work, punctuation and names beginning with qualifier characters',()=>{
 const source='【基础信息】\r\n人物：白日（参考@image2），抬手。\r\n场景：  白日 ( 参考 @图8 ), 外、 白日镇，旧木门；夜外，晨光小院（参考@image2），手改。\r\n道具：室内灯，蓝，(参考@image4)。\r\n音色：白日（参考@audio1）。\r\n【分镜】\r\n白日（参考@image8），外，河岸。';
 const expected=source.replace('白日 ( 参考 @图8 ), 外、 白日镇','白日 , 外、 白日镇( 参考 @图8 )');
 assert.equal(normalizeFoundationImageTags(source,visuals),expected);
 const raw='【基础设定】\n场景：白日镇，院门半开。';
 assert.deepEqual(readPromptFoundation(raw).scene[0].names,['白日镇']);
 assert.equal(matchBasicReferences({prompt:raw,references:[]},[{...sceneRef,name:'白日镇'}]).prompt,raw.replace('白日镇','白日镇（参考@image1）'));
 const ambiguous='【基础设定】\n场景：白日（参考@image8），外，甲村、乙村，木门半开。';
 assert.equal(normalizeFoundationImageTags(ambiguous,visuals),ambiguous);
});

test('persisted evidence that names another actual subject cannot move its tag to this interval',()=>{
 const prompt='【基础设定】\n人物：梁素棠,站在梁彩萍面前；梁彩萍,抬手。';
 const primary={uid:'one',name:'梁素棠',category:'character'};
 const other={uid:'two',name:'梁彩萍',category:'character'};
 const find=foundationImageAnchors(prompt,[primary,other]);
 const broad={start:prompt.indexOf('梁素棠'),end:prompt.indexOf('；')};
 assert.equal(find(broad,primary,'character'),prompt.indexOf(','));
 assert.equal(find(broad,other,'character'),undefined);
});
