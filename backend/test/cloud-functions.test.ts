import test from 'node:test';
import assert from 'node:assert/strict';
import {register} from 'node:module';

// Runs the real function entry points: only the Supabase client and Deno's
// server are stood in for.
type Rpc=(name:string,args:any)=>{data?:unknown;error?:{code:string}|null};
let rpc:Rpc=()=>({data:null,error:null}),handler:(req:Request)=>Promise<Response>;
const table:any=new Proxy(()=>table,{get:(_t,key)=>key==='then'?undefined:key==='maybeSingle'||key==='single'?async()=>({data:null,error:null}):()=>table});
Object.assign(globalThis,{
  lumenTestClient:{rpc:async(name:string,args:any)=>({data:null,error:null,...rpc(name,args)}),from:()=>table,auth:{getUser:async()=>({data:{user:{id:'owner',email_confirmed_at:'now'}},error:null})}},
  Deno:{env:{get:()=>'test'},serve:(next:typeof handler)=>{handler=next;}},
});
const client='data:text/javascript,'+encodeURIComponent('export const createClient=()=>globalThis.lumenTestClient;');
// lumen-distribution has no package.json, so Node must be told its files are modules.
register('data:text/javascript,'+encodeURIComponent(`export const resolve=async(name,context,next)=>{
  if(name.startsWith('npm:@supabase/supabase-js'))return {url:${JSON.stringify(client)},shortCircuit:true};
  const found=await next(name,context);return found.url.includes('/functions/lumen-distribution/')?{...found,format:'module'}:found;
};`));
const load=async(name:string)=>{await import(`../../supabase/functions/${name}/index.ts`);return handler;};
const deviceId='12345678-1234-4123-8123-123456789abc',secret='b'.repeat(64);
const post=(url:string,body:BodyInit,extra:RequestInit={})=>new Request('https://service.example/'+url,{method:'POST',body,duplex:'half',headers:{Authorization:'Bearer t'},...extra} as RequestInit);
const missing={error:{code:'PGRST202'}};

test('licensing stops reading a request at 4 KB, also without a Content-Length',async()=>{
  const licensing=await load('lumen-distribution');let pulled=0;
  const endless=new ReadableStream({pull(controller){pulled++;if(pulled>1000)controller.close();else controller.enqueue(new Uint8Array(1024).fill(32));}});
  assert.equal((await licensing(post('activate',endless))).status,413);
  assert.ok(pulled<20,`read ${pulled} KB`);
  assert.equal((await licensing(post('activate','{'))).status,400,'broken JSON is still a bad request');
  assert.equal((await licensing(post('workspace',JSON.stringify({deviceId,name:'é'.repeat(80),location:'界'.repeat(120)})))).status,200,'the longest honest request fits');
  assert.equal((await licensing(post('workspace',JSON.stringify({x:'é'.repeat(2100)})))).status,413,'bytes are counted, not characters');
});
test('names lose invisible characters that reverse text or break lines',async()=>{
  const {clean}=await import('../../supabase/functions/lumen-distribution/request.ts');
  assert.equal(clean(' \u202aGrace\u2028 Chapel\u0085\u202c ',80),'Grace Chapel');
  assert.equal(clean('Église “St. Mary\'s” & 教会 نور\u200cها',80),'Église “St. Mary\'s” & 教会 نور\u200cها');
  assert.equal(clean('a\nb',80),'');assert.equal(clean('\u202e',80),'');assert.equal(clean('x'.repeat(81),80),'');assert.equal(clean(5,80),'');
});
test('listening uses the key for the plan, and the shared key before the limits migration',async()=>{
  const listening=await load('lumen-listening'),original=globalThis.fetch;let used='';
  globalThis.fetch=async(_url,init)=>{used=(init!.headers as any).Authorization;return Response.json({token:'t'});};
  try{
    for(const upgraded of [true,false]){
      rpc=(name,args)=>name==='lumen_listening_access'?{data:{available:true,...(upgraded?{plan:'free',maxSessionSeconds:10800}:{})}}:name==='lumen_listening_key_for'?upgraded?{data:'key-for-'+args.p_plan}:missing:{data:'shared-key'};
      assert.equal((await listening(post('token',JSON.stringify({deviceId,secret})))).status,200);
      assert.equal(used,upgraded?'key-for-free':'shared-key');
    }
  }finally{globalThis.fetch=original;}
});
test('a failed AI job is refunded before and after the limits migration',async()=>{
  const authoring=await load('lumen-authoring'),original=globalThis.fetch,quiet=console.error;
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'length'}]});const refunds:unknown[]=[];
  try{
    for(const upgraded of [true,false]){
      rpc=(name,args)=>name==='lumen_authoring_access'?{data:{available:true}}:name==='lumen_authoring_key'?{data:'key'}:(refunds.push(args.p_spent),upgraded||args.p_spent===undefined?{}:missing);
      assert.equal((await authoring(post('generate',JSON.stringify({deviceId,secret,operation:'notes-cleanup',input:{text:'notes',action:'clean'}})))).status,502);
    }
  }finally{globalThis.fetch=original;console.error=quiet;}
  assert.deepEqual(refunds,[true,true,undefined]);
});
