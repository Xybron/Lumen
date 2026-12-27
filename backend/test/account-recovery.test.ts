import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import dns from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { distribution } from '../../shared/distribution.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

test('email confirmation and password recovery protect station ownership and sessions', async t => {
  const root = await testTempDir('lumen-recovery-');
  process.env.LUMEN_DATA_DIR = root; process.env.LUMEN_DISTRIBUTION = '1';
  const { initDb, getDb } = await import('../src/db.js'); initDb();
  const { DistributionAccess } = await import('../src/distribution-access.js');
  const { login, sessionUser } = await import('../src/auth.js');
  const nativeFetch = globalThis.fetch;
  // internetFetch looks up the cloud host before it calls fetch. Answer the lookup
  // here as well, so the test never depends on DNS or a network connection.
  const systemLookup = dns.lookup;
  dns.lookup = (async () => [{address:'192.0.2.1',family:4}]) as unknown as typeof dns.lookup; syncBuiltinESMExports();
  const owner = randomUUID(), email = 'operator@example.invalid';
  let verifiedOwner = owner, verifiedEmail = email, invalidCode = false, failUpdate = false, signedInOwner = owner, renewal = 403;
  const calls: Array<{endpoint:string; body:any; method:string|undefined; headers:any}> = [];
  globalThis.fetch = async (input, options) => {
    if (!String(input).startsWith(distribution.url)) return nativeFetch(input, options);
    const endpoint = String(input).split('/').pop()!, body = options?.body ? JSON.parse(String(options.body)) : {};
    calls.push({endpoint, body, method:options?.method, headers:options?.headers});
    const json = (value:unknown,status=200) => new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
    if(endpoint.startsWith('releases?')) return json({},503);
    if(endpoint==='recover'||endpoint==='resend') return json({});
    if(endpoint==='verify') return invalidCode ? json({msg:'Token has expired or is invalid'},403) : json({access_token:'verified-only-token',refresh_token:'never-return-this',user:{id:verifiedOwner,email:verifiedEmail,email_confirmed_at:new Date().toISOString()}});
    if(endpoint==='user') return failUpdate ? json({msg:'New password should be different from the old password.',error_code:'same_password'},422) : json({id:owner});
    if(endpoint==='token?grant_type=password') return json({access_token:'signin-token',user:{id:signedInOwner,email,email_confirmed_at:new Date().toISOString()}});
    if(endpoint==='workspace') return json({workspace:null});
    if(endpoint==='signup') return json({});
    if(endpoint==='renew') return json({error:'renewal'},renewal);
    throw Error('Unexpected remote endpoint '+endpoint);
  };
  const make = async () => {
    const directory = await fs.mkdtemp(path.join(root,'station-'));
    const access = new DistributionAccess(directory,{id:randomUUID(),createdAt:new Date().toISOString(),mode:'local'} as any); await access.init();
    const app=express();app.use(express.json());app.use('/api',access.router);
    const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
    const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // A new station checks for updates in the background, and that request goes out
    // only after its host lookup. Let the check finish first, so each subtest counts
    // only the requests its own actions send. Fail rather than hang if it never ends.
    const settled=Date.now()+5000;
    while((await (await nativeFetch(`${base}/api/access/status`)).json()).checking){assert.ok(Date.now()<settled,'the background update check never finished');await new Promise(resolve=>setTimeout(resolve,5));}
    const post=async(action:string,body:unknown,origin?:string,cookie?:string)=>{const res=await nativeFetch(`${base}/api/access/${action}`,{method:'POST',headers:{'Content-Type':'application/json',...(origin?{Origin:origin}:{}),...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body)});return {status:res.status,headers:res.headers,body:await res.json()};};
    const close=async()=>{access.close();await new Promise<void>(resolve=>server.close(()=>resolve()));};
    return {access,directory,post,close};
  };
  try {
    await t.test('request and confirmation use fixed auth types; no credentials leave the backend',async()=>{
      const f=await make();try {
        assert.equal((await f.post('recover',{email:' OPERATOR@example.invalid ',type:'signup'})).status,200);
        assert.deepEqual(calls.at(-1)?.body,{email});
        assert.equal((await f.post('resend-signup',{email,type:'recovery'})).status,200);
        assert.deepEqual(calls.at(-1)?.body,{email,type:'signup'});
        const confirmed=await f.post('confirm-signup',{email,token:'12345678',type:'recovery'});
        assert.deepEqual(confirmed.body,{ok:true}); assert.equal(confirmed.headers.get('set-cookie'),null);
        assert.equal(calls.at(-1)?.body.type,'email');assert.equal(f.access.admitted,false);
        const count=calls.length;
        assert.equal((await f.post('recover',{email},'https://untrusted.invalid')).status,403);assert.equal(calls.length,count);
      } finally {await f.close();}
    });
    await t.test('invalid codes, weak passwords, and wrong verified identities cannot change a password',async()=>{
      const f=await make();try {
        const before=calls.length;
        assert.equal((await f.post('reset-password',{email,token:'12345678',password:'short'})).status,400);
        assert.equal((await f.post('reset-password',{email,token:'123',password:'new-password-123'})).status,400);
        assert.equal(calls.length,before,'Validate before consuming a code');
        invalidCode=true;assert.equal((await f.post('reset-password',{email,token:'12345678',password:'new-password-123'})).status,403);invalidCode=false;
        verifiedEmail='other@example.invalid';assert.equal((await f.post('reset-password',{email,token:'12345678',password:'new-password-123'})).status,401);verifiedEmail=email;
        assert.equal(calls.slice(before).some(call=>call.endpoint==='user'),false);
      } finally {invalidCode=false;verifiedEmail=email;await f.close();}
    });
    await t.test('successful reset updates offline password and revokes old local sessions without rewriting station data',async()=>{
      const f=await make();try {
        assert.equal((await f.post('signin',{email,password:'old-password-123'})).status,200);
        const previous=login(email,'old-password-123')!;let disconnected=false;f.access.setStationGuards(()=>null,reason=>{disconnected=reason==='reset';});
        const activation=await fs.readFile(path.join(f.directory,'activation.json'),'utf8');
        const reset=await f.post('reset-password',{email,token:'12345678',password:'new-password-123'});
        assert.equal(reset.status,200);assert.deepEqual(reset.body,{ok:true});assert(!JSON.stringify(reset).includes('verified-only-token'));
        const update=calls.at(-1)!;assert.equal(update.endpoint,'user');assert.equal(update.method,'PUT');assert.equal(update.headers.Authorization,'Bearer verified-only-token');
        assert.equal(disconnected,true,'Existing operator connections are closed after recovery');assert.equal(sessionUser(previous.sessionId),null);assert.equal(login(email,'old-password-123'),null);assert(login(email,'new-password-123'));
        assert.equal(f.access.admitted,false);assert.equal(f.access.productionAllowed,false);
        assert.equal(await fs.readFile(path.join(f.directory,'activation.json'),'utf8'),activation);
        assert(!JSON.stringify(getDb().prepare('SELECT * FROM users').all()).includes('new-password-123'));
      } finally {await f.close();}
    });
    await t.test('bound-account and active-production guards apply to recovery',async()=>{
      const f=await make();try {
        await f.post('signin',{email,password:'old-password-123'});
        const before=calls.length;
        assert.equal((await f.post('recover',{email:'other@example.invalid'})).status,409);
        f.access.setStationGuards(()=> 'Output is live',()=>{});
        assert.equal((await f.post('reset-password',{email,token:'12345678',password:'new-password-123'})).status,409);
        assert.equal(calls.length,before);
        // Another account under this address resets only its own password: the
        // station, its sessions and its offline password stay as they are.
        const activation=await fs.readFile(path.join(f.directory,'activation.json'),'utf8');
        f.access.setStationGuards(()=>null,()=>{});verifiedOwner=randomUUID();
        assert.equal((await f.post('reset-password',{email,token:'12345678',password:'new-password-123'})).status,200);
        assert.equal(await fs.readFile(path.join(f.directory,'activation.json'),'utf8'),activation);
        assert(login(email,'old-password-123'));assert.equal(login(email,'new-password-123'),null);
      } finally {verifiedOwner=owner;await f.close();}
    });
    await t.test('an account that was deleted and signed up again gets its station back',async()=>{
      const f=await make(),now=Date.now;try {
        const read=async()=>JSON.parse(await fs.readFile(path.join(f.directory,'activation.json'),'utf8'));
        assert.equal((await f.post('signin',{email,password:'old-password-123'})).status,200);
        const before=await read();signedInOwner=randomUUID();
        // While the service still knows the old activation, it is someone else's.
        renewal=200;assert.equal((await f.post('signin',{email,password:'new-password-123'})).status,409);
        // Not knowing is not a no: offline and server trouble change nothing.
        renewal=503;assert.equal((await f.post('signin',{email,password:'new-password-123'})).status,503);
        renewal=403;f.access.setStationGuards(()=>'Output is live.',()=>{});
        assert.equal((await f.post('signin',{email,password:'new-password-123'})).status,409);
        f.access.setStationGuards(()=>null,()=>{});assert.deepEqual(await read(),before);
        Date.now=()=>now()+61000; // Six attempts a minute.
        assert.equal((await f.post('signup',{email,password:'new-password-123'})).status,200);
        assert.equal((await f.post('confirm-signup',{email,token:'12345678'})).status,200);
        assert.equal((await f.post('signin',{email,password:'new-password-123'})).status,200);
        const after=await read();
        assert.equal(after.ownerId,signedInOwner);assert.equal(after.localUserId,before.localUserId,'notes and clips keep their author');
        assert.notEqual(after.deviceId,before.deviceId);assert.notEqual(after.secret,before.secret);assert.equal(after.lease,undefined);
        assert.equal(f.access.admitted,false);assert(login(email,'new-password-123'));
      } finally {Date.now=now;signedInOwner=owner;renewal=403;await f.close();}
    });
    await t.test('a rejected password can be corrected without consuming the email code again',async()=>{
      const f=await make();try {
        const before=calls.length;
        failUpdate=true;const failed=await f.post('reset-password',{email,token:'12345678',password:'old-password-123'});failUpdate=false;
        assert.equal(failed.status,422);assert.match(failed.body.error,/Choose a different password/);assert.equal(failed.body.recoveryVerified,true);
        const header=failed.headers.get('set-cookie')!;assert.match(header,/HttpOnly/);assert.match(header,/SameSite=Strict/);assert.match(header,/Max-Age=600/);
        const cookie=header.split(';')[0];assert(!JSON.stringify(failed.body).includes('verified-only-token'));
        invalidCode=true; // The real Supabase code was consumed by the first request.
        const retried=await f.post('reset-password',{email,token:'12345678',password:'different-password-123'},undefined,cookie);
        assert.equal(retried.status,200);assert.deepEqual(retried.body,{ok:true});
        assert.equal(calls.slice(before).filter(call=>call.endpoint==='verify').length,1);
        assert.equal(calls.slice(before).filter(call=>call.endpoint==='user').length,2);
        assert.match(retried.headers.get('set-cookie')!,/lumen_recovery=;/);
        assert.equal((await f.post('reset-password',{email,token:'12345678',password:'another-password-123'},undefined,cookie)).status,403,'Success invalidates the recovery session');
        const disk=await fs.readFile(path.join(f.directory,'activation.json'),'utf8');assert(!disk.includes(cookie.split('=')[1]));assert(!disk.includes('verified-only-token'));
      } finally {failUpdate=false;invalidCode=false;await f.close();}
    });
    await t.test('verified recovery cannot be reused by a different browser or email, and expires',async()=>{
      const f=await make(),now=Date.now;try {
        failUpdate=true;const failed=await f.post('reset-password',{email,token:'12345678',password:'old-password-123'});failUpdate=false;invalidCode=true;
        const cookie=failed.headers.get('set-cookie')!.split(';')[0],before=calls.filter(call=>call.endpoint==='user').length;
        assert.equal((await f.post('reset-password',{email,token:'12345678',password:'different-password-123'})).status,403);
        assert.equal((await f.post('reset-password',{email:'another@example.invalid',token:'12345678',password:'different-password-123'},undefined,cookie)).status,403);
        Date.now=()=>now()+11*60*1000;
        assert.equal((await f.post('reset-password',{email,token:'12345678',password:'different-password-123'},undefined,cookie)).status,403);
        assert.equal(calls.filter(call=>call.endpoint==='user').length,before);
      } finally {Date.now=now;failUpdate=false;invalidCode=false;await f.close();}
    });
    await t.test('leaving recovery clears the verified authorization',async()=>{
      const f=await make();try {
        failUpdate=true;const failed=await f.post('reset-password',{email,token:'12345678',password:'old-password-123'});failUpdate=false;invalidCode=true;
        const cookie=failed.headers.get('set-cookie')!.split(';')[0];
        assert.equal((await f.post('cancel-recovery',{},undefined,cookie)).status,200);
        assert.equal((await f.post('reset-password',{email,token:'12345678',password:'different-password-123'},undefined,cookie)).status,403);
      } finally {failUpdate=false;invalidCode=false;await f.close();}
    });
    await t.test('resending invalidates verified recovery and requests remain rate limited',async()=>{
      const f=await make();try {
        failUpdate=true;const failed=await f.post('reset-password',{email,token:'12345678',password:'old-password-123'});failUpdate=false;
        const cookie=failed.headers.get('set-cookie')!.split(';')[0];
        assert.equal((await f.post('recover',{email},undefined,cookie)).status,200);invalidCode=true;
        assert.equal((await f.post('reset-password',{email,token:'12345678',password:'different-password-123'},undefined,cookie)).status,403);
        for(let i=0;i<3;i++)assert.equal((await f.post('recover',{email})).status,200);
        const before=calls.length;assert.equal((await f.post('recover',{email})).status,429);assert.equal(calls.length,before);
      } finally {failUpdate=false;invalidCode=false;await f.close();}
    });
  } finally { globalThis.fetch=nativeFetch; dns.lookup=systemLookup; syncBuiltinESMExports(); await fs.rm(root,{recursive:true,force:true}); }
});
