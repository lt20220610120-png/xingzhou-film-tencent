import test from 'node:test';
import assert from 'node:assert/strict';
import {libTVUploadProgressText} from '../src/v06/libtvUploadProgress.js';

test('LibTV upload status distinguishes waiting for the shared transfer and shows measured fields only',()=>{
 const shown=libTVUploadProgressText({
  completed:8,total:9,reused:6,pendingBytes:12*1024*1024,attempt:2,elapsedMs:40_120,
  waitingReuse:true,percentage:67,speed:1200,eta:3000,url:'https://hidden.invalid/',
 });
 assert.equal(shown,'等待复用 · 已就绪 8/9，其中复用 6 · 剩余待传 12 MiB · 第 2 次尝试 · 已用 40 秒');
 assert.doesNotMatch(shown,/%|\/s|剩余时间|hidden/);
 assert.equal(libTVUploadProgressText({completed:0,total:2,pendingBytes:0,waitingReuse:true}),
  '等待复用 · 已就绪 0/2');
});
