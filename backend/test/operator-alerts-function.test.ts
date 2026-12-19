import test from 'node:test';
import assert from 'node:assert/strict';
import {createAlertsHandler,type Claim,type Result} from '../../supabase/functions/lumen-alerts/handler.ts';

const secret='a'.repeat(64),token='123456:secret-bot-token',chat='987654';
const wake=(headers:Record<string,string>={'x-lumen-alerts-secret':secret},method='POST')=>new Request('https://service.example/lumen-alerts',{method,headers,body:method==='POST'?'{}':undefined});
const telegram=(answer:(text:string)=>Response|Promise<Response>)=>{
  const sent:string[]=[];
  const fetch=async(url:any,init?:any)=>{
    assert.equal(String(url),`https://api.telegram.org/bot${token}/sendMessage`);
    const body=JSON.parse(String(init.body));
    assert.equal(body.chat_id,chat);assert.deepEqual(body.link_preview_options,{is_disabled:true});assert.equal(body.parse_mode,undefined,'Plain text: church names need no escaping');
    sent.push(body.text);return answer(body.text);
  };
  return {sent,fetch:fetch as typeof globalThis.fetch};
};
const queue=(claims:Claim[])=>{
  const finished:Result[][]=[];let claimed=0;
  return {finished,get claimed(){return claimed;},deps:{
    claim:async(s:string)=>{assert.equal(s,secret);claimed++;return claims.shift()??{status:200,token,chat,alerts:[]};},
    finish:async(s:string,results:Result[])=>{assert.equal(s,secret);finished.push(results);},
  }};
};

test('sends claimed alerts to Telegram in order and settles each one',async()=>{
  const {sent,fetch}=telegram(()=>Response.json({ok:true,result:{}}));
  const q=queue([{status:200,token,chat,alerts:[{id:1,message:'🆕 New church: Grace Chapel'},{id:2,message:'💻 Grace Chapel activated Lumen on a computer.'}]}]);
  const response=await createAlertsHandler({...q.deps,fetch})(wake());
  assert.equal(response.status,200);assert.deepEqual(await response.json(),{sent:2,failed:0});
  assert.deepEqual(sent,['🆕 New church: Grace Chapel','💻 Grace Chapel activated Lumen on a computer.']);
  assert.deepEqual(q.finished,[[{id:1,error:null},{id:2,error:null}]]);
  assert.equal(q.claimed,2,'Keeps claiming until the queue is empty');
});

test('refuses callers without the database wake secret before touching the queue',async()=>{
  const q=queue([]);const handler=createAlertsHandler({...q.deps,fetch:async()=>assert.fail('must not send')});
  assert.equal((await handler(wake({}))).status,401);
  assert.equal((await handler(wake({'x-lumen-alerts-secret':'not-hex'}))).status,401);
  assert.equal((await handler(wake(undefined,'GET'))).status,405);
  assert.equal(q.claimed,0);
  const refused=queue([{status:401}]);
  assert.equal((await createAlertsHandler({...refused.deps,fetch:async()=>assert.fail('must not send')})(wake())).status,401,'A well-formed but wrong secret is refused by the database');
});

test('leaves alerts queued when Telegram is not configured yet',async()=>{
  const q=queue([{status:503,error:'Telegram is not configured.'}]);
  const response=await createAlertsHandler({...q.deps,fetch:async()=>assert.fail('must not send')})(wake());
  assert.equal(response.status,503);assert.deepEqual(q.finished,[]);
});

test('records Telegram errors without the bot token and backs off after a rate limit',async()=>{
  let call=0;
  const {sent,fetch}=telegram(()=>{
    call++;
    if(call===1)return Response.json({ok:false,description:`Bad Request: chat not found for bot${token}`},{status:400});
    if(call===2)return Response.json({ok:false,description:'Too Many Requests: retry after 17',parameters:{retry_after:17}},{status:429});
    return assert.fail('Nothing is sent after a rate limit');
  });
  const q=queue([{status:200,token,chat,alerts:[{id:1,message:'one'},{id:2,message:'two'},{id:3,message:'three'}]}]);
  const response=await createAlertsHandler({...q.deps,fetch})(wake());
  assert.deepEqual(await response.json(),{sent:0,failed:2});
  assert.deepEqual(sent,['one','two']);
  const [results]=q.finished;
  assert.equal(results[0].error,'Telegram HTTP 400: Bad Request: chat not found for bot[token]');
  assert.deepEqual(results[1],{id:2,error:'Telegram rate limit: Too Many Requests: retry after 17',retry_after:17});
  assert.deepEqual(results[2],{id:3,error:'Waiting for Telegram rate limit',retry_after:17});
  assert.equal(q.claimed,1,'Stops claiming while rate limited');
  for(const result of results)assert.ok(!String(result.error).includes(token));
});

test('network failures store only the error type, never a URL that holds the token',async()=>{
  const q=queue([{status:200,token,chat,alerts:[{id:7,message:'x'}]}]);
  const fetch=async()=>{throw new TypeError(`error sending request for url (https://api.telegram.org/bot${token}/sendMessage)`);};
  const logged:unknown[][]=[];const original=console.error;console.error=(...args:unknown[])=>{logged.push(args);};
  try{
    const response=await createAlertsHandler({...q.deps,fetch:fetch as typeof globalThis.fetch})(wake());
    assert.deepEqual(await response.json(),{sent:0,failed:1});
  }finally{console.error=original;}
  assert.deepEqual(q.finished,[[{id:7,error:'Network error (TypeError)'}]]);
  assert.ok(!JSON.stringify(logged).includes(token));
});

test('a database failure answers 503 without details',async()=>{
  const handler=createAlertsHandler({claim:async()=>{throw new Error('Alert claim failed PGRST');},finish:async()=>{},fetch:async()=>assert.fail('must not send')});
  const original=console.error;console.error=()=>{};
  try{const response=await handler(wake());assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'Alerts are temporarily unavailable.'});}
  finally{console.error=original;}
});
