const test = require('node:test');
const assert = require('node:assert/strict');
const { requestText, testTextConnection } = require('./text-provider.cjs');

test('retired Doubao profiles stop before testing or generating through an alternate API',async()=>{
 const profile={provider:'doubaoWork',model:'turbo',endpoint:'https://example.invalid',apiKey:'synthetic'};
 const unused=()=>assert.fail('retired requests must not reach a model');
 const options={doubaoRun:unused,apiRun:unused,apiTest:unused};
 const retired=error=>error.code==='TEXT_PROVIDER_RETIRED';
 await assert.rejects(requestText(profile,options),retired);
 await assert.rejects(testTextConnection(profile,options),retired);
});

test('Gemini web account uses the browser session bridge instead of an API key',async()=>{
 const signal=new AbortController().signal;
 const result=await requestText({provider:'geminiWeb',model:'account-model',messages:[{role:'user',content:'正文'}]}, {
  signal,geminiRun:async(config,options)=>{assert.equal(config.model,'account-model');assert.equal(options.signal,signal);return '网页版正文';},
  apiRun:async()=>{throw new Error('must not use paid API');},
 });
 assert.equal(result,'网页版正文');
});
test('Gemini web connection test consumes and verifies actual text via its account bridge',async()=>{
 const result=await testTextConnection({provider:'geminiWeb',model:'auto'}, {geminiRun:async config=>{assert.match(config.messages[0].content,/连接成功/);return '连接成功';},apiTest:async()=>{throw new Error('must not use API');}});
 assert.equal(result.ok,true);assert.equal(result.protocol,'geminiWeb');assert.equal(result.message,'连接成功');
});

test('本机 Codex 配置进入本机通道，保留所选模型、推理档位和正文', async () => {
  let received;
  const result = await requestText({ provider: 'codexLocal', model: 'gpt-6-luna', reasoningEffort: 'high', messages: [{ role: 'user', content: '剧本' }] }, {
    codexRun: async value => { received = value; return '处理结果'; },
    apiRun: async () => { throw Error('不应调用按量 API'); },
  });
  assert.equal(result, '处理结果');
  assert.equal(received.model, 'gpt-6-luna');
  assert.equal(received.reasoningEffort, 'high');
});

test('已有 API 配置保持原来的请求路径', async () => {
  const result = await requestText({ provider: 'openai', model: 'gpt-4o' }, {
    codexRun: async () => { throw Error('不应调用 Codex'); },
    apiRun: async () => '原接口结果',
  });
  assert.equal(result, '原接口结果');
});

test('测试本机 Codex 连接检查实际返回正文', async () => {
  const result = await testTextConnection({ provider: 'codexLocal', model: 'gpt-6-sol', reasoningEffort: 'medium' }, {
    codexRun: async value => {
      assert.match(value.messages[0].content, /连接成功/);
      return '连接成功';
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.message, '连接成功');
});

test('Codex effort selections reach both connection tests and real execution arguments unchanged',async()=>{for(const effort of ['low','medium','high','xhigh','max','ultra']){let received;await testTextConnection({provider:'codexLocal',model:'gpt-6.1-terra',reasoningEffort:effort},{codexRun:async config=>{received=config;return '连接成功';}});assert.equal(received.reasoningEffort,effort);const args=require('./codex-local.cjs').buildCodexArgs(received,'C:/temp/result.txt','C:/temp/work');assert(args.includes('model_reasoning_effort="'+effort+'"'));}});

test('WorkBuddy streams a complete long analysis at the configured output budget with DeepSeek thinking explicitly disabled',async()=>{
 const config={endpoint:'http://127.0.0.1:7864/v1',model:'cn:deepseek-v4.1-flash',apiKey:'fixture-only'};
 const sent=[],part='长段隔离回包'.repeat(1500);
 const fetchFn=async(url,{body})=>{
  const data=JSON.parse(body);sent.push({url,data});
  if(url.includes('127.0.0.1')&&data.stream&&data.thinking?.type!=='disabled')return Response.json({error:{message:'模拟网关默认开启思考'}},{status:400});
  if(!data.stream)return Response.json({choices:[{message:{content:'隔离正文'},finish_reason:'stop'}]});
  return new Response(new ReadableStream({start(controller){
   const encoder=new TextEncoder();
   for(const content of [part,part])controller.enqueue(encoder.encode('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n'));
   controller.enqueue(encoder.encode('data: [DONE]\n\n'));controller.close();
  }}));
 };
 const options={fetchFn,requestScheduler:{run:(_config,op)=>op()}};
 const messages=[{role:'user',content:'隔离剧本'}];
 assert.equal((await testTextConnection(config,options)).ok,true);
 for(const endpoint of ['http://127.0.0.1:7863/v1',config.endpoint])for(const maxOutputTokens of [4096,16384]){
  assert.equal(await requestText({...config,endpoint,artAnalysis:true,analysisMode:true,maxOutputTokens,messages},options),part+part);
  assert.equal(sent.at(-1).data.stream,true);
  assert.equal(sent.at(-1).data.max_tokens,maxOutputTokens);
  assert.deepEqual(sent.at(-1).data.thinking,{type:'disabled'});
  assert.equal('reasoning_effort' in sent.at(-1).data,false);
 }
 assert.equal(sent[0].data.stream,false);
 assert.equal(sent[1].data.model,config.model);
 assert.equal(await requestText({...config,endpoint:'https://example.test/v1',artAnalysis:true,analysisMode:true,maxOutputTokens:16384,messages},options),part+part);
 assert.deepEqual(sent.at(-1).data.thinking,{type:'disabled'});
 assert.equal(sent.at(-1).data.stream,true);
 const refused={...options,fetchFn:async()=>{throw Object.assign(new TypeError('fetch failed'),{cause:{code:'ECONNREFUSED'}})}};
 await assert.rejects(requestText({...config,artAnalysis:true,messages},refused),/WorkBuddy.*号池.*ECONNREFUSED/);
});

test('a WorkBuddy art 400 stays a single explicit non-thinking request',async()=>{
 const sent=[];
 await assert.rejects(requestText({endpoint:'http://127.0.0.1:7863/v1',model:'Work-Deepseek-V4.1-Flash',apiKey:'fixture-only',
  artAnalysis:true,analysisMode:true,maxOutputTokens:4096,messages:[{role:'user',content:'隔离数据'}]},{
  fetchFn:async(_url,{body})=>{sent.push(JSON.parse(body));return Response.json({error:{message:'模拟参数错误'}},{status:400});}
 }),error=>error.httpStatus===400&&/模拟参数错误/.test(error.message));
 assert.equal(sent.length,1);
 assert.deepEqual(sent[0].thinking,{type:'disabled'});
});
