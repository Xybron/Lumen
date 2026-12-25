import test,{type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {register} from 'node:module';
import {createHash,createPublicKey,randomUUID,verify} from 'node:crypto';
import {createRemoteHandler,PASS_SECONDS,StepError} from '../../supabase/functions/lumen-remote/handler.ts';
import {churchInEmail,joinCodeEmail} from '../../supabase/functions/lumen-remote/email.ts';
import {JoinCodes} from '../src/remote/codes.js';

const proof={deviceId:randomUUID(),secret:'a'.repeat(64)},hash=createHash('sha256').update(proof.secret).digest('hex');
const route='kD3vX0aLq9ZsT1uWb7Yc2A',other='Zz3vX0aLq9ZsT1uWb7Yc2Q';
const migration=fs.readFileSync(new URL('../../supabase/migrations/20261224220000_lumen_remote_links.sql',import.meta.url),'utf8');
type Dependencies=Parameters<typeof createRemoteHandler>[0];
const never=async():Promise<any>=>assert.fail('must not run');
/** Vault behind lumen_remote_pass_key: the first key that is saved stays. */
const vault=(saved?:string)=>{const box={saved,offered:[] as string[],passKey:async(offered?:string)=>{if(offered){box.offered.push(offered);box.saved??=offered;}return box.saved;}};return box;};
const handler=(deps:Partial<Dependencies>={})=>createRemoteHandler({passAccess:never,emailAccess:never,emailKey:never,passKey:vault().passKey,fetch:never,wait:never,...deps});
const post=(action:string,body:unknown,init:RequestInit={})=>new Request(`https://service.example/functions/v1/lumen-remote/${action}`,{method:'POST',body:typeof body==='string'?body:JSON.stringify(body),...init});
const get=(action:string)=>new Request(`https://service.example/functions/v1/lumen-remote/${action}`);
/** What the relay's Worker does with a pass, by the design: when it ends, or 0 when it's no good for this address. */
const passEnds=async(pass:string,address:string,keys:string[],at=Date.now())=>{
  const [payload,signature]=pass.split('.'),signed=new TextEncoder().encode(payload);
  for(const key of keys){
    const opened=await crypto.subtle.importKey('raw',Buffer.from(key,'base64url'),{name:'Ed25519'},false,['verify']);
    if(!await crypto.subtle.verify('Ed25519',opened,Buffer.from(signature,'base64url'),signed))continue;
    const said=JSON.parse(Buffer.from(payload,'base64url').toString());
    if(said.v===1&&said.route===address&&said.iat<=at/1000&&said.exp>at/1000)return said.exp*1000;
  }
  return 0;
};
const logged=(t:TestContext)=>{const lines:string[]=[];t.mock.method(console,'error',(...parts:unknown[])=>{lines.push(parts.join(' '));});return lines;};

// ── Passes ──────────────────────────────────────────────────────────────────
test('a pass says exactly one thing, and is good for that address only',async()=>{
  const at=Date.parse('2026-12-27T08:00:00.750Z'),asked:unknown[]=[];
  const run=handler({now:()=>at,passAccess:async(...args)=>{asked.push(args);return {available:true,email:false,askAgainBefore:null};}});
  const response=await run(post('pass',{...proof,route})),answer=await response.json();
  assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(asked,[[proof.deviceId,hash,route]],'the database sees a fingerprint of the secret');
  const iat=Math.floor(at/1000),exp=iat+6*3600,[payload,signature]=answer.pass.split('.');
  assert.equal(Buffer.from(payload,'base64url').toString(),`{"v":1,"route":"${route}","iat":${iat},"exp":${exp}}`);
  assert.deepEqual(answer,{pass:answer.pass,expiresAt:exp*1000,email:false});

  const {publicKeys}=await (await run(get('key'))).json(),[key]=publicKeys;
  assert.match(key,/^[\w-]{43}$/);assert.equal(Buffer.from(key,'base64url').length,32);assert.match(signature,/^[\w-]{86}$/);
  // Node's own crypto, then what a Worker does.
  assert(verify(null,Buffer.from(payload,'ascii'),createPublicKey({key:{kty:'OKP',crv:'Ed25519',x:key},format:'jwk'}),Buffer.from(signature,'base64url')));
  const [stranger]=(await (await handler()(get('key'))).json()).publicKeys;
  assert.equal(await passEnds(answer.pass,route,[key],at),answer.expiresAt);
  assert.equal(await passEnds(answer.pass,route,[stranger,key],at),answer.expiresAt,'also while the relay knows two keys');
  assert.equal(await passEnds(answer.pass,route,[key],answer.expiresAt),0,'not after its time');
  assert.equal(await passEnds(answer.pass,other,[key],at),0,'not for another address');
  const forged=Buffer.from(JSON.stringify({v:1,route:other,iat,exp})).toString('base64url');
  assert.equal(await passEnds(`${forged}.${signature}`,other,[key],at),0,'not with another payload');
  assert.equal(await passEnds(answer.pass,route,[stranger],at),0,'not signed by anyone else');
});
test('the pass answer says whether codes can be emailed, and when everyone has to be allowed again',async()=>{
  const ask=async(access:object)=>{const {pass,expiresAt,...rest}=await (await handler({passAccess:async()=>({available:true,...access})})(post('pass',{...proof,route}))).json();return rest;};
  assert.deepEqual(await ask({email:true,askAgainBefore:null}),{email:true});
  assert.deepEqual(await ask({email:'yes'}),{email:false},'only a real yes');
  assert.deepEqual(await ask({email:false,askAgainBefore:1798300800000}),{email:false,askAgainBefore:1798300800000});
});
test('one key pair, also when two copies of the function start at the same moment',async()=>{
  // Both read "no key yet" before either saves one.
  const box=vault();let reading=0,go=()=>{};const both=new Promise<void>(done=>{go=done;});
  const passKey=async(offered?:string)=>{if(offered)return box.passKey(offered);const saved=box.saved;if(++reading===2)go();await both;return saved;};
  const passAccess=async()=>({available:true}),copies=[handler({passKey,passAccess}),handler({passKey,passAccess})];
  const answers=await Promise.all(copies.map(async run=>(await run(post('pass',{...proof,route}))).json()));
  const [key,same]=await Promise.all(copies.map(async run=>(await (await run(get('key'))).json()).publicKeys[0]));
  assert.equal(box.offered.length,2);assert.notEqual(box.offered[0],box.offered[1]);assert.equal(key,same);
  for(const {pass} of answers)assert.notEqual(await passEnds(pass,route,[key]),0,'both signed with the key that was saved');
  // The database takes only this shape, so check what is offered against the migration itself.
  const shape=new RegExp(migration.match(/p_new !~ '([^']+)'/)![1]);for(const offered of box.offered)assert.match(offered,shape);
  // Ten requests at once in one copy still read and save once.
  const quiet=vault();let reads=0;const busy=handler({passAccess,passKey:async offered=>{if(!offered)reads++;return quiet.passKey(offered);}});
  await Promise.all(Array.from({length:10},()=>busy(post('pass',{...proof,route}))));
  assert.deepEqual([reads,quiet.offered.length],[1,1]);
});
test('the public half is for anyone, and the private half for nobody',async()=>{
  const box=vault(),run=handler({passKey:box.passKey}),text=await (await run(get('key'))).text(),{d,x}=JSON.parse(box.saved!);
  assert.deepEqual(JSON.parse(text),{publicKeys:[x]},'asking also makes the pair when there is none');
  assert(!text.includes(d));
  assert.equal((await run(post('key',{}))).status,405);
});
test('a key that can’t be used costs no attempt, is never replaced, and works again once it is mended',async t=>{
  const lines=logged(t),good=vault(),stranger=vault();await handler({passKey:good.passKey})(get('key'));await handler({passKey:stranger.passKey})(get('key'));
  const mixed=JSON.stringify({...JSON.parse(good.saved!),x:JSON.parse(stranger.saved!).x});
  for(const saved of ['','   ','{"kty":"OKP"','{}','null',mixed,JSON.stringify({kty:'EC',crv:'P-256',x:'AA',d:'AA'})]){
    const box=vault(saved),run=handler({passKey:box.passKey});
    const response=await run(post('pass',{...proof,route}));
    assert.equal(response.status,503,saved);assert.deepEqual(await response.json(),{error:'Remote links are temporarily unavailable. Please try again.'});
    assert.equal((await run(get('key'))).status,503);assert.equal(box.saved,saved);
    box.saved=good.saved;assert.equal((await run(get('key'))).status,200,'the same copy recovers by itself');
  }
  const down=handler({passKey:async()=>{throw new StepError('pass key unavailable 57P03');}});assert.equal((await down(post('pass',{...proof,route}))).status,503);
  assert.equal(lines.at(-1),'lumen-remote: pass failed: pass key unavailable 57P03');
  const private_=JSON.parse(good.saved!).d;assert(lines.length>10&&!lines.join('\n').includes(private_));
});
test('halves that don’t belong together are noticed on Deno too, which opens a key without looking at x',async t=>{
  const good=vault(),stranger=vault();await handler({passKey:good.passKey})(get('key'));await handler({passKey:stranger.passKey})(get('key'));
  const open=crypto.subtle.importKey.bind(crypto.subtle) as (...args:any[])=>Promise<CryptoKey>,seed=(d:string)=>Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.from(d,'base64url')]);
  t.mock.method(crypto.subtle,'importKey',(format:string,data:any,...rest:any[])=>data.d?open('pkcs8',seed(data.d),...rest):open(format,data,...rest));
  const lines=logged(t),mixed=JSON.stringify({...JSON.parse(good.saved!),x:JSON.parse(stranger.saved!).x});
  assert.equal((await handler({passKey:good.passKey})(get('key'))).status,200);
  assert.equal((await handler({passKey:vault(mixed).passKey})(post('pass',{...proof,route}))).status,503,'or the relay would refuse every pass');
  assert.deepEqual(lines,['lumen-remote: pass failed: the saved pass key can\'t be used']);
});
test('refusals keep their status and words, and carry no pass',async()=>{
  for(const [status,error] of [[403,'This computer activation is no longer valid. Sign in to continue.'],[409,'Another computer uses these links.'],[429,'Please wait.'],[503,'Paused.']] as const){
    const response=await handler({passAccess:async()=>({status,error})})(post('pass',{...proof,route}));
    assert.equal(response.status,status);assert.deepEqual(await response.json(),{error});
  }
  assert.equal((await handler({passAccess:async()=>({})})(post('pass',{...proof,route}))).status,403,'no answer is a no');
});

// ── What never gets as far as the database ──────────────────────────────────
const mail={...proof,to:'ama@example.com',code:'482913',requestId:randomUUID()};
test('malformed requests are refused before the database, the key and the mail provider',async()=>{
  const run=handler({passKey:never as any});
  for(const action of ['pass','email-code']){
    const whole={...mail,route};
    for(const body of ['','{','null','[]','"text"',{},{...whole,secret:'A'.repeat(64)},{...whole,secret:undefined},{...whole,deviceId:'1'},{...whole,deviceId:[proof.deviceId]}])
      assert.equal((await run(post(action,body as any))).status,401,JSON.stringify(body));
    assert.equal((await run(post(action,{...whole,extra:'x'.repeat(1024)}))).status,413);
    let sent=0;const endless=new ReadableStream({pull(controller){sent++;controller.enqueue(new Uint8Array(512).fill(32));}});
    assert.equal((await run(post(action,'',{body:endless,duplex:'half'} as RequestInit))).status,413,'also without a length');assert(sent<10);
    assert.equal((await run(get(action))).status,405);
  }
  for(const bad of [undefined,1,'',route.slice(1),route+'A',route.slice(0,21)+'B',route.slice(0,21)+'\n'])assert.equal((await run(post('pass',{...proof,route:bad}))).status,400,String(bad));
  for(const change of [{code:'48291'},{code:'4829130'},{code:'48 913'},{code:482913},{code:'４８２９１３'},{code:'482913\n'},{requestId:'1'},{requestId:undefined},{link:'https://example.com'},{church:'Grace'},{subject:'Hello'}])
    assert.equal((await run(post('email-code',{...mail,...change}))).status,400,JSON.stringify(change));
  assert.equal((await run(post('else',mail))).status,404);assert.equal((await run(get(''))).status,404);
});
test('one plain address, or no email',async()=>{
  const sent:string[]=[],run=handler({emailAccess:async()=>({available:true,church:'Grace',from:'remote@example.org'}),emailKey:async()=>'key',fetch:async(_url,init)=>{sent.push(...JSON.parse(String(init!.body)).to);return Response.json({id:'1'});}});
  const good=['ama@example.com','AMA@Example.COM','a.b-c_d+tag@mail.example.co.uk','o’brien@example.com'.replace('’','\''),'x@xn--bcher-kva.example','a@b.xn--p1ai',`${'l'.repeat(64)}@example.com`];
  for(const to of good)assert.equal((await run(post('email-code',{...mail,to}))).status,200,to);
  assert.deepEqual(sent,good,'sent as it was typed');
  for(const to of [undefined,'',7,['ama@example.com'],{},'ama','ama@','@example.com','ama@example','ama@@example.com','a@b@example.com','ama@example.com,kofi@example.com','ama@example.com;kofi@example.com',
    'ama@example.com kofi@example.com',' ama@example.com','ama@example.com ','ama@example.com\n','ama@example.com\r\nBcc: kofi@example.com','Ama <ama@example.com>','"ama"@example.com','<ama@example.com>','ama@example.com\u0000',
    'ama@exa\u200bmple.com','аma@example.com','ama@bücher.example','ama@-example.com','ama@example-.com','ama@.example.com','ama@example..com','ama@example.com.','.ama@example.com','ama.@example.com','a..b@example.com',
    'ama@127.0.0.1','ama@[127.0.0.1]','ama@example.1','ama%40x@example.com','ama!x@example.com','(ama)@example.com',`${'l'.repeat(65)}@example.com`,`a@${'d'.repeat(64)}.com`,`a@${'d.'.repeat(126)}com`]){
    const response=await run(post('email-code',{...mail,to}));
    assert.equal(response.status,400,JSON.stringify(to));assert.deepEqual(await response.json(),{error:'Check the email address.'});
  }
  assert.equal(sent.length,good.length);
});

// ── Emailed codes ───────────────────────────────────────────────────────────
const access=async()=>({available:true,church:'Grace Chapel',from:'remote@notify.example'});
test('a code is sent once, with nothing in it that a stranger could write or use',async t=>{
  const lines=logged(t),seen:any[]=[],asked:unknown[]=[];
  const run=handler({emailAccess:async(...args)=>{asked.push(args);return access();},emailKey:async()=>' re_key\n',fetch:async(url,init)=>{seen.push([url,init]);return Response.json({id:'49a3999c'});}});
  const response=await run(post('email-code',mail));
  assert.equal(response.status,200);assert.deepEqual(await response.json(),{sent:true});assert.equal(seen.length,1);assert.deepEqual(lines,[],'success leaves no trace');
  assert.deepEqual(asked,[[proof.deviceId,hash,createHash('sha256').update('ama@example.com').digest('hex')]],'the database never sees the address');
  const [url,init]=seen[0],body=JSON.parse(init.body);
  assert.equal(url,'https://api.resend.com/emails');assert.equal(init.method,'POST');assert.equal(init.redirect,'error');assert(init.signal instanceof AbortSignal);
  // Resend turns away requests without a User-Agent.
  assert.deepEqual(init.headers,{Authorization:'Bearer re_key','Content-Type':'application/json','Idempotency-Key':mail.requestId,'User-Agent':'lumen-remote/1'});
  assert.deepEqual(Object.keys(body),['from','to','subject','text','html']);
  assert.equal(body.from,'Lumen <remote@notify.example>');assert.deepEqual(body.to,['ama@example.com']);assert.equal(body.subject,'Your code for Lumen remote control');
  for(const part of [body.text,body.html]){
    assert(part.includes('482913'));assert(part.includes('Grace Chapel'));assert(!/undefined|\[object|NaN/.test(part));
    for(const secret of [proof.deviceId,proof.secret,mail.requestId,'ama@example.com','remote.lumenlive'])assert(!part.includes(secret));
  }
  assert(!/<a\b|href|<script|<form/i.test(body.html));
  assert.deepEqual([...body.html.matchAll(/https?:[^"'\s)]+/g)].map(([found])=>found),['https://lumenlive.app/images/email/lumen-icon-96.png','https://lumenlive.app/images/email/lumen-email-glass.jpg']);
  assert(!/https?:|www\./.test(body.text));
  assert.match(body.html,/mso-hide:all;">Your Lumen code is 482913\. It expires in 10 minutes\./,'the phone’s notification shows the code');
});
test('the text of the email',()=>{
  assert.equal(joinCodeEmail('004217','Grace Chapel').text,`Here’s your code: 004217

Enter it on the phone that opened the remote control link for Grace Chapel.

The code works once and expires in 10 minutes. Never share it.

Didn’t open a remote control link? You can safely ignore this email.

Lumen · Make room for the message.
`);
});
test('a church name is shown as text, and never when it could be bait',()=>{
  for(const name of ['Grace Chapel','St. Mary’s','R.C.C.G. Hope','C3 Church est. 1998','7th Day Adventist 1844','Church 2.0','Église São João','東京 教会','كنيسة النعمة','Rock & Roll <b>Church</b>','No. 1 Church'])assert.equal(churchInEmail(name),name);
  for(const name of [undefined,null,'','  ','\u202e\u200b','evil.example','Win at evil.example/login','https://x','http:x','WWW Prizes','see//here','a@b','bank@evil','Call 080 1234 5678','Text 12345','+44 (0)20 7946-0018','1.2.3.4','evil。com','ｅｖｉｌ．ｃｏｍ','evil\u200b.com','①②③④⑤','٠٨٠١٢','bit.ly prize','evil.рф','＠bank'])
    assert.equal(churchInEmail(name),'a church using Lumen',JSON.stringify(name));
  // False alarms only cost the neutral words, so they are fine.
  for(const name of ['Life.Church','Mt.Zion','教会。東京','Founded 1998-2026'])assert.equal(churchInEmail(name),'a church using Lumen');
  assert.equal(churchInEmail('evil.\u200bcom'),'evil. com','an invisible character becomes a gap, so nothing is left to tap');
  assert.equal(churchInEmail('Grace\u202e\u2028 Chapel\n'),'Grace Chapel');assert.equal([...churchInEmail('x'.repeat(200))].length,80);
  const {html,text}=joinCodeEmail('482913','<img src=x onerror=alert(1)> & "Sons\' House"');
  assert(html.includes('&#60;img src=x onerror=alert(1)&#62; &#38; &#34;Sons&#39; House&#34;'));assert(!html.includes('<img src=x'));assert(text.includes('<img src=x onerror=alert(1)> & "Sons\' House"'));
});
test('one mailbox has one fingerprint, however it is written',async()=>{
  const prints:string[]=[],run=handler({emailAccess:async(_d,_h,print)=>{prints.push(print);return {status:429,error:'Wait.'};}});
  for(const to of ['ama@example.com','Ama@Example.com','ama+one@example.com','AMA+two+three@example.com','kofi@example.com'])assert.equal((await run(post('email-code',{...mail,to}))).status,429);
  assert.equal(new Set(prints.slice(0,4)).size,1);assert.notEqual(prints[4],prints[0]);for(const print of prints)assert.match(print,/^[a-f0-9]{64}$/);
  // Gmail leaves out dots and has two names. Everywhere else a dot is another person.
  const distinct=async(...all:string[])=>{prints.length=0;for(const to of all)await run(post('email-code',{...mail,to}));return new Set(prints).size;};
  assert.equal(await distinct('amamensah@gmail.com','ama.mensah@gmail.com','A.m.a.Mensah@Gmail.com','ama.mensah+lumen@googlemail.com'),1);
  assert.equal(await distinct('ama.mensah@example.com','amamensah@example.com','amamensah@gmail.com','amamensah@notgmail.com','ama.mensah@notgmail.com','amamensah@gmail.com.example','ama.mensah@gmail.com.example','ama.mensah@gmail.co'),8);
});
test('emails that are off, refused or over a limit are never sent',async t=>{
  const lines=logged(t);
  for(const [status,error] of [[503,'Codes can’t be emailed right now.'],[403,'Not active.'],[429,'Too many codes.']] as const){
    const response=await handler({emailAccess:async()=>({status,error})})(post('email-code',mail));
    assert.equal(response.status,status);assert.deepEqual(await response.json(),{error});
  }
  assert.deepEqual(lines,[]);
  for(const [key,from] of [[undefined,'remote@notify.example'],['  ','remote@notify.example'],['re_key',undefined]] as const)
    assert.equal((await handler({emailAccess:async()=>({available:true,from}),emailKey:async()=>key})(post('email-code',mail))).status,503);
  assert.equal(new Set(lines).size,1);assert.equal(lines[0],'lumen-remote: email-code failed: the email key or sender is not configured');
});
/** Answers each try with the next response. */
const provider=(...answers:(()=>Response|Promise<Response>)[])=>{const tries:{key:string;body:string}[]=[],waits:number[]=[];return {tries,waits,deps:{
  emailAccess:access,emailKey:async()=>'re_key',wait:async(ms:number)=>{waits.push(ms);},
  fetch:async(_url:any,init:any)=>{tries.push({key:init.headers['Idempotency-Key'],body:init.body});return answers[tries.length-1]();},
} as Partial<Dependencies>};};
const said=(status:number,name:string)=>()=>Response.json({statusCode:status,name,message:'Trouble with ama@example.com'},{status});
const broken=()=>{throw new TypeError('fetch failed for ama@example.com with re_key');};
test('a busy or broken mail provider gets two more tries of the same email',async t=>{
  const lines=logged(t),ok=()=>Response.json({id:'1'});
  // The second one comes from something in front of the provider, which has no names for things.
  for(const trouble of [said(429,'rate_limit_exceeded'),()=>new Response('Slow down',{status:429}),said(409,'concurrent_idempotent_requests'),said(500,'internal_server_error'),()=>new Response('<html>Bad gateway',{status:502}),broken]){
    const mailer=provider(trouble,trouble,ok);
    assert.equal((await handler(mailer.deps)(post('email-code',mail))).status,200);
    assert.deepEqual(mailer.waits,[1000,2000]);assert.equal(new Set(mailer.tries.map(x=>x.key+x.body)).size,1,'the same key and content, so it arrives once');
  }
  assert.deepEqual(lines,[]);
});
test('a good status without the provider’s own answer doesn’t mean that the code was sent',async t=>{
  const lines=logged(t);
  for(const nonsense of [()=>new Response('<html>Back soon'),()=>new Response(''),()=>new Response(null,{status:204}),()=>Response.json(null),()=>Response.json({}),()=>Response.json({id:7}),()=>Response.json({message:'ama@example.com'})]){
    const mailer=provider(nonsense,nonsense,nonsense),response=await handler(mailer.deps)(post('email-code',mail));
    assert.equal(response.status,503,'or somebody would wait for an email that never comes');assert.equal(mailer.tries.length,3);assert.match(lines.pop()!,/^lumen-remote: email-code failed: the mail provider: 20[04]$/);
    const back=provider(nonsense,()=>Response.json({id:'1'}));assert.equal((await handler(back.deps)(post('email-code',mail))).status,200);
    assert.equal(new Set(back.tries.map(({key})=>key)).size,1,'if it was sent after all, it still arrives once');
  }
  assert.deepEqual(lines,[]);
});
test('when it can’t be sent the answer is plain, and the log holds a status and a fixed name',async t=>{
  const lines=logged(t);
  for(const [answer,tries,reason] of [
    [said(500,'application_error'),3,'500 application_error'],[broken,3,'TypeError'],[()=>{throw new DOMException('ama@example.com','TimeoutError');},3,'TimeoutError'],
    [said(403,'validation_error'),1,'403 validation_error'],[said(401,'restricted_api_key'),1,'401 restricted_api_key'],[said(429,'daily_quota_exceeded'),1,'429 daily_quota_exceeded'],[said(429,'monthly_quota_exceeded'),1,'429 monthly_quota_exceeded'],
    [said(422,'Bad address ama@example.com'),1,'422'],[()=>new Response('ama@example.com',{status:400}),1,'400'],
  ] as [()=>Response,number,string][]){
    const mailer=provider(answer,answer,answer),response=await handler(mailer.deps)(post('email-code',mail));
    assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'The code could not be sent. Please try again.'});
    assert.equal(mailer.tries.length,tries,reason);assert.equal(lines.pop(),`lumen-remote: email-code failed: the mail provider: ${reason}`);
  }
});
test('nothing sensitive reaches the log, whatever fails',async t=>{
  const lines=logged(t),leaky=async()=>{throw Error(`ama@example.com 482913 ${proof.secret} ${route} re_key Grace Chapel`);};
  for(const deps of [{passKey:leaky},{passAccess:leaky}])assert.equal((await handler(deps)(post('pass',{...proof,route}))).status,503);
  for(const deps of [{emailAccess:leaky},{emailAccess:access,emailKey:leaky}])assert.equal((await handler(deps)(post('email-code',mail))).status,503);
  assert.deepEqual(lines,['lumen-remote: pass failed: Error','lumen-remote: pass failed: Error','lumen-remote: email-code failed: Error','lumen-remote: email-code failed: Error']);
});

// ── The deployed entry point, with Supabase and Deno's server stood in for ──
const client='data:text/javascript,'+encodeURIComponent('export const createClient=(...args)=>globalThis.lumenTestClient(...args);');
register('data:text/javascript,'+encodeURIComponent(`export const resolve=async(name,context,next)=>name.startsWith('npm:@supabase/supabase-js')?{url:${JSON.stringify(client)},shortCircuit:true}:next(name,context);`));
test('the entry point calls the database exactly as the migration defines it',async t=>{
  const lines=logged(t),box=vault(),calls:[string,Record<string,unknown>][]=[],mails:unknown[]=[];let failing='',hanging='';
  let serve!:(req:Request)=>Promise<Response>;
  Object.assign(globalThis,{
    Deno:{env:{get:(name:string)=>name},serve:(next:typeof serve)=>{serve=next;}},
    lumenTestClient:(url:string,key:string,options:any)=>{
      assert.deepEqual([url,key,options.auth],['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY',{persistSession:false,autoRefreshToken:false}]);
      // Like the real one: a call is sent when somebody waits for it, and a signal that ends it makes an error without a code.
      return {rpc:(name:string,args:Record<string,any>={})=>{
        let signal:AbortSignal|undefined;
        const run=async()=>{
          calls.push([name,args]);
          if(name===hanging)return new Promise(done=>signal?.addEventListener('abort',()=>done({data:null,error:{code:'',message:`TimeoutError: secret ${JSON.stringify(args)}`}})));
          if(name===failing)return {data:null,error:{code:'57P03',message:`secret ${JSON.stringify(args)}`}};
          const data=name==='lumen_remote_pass_key'?await box.passKey(args.p_new??undefined)??null:name==='lumen_remote_email_key'?'re_key':name==='lumen_remote_email_access'?await access():{available:true,email:true,askAgainBefore:null};
          return {data,error:null};
        };
        return {abortSignal(given:AbortSignal){signal=given;return this;},then(ok:any,no:any){return run().then(ok,no);}};
      }};
    },
  });
  const original=globalThis.fetch;globalThis.fetch=async(_url,init)=>{mails.push(init);return Response.json({id:'1'});};t.after(()=>{globalThis.fetch=original;});
  await import('../../supabase/functions/lumen-remote/index.ts');
  // One copy of the function answers many churches, and the first request opens the key for all of them.
  const limits:number[]=[],timeout=AbortSignal.timeout.bind(AbortSignal),short=t.mock.method(AbortSignal,'timeout',(ms:number)=>{limits.push(ms);return timeout(30);});
  const answered=(request:Request)=>Promise.race([serve(request),new Promise<Response>((_,fail)=>setTimeout(fail,2000,Error('still waiting for the database')))]);
  hanging='lumen_remote_pass_key';for(let i=0;i<2;i++)assert.equal((await answered(post('pass',{...proof,route}))).status,503);
  assert.deepEqual(lines.splice(0),Array(2).fill('lumen-remote: pass failed: pass key unavailable without an answer'));hanging='';calls.length=0;
  const {pass}=await (await serve(post('pass',{...proof,route}))).json(),{publicKeys}=await (await serve(get('key'))).json();
  assert.notEqual(await passEnds(pass,route,publicKeys),0);
  assert.equal((await serve(post('email-code',mail))).status,200);assert.equal(mails.length,1);
  const mine={p_device:proof.deviceId,p_hash:hash};
  assert.deepEqual(calls,[['lumen_remote_pass_key',{p_new:null}],['lumen_remote_pass_key',{p_new:box.saved}],['lumen_remote_pass_access',{...mine,p_route:route}],
    ['lumen_remote_email_access',{...mine,p_address:createHash('sha256').update(mail.to).digest('hex')}],['lumen_remote_email_key',{}]]);
  for(const [name,args] of calls){
    const defined=migration.match(new RegExp(`create or replace function public\\.${name}\\(([^)]*)\\)`))![1];
    assert.deepEqual(Object.keys(args),defined.split(',').map(part=>part.trim().split(' ')[0]).filter(Boolean),name);
  }
  for(const [name,action,body] of [['lumen_remote_pass_access','pass',{...proof,route}],['lumen_remote_email_access','email-code',mail],['lumen_remote_email_key','email-code',mail]] as const){
    failing=name;assert.equal((await serve(post(action,body))).status,503,name);assert.match(lines.pop()!,/^lumen-remote: [a-z-]+ failed: [a-z ]+ unavailable 57P03$/);
    failing='';hanging=name;assert.equal((await answered(post(action,body))).status,503,name);assert.match(lines.pop()!,/^lumen-remote: [a-z-]+ failed: [a-z ]+ unavailable without an answer$/);hanging='';
  }
  short.mock.restore();assert(limits.length>10&&Math.max(...limits)<=6000,`${limits}: two calls in a row have to fit into the 15 seconds a station waits for a pass`);
  assert.deepEqual(lines,[]);
});
test('the function is reachable without a user, like the others that check an installation',()=>{
  const block=fs.readFileSync(new URL('../../supabase/config.toml',import.meta.url),'utf8').split(/^(?=\[)/m).find(part=>part.startsWith('[functions.lumen-remote]'))!;
  assert.match(block,/^verify_jwt = false$/m);assert.match(block,/^entrypoint = "\.\/functions\/lumen-remote\/index\.ts"$/m);
});

// ── The migration, read as text. What it does is tested in remote-links-policy.sql. ──
test('a code that is asked for again as soon as the station allows it goes out',()=>{
  // The first request often waits for a cold start and the second one doesn't, so less time passes here than there.
  const codes=new JoinCodes(()=>0);codes.make('link',mail.to,true);
  const station=codes.pause(mail.to)/1000,cloud=Number(migration.match(/address_wait_seconds integer not null default (\d+)/)![1]);
  assert(station-cloud>=15&&cloud>=30,`${station} seconds there, ${cloud} here`);
});
test('the migration adds only its own things and gives client roles none of them',()=>{
  const sql=migration.replace(/^\s*--.*$/gm,'');
  const tables=[...sql.matchAll(/create table if not exists (public\.\w+)/g)].map(([,name])=>name);assert.equal(tables.length,5);
  const revoked=sql.match(/revoke all on (public\.[^;]*?) from public, anon, authenticated;/)![1].split(',').map(name=>name.trim());
  assert.deepEqual(revoked.sort(),[...tables].sort());for(const name of tables)assert(sql.includes(`alter table ${name} enable row level security;`),name);
  const functions=[...sql.matchAll(/create or replace function ((?:public|lumen_ops)\.\w+)\([\s\S]*?as \$\$/g)];assert.equal(functions.length,6);
  const closing=sql.slice(sql.indexOf('do $$ declare f text;'));
  for(const [definition,name] of functions){assert.match(definition,/ set search_path = ''/,name);assert(closing.includes(`${name}(`),`${name} is revoked`);}
  for(const [,granted,role] of sql.matchAll(/grant ([^;]*?) to (\w+)/g))assert.equal(role,'service_role',granted);
  // Every object it creates, changes or empties is one of its own.
  for(const [,name] of sql.matchAll(/(?:create table if not exists|create or replace function|alter table|insert into|update|delete from|trigger \w+ after update of \w+ on) ((?:public|lumen_ops|vault|auth)\.\w+)/g))assert.match(name,/^(public\.lumen_remote_|lumen_ops\.(on_remote_emails|clean_remote)$)/);
  assert(!/\b(drop|truncate)\b/i.test(sql));
  assert.equal(PASS_SECONDS,6*3600,'its comments promise passes of six hours');
});
