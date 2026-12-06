import test from 'node:test';
import assert from 'node:assert/strict';
import {matchBasicReferences, removeGenerationReference, projectReferenceCandidates, selectionAfterPromptEdit} from './automaticReferences.js';
import {entryValue, mergeEpisodeMedia, parsePromptBook, saveEntryValue} from './promptBook.js';
test('project upload media respects exact scene while legacy episode media remains shared',()=>{
 const media=[{id:'one',episode:1,scene:'1-1',kind:'image'},{id:'two',episode:1,scene:'1-2',kind:'image'},{id:'legacy',episode:1,kind:'audio'},{id:'numeric',episode:1,scene:2,kind:'video'}];
 assert.deepEqual(projectReferenceCandidates([],media,'p',1,'1-1').map(i=>i.id),['one','legacy']);assert.deepEqual(projectReferenceCandidates([],media,'p',1,'1-2').map(i=>i.id),['two','legacy','numeric']);
});

const image=(id,name)=>({id,name,kind:'image',filePath:`C:/media/${id}.png`});
const audio=(id,name)=>({id,name,kind:'audio',filePath:`C:/media/${id}.wav`});
const options={allowedKinds:['image','audio','video']};
test('无类别旧图片不能截掉杯子后缀冒充人物，日常妆造仍可匹配',()=>{
 const refs=[image('person','刘娜-日常.png'),image('cup','刘娜-杯子.png'),image('papers','刘娜-文件夹.png')];
 const next=matchBasicReferences({prompt:'【基础设定】\n人物：刘娜。\n道具：无',references:[]},refs,options);
 assert.deepEqual(next.references.map(ref=>ref.id),['person']);
 assert.match(next.prompt,/刘娜（参考@image1）/);
});
const prompt='1-5-1\n【基础设定】\n人物：苏洲（参考@），穿居家便装；林清雪（参考@），穿校服；Q版林清雪，内心形象。\n场景：清晨，出租屋厨房内（参考@）；有晨光。\n道具：三明治两个（盛在盘中）；林清雪的书包（在房门边）。\n音色：苏洲，成年男声；林清雪，少女声线。\n【整体视觉】\n其他人物张三在场外，提到卧室。';

test('basic subjects bind named local media, variants, locations, props and voices at their own fields',()=>{
 const refs=[image('lin','001-【林清雪-校服】.png'),image('kitchen','002-【出租屋厨房】.png'),image('su','006-【苏洲-日常】.png'),image('q','187-【Q版的林清雪】.png'),image('bag','林清雪的书包.png'),image('sandwich','三明治.png'),audio('voice','苏洲.wav'),image('other','张三.png'),image('room','卧室.png')];
 const next=matchBasicReferences({prompt,references:refs},refs,options);
 assert.match(next.prompt,/苏洲（参考@image3）/);
 assert.match(next.prompt,/林清雪（参考@image1）/);
 assert.match(next.prompt,/Q版林清雪（参考@image4）/);
 assert.match(next.prompt,/出租屋厨房内（参考@image2）/);
 assert.match(next.prompt,/三明治两个（参考@image6）（盛在盘中）/);
 assert.match(next.prompt,/林清雪的书包（参考@image5）/);
 assert.match(next.prompt,/音色：苏洲（参考@audio1），成年男声；林清雪，少女声线/);
 assert.doesNotMatch(next.prompt,/@image[789]/);
 assert.equal(next.references.length,refs.length);
 assert.strictEqual(matchBasicReferences(next,refs,options),next);
});

test('same-name images and audios all bind, and no uploaded audio leaves a voice untouched',()=>{
 const refs=[image('a','苏洲.png'),image('b','苏洲.png'),audio('c','苏洲.mp3'),audio('d','苏洲.wav')];
 const next=matchBasicReferences({prompt:'【基础设定】\n人物：苏洲（参考@）。\n音色：苏洲（参考@）；林清雪，轻声。',references:[]},refs,options);
 assert.equal(next.references.length,4);
 assert.match(next.prompt,/人物：苏洲（参考@image1 @image2）/);
 assert.match(next.prompt,/音色：苏洲（参考@audio1 @audio2）；林清雪，轻声/);
});

test('only basic fields create matches, ordinary prose and unsupported audio create none',()=>{
 const refs=[image('a','苏洲.png'),audio('b','苏洲.wav')];
 assert.equal(matchBasicReferences({prompt:'苏洲在厨房说话',references:[]},refs,options).references.length,0);
 const next=matchBasicReferences({prompt:'【基础设定】\n人物：苏洲。\n音色：苏洲。\n【分镜】\n苏洲',references:[]},refs,{allowedKinds:['image']});
 assert.deepEqual(next.references.map(r=>r.id),['a']);
 assert.doesNotMatch(next.prompt,/@audio/);
});

test('removing a matched item renumbers aliases by identity and keeps exclusion after reopening or importing',()=>{
 const refs=[image('a','苏洲.png'),image('b','林清雪.png'),image('c','苏洲.png')];
 const first=matchBasicReferences({prompt:'【基础设定】\n人物：苏洲（参考@）；林清雪（参考@）。',references:refs},refs,options);
 const removed=removeGenerationReference(first,'image:a',options);
 assert.match(removed.prompt,/苏洲（参考@image2）；林清雪（参考@image1）/);
 const next=matchBasicReferences(JSON.parse(JSON.stringify(removed)),[...refs,image('d','苏洲.png')],options);
 assert.deepEqual(next.references.map(r=>r.id),['b','c','d']);
 assert.match(next.prompt,/苏洲（参考@image2 @image3）/);
 assert.ok(!next.references.some(r=>r.id==='a'));
});

test('editing descriptive text or deleting an auto tag does not continually overwrite manual edits',()=>{
 const refs=[image('a','苏洲.png')];
 const first=matchBasicReferences({prompt:'【基础设定】\n人物：苏洲（参考@），穿蓝衣。',references:refs},refs,options);
 const edited={...first,prompt:first.prompt.replace('（参考@image1）','').replace('蓝衣','白衣')};
 assert.strictEqual(matchBasicReferences(edited,refs,options),edited);
 const renamed={...edited,prompt:edited.prompt.replace('苏洲','林清雪')};
 const next=matchBasicReferences(renamed,[...refs,image('b','林清雪.png')],options);
 assert.match(next.prompt,/林清雪（参考@image2），穿白衣/);
});

test('model changes remove unsupported aliases and restore voice binding on a supported model',()=>{
 const refs=[audio('a','苏洲.wav'),image('b','苏洲.png')];
 const first=matchBasicReferences({prompt:'【基础设定】\n人物：苏洲。\n音色：苏洲。',references:refs},refs,options);
 const hidden=matchBasicReferences(first,refs,{allowedKinds:['image']});
 assert.doesNotMatch(hidden.prompt,/@audio/);
 assert.equal(hidden.references.length,2);
 assert.match(matchBasicReferences(hidden,refs,options).prompt,/音色：苏洲（参考@audio1）/);
});

test('project pool keeps history, automatic association chooses adopted image and only that episode media',()=>{
 const assets=[{id:'a',name:'苏洲',category:'character',episodes:[1,2],images:[{id:'i',url:'https://x/1'},{id:'j',url:'https://x/2'}]},{id:'b',name:'苏洲',category:'character',episodes:[2],images:[{id:'k',url:'https://x/3'}]}];
 const pool=projectReferenceCandidates(assets,[{id:'v',kind:'audio',episode:1,filename:'苏洲.wav',url:'https://x/v'},{id:'w',kind:'audio',episode:2,filename:'苏洲.wav',url:'https://x/w'}],'p',1);
 assert.deepEqual(pool.map(r=>r.id),['i','j','v']);
 assert.equal(pool[0].assetId,'a');assert.equal(pool[0].imageId,'i');assert.equal(pool[0].projectId,'p');
 const next=matchBasicReferences({prompt:'【基础设定】\n人物：苏洲。\n音色：苏洲。',references:[]},pool,options);
 assert.equal(next.references.length,2);
});

test('automatic annotations and exclusions stay per prompt entry, not shared across an episode',()=>{
 const refs=[image('a','苏洲.png'),image('b','苏洲.png')];
 let book=mergeEpisodeMedia(parsePromptBook('【1-1-1】【基础设定】\n人物：苏洲。【1-1-2】【基础设定】\n人物：苏洲。','书','book'),{1:refs});
 const [a,b]=book.entries;
 const first=matchBasicReferences(entryValue(book,a),refs,options);
 book=saveEntryValue(book,a.id,removeGenerationReference(first,'image:a',options));
 book=JSON.parse(JSON.stringify(book));
 assert.deepEqual(entryValue(book,a).references.map(r=>r.id),['b']);
 assert.deepEqual(matchBasicReferences(entryValue(book,b),refs,options).references.map(r=>r.id),['a','b']);
 assert.doesNotMatch(matchBasicReferences(entryValue(book,a),refs,options).prompt,/@image2/);
});

test('upgrading a book preserves references removed before automatic matching existed',()=>{
 const refs=[image('a','苏洲.png'),image('b','苏洲.png')];
 let book=mergeEpisodeMedia(parsePromptBook('【1-1-1】【基础设定】\n人物：苏洲。','旧项目','old'),{1:refs});
 const entry=book.entries[0];
 book=saveEntryValue(book,entry.id,{...entryValue(book,entry),references:[refs[1]]});
 const next=matchBasicReferences(entryValue(book,entry),refs,options);
 assert.deepEqual(next.references.map(r=>r.id),['b']);
});

test('category and longer subject names prevent owned props or Q-version assets binding to the wrong person',()=>{
 const refs=[{...image('a','林清雪的书包.png'),category:'prop'},image('b','Q版的林清雪.png'),image('c','林清雪.png')];
 const next=matchBasicReferences({prompt:'【基础设定】\n人物：林清雪；Q版林清雪。\n道具：林清雪的书包。',references:refs},refs,options);
 assert.match(next.prompt,/人物：林清雪（参考@image3）；Q版林清雪（参考@image2）/);
 assert.match(next.prompt,/道具：林清雪的书包（参考@image1）/);
});

test('name prefixes do not mistake owned props or relatives for a person; compact wardrobe suffixes still match',()=>{
 const refs=[image('a','林清雪.png'),image('b','林清雪的书包.png'),image('c','苏洲.png'),{...image('d','苏洲妈妈.png'),category:'character'},image('e','苏洲校服.png'),image('f','林清雪-日常.png')];
 const next=matchBasicReferences({prompt:'【基础设定】\n人物：林清雪；苏洲。',references:[]},refs,options);
 assert.deepEqual(next.references.map(r=>r.id),['a','c','e','f']);
 assert.match(next.prompt,/林清雪（参考@image1 @image4）；苏洲（参考@image2 @image3）/);
});

test('existing manual aliases and parentheses are retained while matching fills missing references',()=>{
 const refs=[image('a','苏洲.png'),image('b','苏洲.png'),image('c','手动图.png')];
 const next=matchBasicReferences({prompt:'【基础设定】\n人物：苏洲（参考@image3），（动作；情绪）全部保留。\n道具：无。',references:refs},refs,options);
 assert.match(next.prompt,/苏洲（参考@image3 @image1 @image2），（动作；情绪）全部保留/);
});

test('auto edits map a caret near the changed subject instead of moving it to the end of the script',()=>{
 const text='【基础设定】\n人物：苏洲（参考@），穿蓝衣；林清雪（参考@），穿校服。\n【整体视觉】\n保留原文。';
 let selection={start:text.indexOf('苏洲')+2,end:text.indexOf('苏洲')+2};
 const next=matchBasicReferences({prompt:text,references:[]},[image('a','苏洲.png'),image('b','苏洲.png'),image('c','林清雪.png')],{...options,onPromptEdit:edit=>{selection=selectionAfterPromptEdit(selection,edit);}});
 assert.equal(next.prompt.slice(0,selection.start).endsWith('苏洲'),true);
 assert.ok(selection.start<next.prompt.indexOf('【整体视觉】'));
 const atEnd={start:text.length,end:text.length};
 let tail=atEnd;
 matchBasicReferences({prompt:text,references:[]},[image('a','苏洲.png')],{...options,onPromptEdit:edit=>{tail=selectionAfterPromptEdit(tail,edit);}});
 assert.equal(tail.start,text.length+'（参考@image1）'.length-'（参考@）'.length);
});

test('旧场景导出支持完整妆造和角色说明，修复截图六个人物的空引用',()=>{
 const names=['道格拉斯-定制西装','莱莉-考务监督职业装','沃伦-主席台讲话','女保安-工作制服','蔡斯-正式西装','媒体记者-采访群体'];
 const refs=names.map((name,i)=>image(String(i),`${i+1}-【${name}】.png`));
 const original='30-2-1\n【基础设定】\n人物：'+['道格拉斯','莱莉','沃伦','女保安','蔡斯','媒体记者'].map(n=>`${n}（参考@），站在主席台`).join('；')+'。';
 const next=matchBasicReferences({prompt:original,references:refs},refs,options);
 names.forEach((name,i)=>assert(next.prompt.includes(`${name.split('-')[0]}（参考@image${i+1}）`),next.prompt));
});

test('升级自动修复旧签名缓存下的空引用，保留人工删掉的标记及排除素材',()=>{
 const refs=[image('a','刘娜-职业装.png'),image('b','刘娜-杯子.png')];
 const value={prompt:'【基础设定】\n人物：刘娜（参考@）。',references:refs,autoReferenceExclusions:['image:b']};
 const initial=matchBasicReferences(value,refs,options);
 const legacy={...initial,prompt:value.prompt,autoReferenceSignature:initial.autoReferenceSignature.replace(/basic-v[23]:/,'basic-v1:')};
 const next=matchBasicReferences(legacy,refs,options);
 assert.match(next.prompt,/刘娜（参考@image1）/);assert.doesNotMatch(next.prompt,/@image2/);
 const removed={...legacy,prompt:'【基础设定】\n人物：刘娜。'};
 assert.equal(matchBasicReferences(removed,refs,options).prompt,removed.prompt);
 assert.strictEqual(matchBasicReferences(next,refs,options),next);
});

test('automatic asset image follows adoption changes without duplicating pictures, while manual history stays selected',()=>{
 const asset={id:'a',name:'甲',category:'character',episodes:[1],adoptedImageId:'one',images:[{id:'one',url:'one.png'},{id:'two',url:'two.png'}]};const pool=()=>projectReferenceCandidates([asset],[],'p',1);
 let value=matchBasicReferences({prompt:'【基础设定】\n人物：甲（参考@）。\n【画面内容】\n拍摄甲。',references:[]},pool(),options);assert.equal(value.references[0].id,'one');assert(value.references[0].autoAssetImage);asset.adoptedImageId='two';value=matchBasicReferences(value,pool(),options);assert.deepEqual(value.references.map(r=>r.id),['two']);assert.match(value.prompt,/@image1/);
 const manual={prompt:'【基础设定】\n人物：甲。',references:[{...pool()[0],autoAssetImage:false}]};assert.equal(matchBasicReferences(manual,pool(),options).references[0].id,'one');assert.equal(matchBasicReferences(manual,pool(),options).references.length,1);
});

test('adopting an already manually selected historical image merges the automatic seat without duplicate references or aliases',()=>{
 const asset={id:'a',name:'甲',category:'character',episodes:[1],adoptedImageId:'one',images:[{id:'one',url:'one.png'},{id:'two',url:'two.png'}]},pool=()=>projectReferenceCandidates([asset],[],'p',1);
 let value=matchBasicReferences({prompt:'【基础设定】\n人物：甲（参考@）。',references:[]},pool(),options);const manual=pool()[1];value={...value,prompt:value.prompt+'\n同时参考@image2。',references:[...value.references,manual]};asset.adoptedImageId='two';value=matchBasicReferences(value,pool(),options);assert.equal(value.references.length,1);assert.equal(value.references[0].id,'two');assert(!value.references[0].autoAssetImage);assert(!value.prompt.includes('@image2'));assert.match(value.prompt,/@image1/);
});

test('local matching attaches to each subject in its own interval and keeps source punctuation verbatim',()=>{
 const input='[基础信息]\n人物：梁素棠,站在梁彩萍跟前看梁守义；梁彩萍站在窗边\n梁守义：坐在廊下；保镖甲、保镖乙，抬手；苏洲妈妈站在门外；林清雪的书包，挂在原处。\n场景：白日，室内外，荷湾镇河埠巷陶家院，院门、窗扣。\n道具：陶婶的钥匙串一串,拿在手里；窗扣一副，关闭；一枚戒指。\n音色：梁素棠，语气客气；梁守义，语气平静。\n[画面内容]\n人物：苏洲，站在门外。';
 const refs=[
  ...['梁素棠','梁彩萍','梁守义','保镖甲','保镖乙','苏洲','林清雪'].map(name=>({...image(name,name),category:'character'})),
  {...image('院','【陶家院-内】'),category:'scene'},
  ...['钥匙串','窗扣','戒指'].map(name=>({...image(name,name),category:'prop'})),
  audio('梁','梁素棠音色.wav'),audio('守','梁守义音色.wav'),
 ];
 const result=matchBasicReferences({prompt:input,references:[]},refs);
 assert.deepEqual(result.references.map(r=>r.id),['梁素棠','梁彩萍','梁守义','保镖甲','保镖乙','院','钥匙串','窗扣','戒指','梁','守']);
 assert.equal(result.prompt,'[基础信息]\n人物：梁素棠（参考@image1）,站在梁彩萍跟前看梁守义；梁彩萍（参考@image2）站在窗边\n梁守义（参考@image3）：坐在廊下；保镖甲（参考@image4）、保镖乙（参考@image5），抬手；苏洲妈妈站在门外；林清雪的书包，挂在原处。\n场景：白日，室内外，荷湾镇河埠巷陶家院（参考@image6），院门、窗扣。\n道具：陶婶的钥匙串一串（参考@image7）,拿在手里；窗扣一副（参考@image8），关闭；一枚戒指（参考@image9）。\n音色：梁素棠（参考@audio1），语气客气；梁守义（参考@audio2），语气平静。\n[画面内容]\n人物：苏洲，站在门外。');
 assert.strictEqual(matchBasicReferences(result,refs),result);
 const missing=matchBasicReferences({prompt:input,references:[]},refs.filter(ref=>ref.id!=='窗扣'));
 assert.equal(missing.references.length,10);
 assert.match(missing.prompt,/窗扣一副，关闭/);
 assert.match(missing.prompt,/一枚戒指（参考@image8）/);
});

test('same-scene costume and location ties require evidence before binding',()=>{
 const refs=[
  {...image('casual','【梁素棠-常服】'),category:'character'},
  {...image('wedding','【梁素棠-喜服】'),category:'character'},
  {...image('outside','【荷湾镇河埠巷陶家院-外】'),category:'scene'},
  {...image('inside','【荷湾镇河埠巷陶家院-内】'),category:'scene'},
 ];
 const value={prompt:'【基础设定】\n人物：梁素棠，站在院门。\n场景：夜内外，陶家院。',references:[]};
 assert.deepEqual(matchBasicReferences(value,refs).references,[]);
 const specific={...value,prompt:'【基础设定】\n人物：梁素棠（身穿喜服），站在院门。\n场景：夜，内，陶家院。'};
 const match=matchBasicReferences(specific,refs);
 assert.deepEqual(match.references.map(ref=>ref.id),['wedding','inside']);
 assert.match(match.prompt,/梁素棠（参考@image1）（身穿喜服）/);
 assert.match(match.prompt,/陶家院（参考@image2）。/);
});
