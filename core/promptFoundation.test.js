import test from 'node:test';
import assert from 'node:assert/strict';
import {readPromptFoundation,readPromptFoundationIntervals} from './promptFoundation.js';
test('基础设定按分号保留对象描述，逗号衣着属性不拆成实体',()=>{
 const prompt='1-1-1\n【基础设定】\n人物：李大川（参考@），32岁，肤色偏深、短黑发凌乱，牛仔裤和旧胶鞋；法斗（参考@），宠物箱内；保镖甲（参考@）、保镖乙（参考@），各撑黑伞。\n场景：夜，外景为暴雨中的积水道路，内景为破旧面包车驾驶室（参考@）；驾驶台布满划痕。\n道具：粉钻戒指，已被吞下；二手逆变器，车座下；宠物箱，副驾驶。\n音色：成年男声\n限制：无字幕\n【画面内容】\n人物：不应读取镜头里的字段';
 const data=readPromptFoundation(prompt);
 assert.deepEqual(data.character.flatMap(row=>row.names),['李大川','法斗','保镖甲','保镖乙']);
 assert.deepEqual(data.prop.flatMap(row=>row.names),['粉钻戒指','二手逆变器','宠物箱']);
 assert.deepEqual(data.scene.flatMap(row=>row.names),['暴雨中的积水道路','破旧面包车驾驶室']);
 assert.match(data.character[0].text,/肤色偏深/);
});
test('无基础设定不会从镜头、音色或限制中生成实体',()=>{
 assert.deepEqual(readPromptFoundation('人物：张三\n【画面内容】\n道具：杯子'),{character:[],scene:[],prop:[]});
});

test('基础信息换行和中英文分号独立切分，嵌套括号及限制栏保持各自边界',()=>{
 const prompt='[基础信息]\r\n人物：梁素棠（动作（转身；抬手）;停顿）\r\n梁彩萍；梁守义\r\n场景：白日，室内外，陶家院。\r\n道具：陶婶的钥匙串一串；窗扣一副。\r\n音色：梁素棠，语气客气。\r\n限制：禁止字幕；不要背景音乐\r\n[画面内容]\r\n人物：张三';
 const rows=readPromptFoundation(prompt,{withSpans:true});
 assert.deepEqual(rows.character.map(row=>row.names),[['梁素棠'],['梁彩萍'],['梁守义']]);
 assert.equal(prompt.slice(rows.character[0].start,rows.character[0].end),'梁素棠（动作（转身；抬手）;停顿）');
 assert.deepEqual(rows.scene.map(row=>row.names),[['陶家院']]);
 assert.deepEqual(rows.prop.map(row=>row.names),[['钥匙串'],['窗扣']]);
});

test('同一行用分号声明不同分区，括号内的字段文字不会切换分区',()=>{
 const prompt='【基础设定】人物：甲（笔记：音色：不要动；场景：原样）；场景：日，内，陶家院;道具：窗扣一副；音色：甲，平静;限制：无字幕。';
 const rows=readPromptFoundationIntervals(prompt);
 assert.deepEqual(rows.map(row=>[row.category,prompt.slice(row.start,row.end)]),[
  ['character','甲（笔记：音色：不要动；场景：原样）'],
  ['scene','日，内，陶家院'],
  ['prop','窗扣一副'],
  ['audio','甲，平静'],
 ]);
});

test('镜头标题可附同行说明，方括号包住的续行主体仍属于原分区',()=>{
 const prompt='【基础设定】\n人物：甲\n场景：\n【陶家院】\n道具：窗扣\n[镜头]近景转中景。\n人物：乙\n道具：水杯';
 const rows=readPromptFoundation(prompt,{withSpans:true});
 assert.deepEqual(rows.character.map(row=>row.names),[['甲']]);
 assert.deepEqual(rows.scene.map(row=>row.names),[['陶家院']]);
 assert.equal(prompt.slice(rows.scene[0].start,rows.scene[0].end),'【陶家院】');
 assert.deepEqual(rows.prop.map(row=>row.names),[['窗扣']]);
});
