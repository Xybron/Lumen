// Exercise real local HTTP/cookie handling with a single-use cloud-code fixture.
// No recovery email is sent and no real account password is changed.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import express from 'express';
import {chromium} from 'playwright-core';
import {distribution} from '../../shared/distribution.js';
import { testTempDir } from '../../scripts/test-temp.mjs';
const directory=await testTempDir('lumen-recovery-browser-');
process.env.LUMEN_DATA_DIR=directory;process.env.LUMEN_DISTRIBUTION='1';
const {initDb,getDb}=await import('../dist/db.js');initDb();
const {DistributionAccess}=await import('../dist/distribution-access.js');
const email='recovery@example.invalid',owner=randomUUID(),nativeFetch=globalThis.fetch;
let verifyCalls=0,updateCalls=0,used=false,browser;
globalThis.fetch=async(input,options)=>{
 if(!String(input).startsWith(distribution.url))return nativeFetch(input,options);
 const url=String(input),body=options?.body?JSON.parse(String(options.body)):{};
 const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
 if(url.includes('/releases?'))return json({},503);
 if(url.endsWith('/recover'))return json({});
 if(url.endsWith('/verify')){verifyCalls++;if(used)return json({error_code:'otp_expired',msg:'Token has expired or is invalid'},403);used=true;return json({access_token:'fixture-recovery-token',user:{id:owner,email,email_confirmed_at:new Date().toISOString()}});}
 if(url.endsWith('/user')){updateCalls++;assert.equal(options.method,'PUT');assert.equal(options.headers.Authorization,'Bearer fixture-recovery-token');return body.password==='old-password-123'?json({error_code:'same_password',msg:'New password should be different from the old password.'},422):json({id:owner});}
 throw Error('Unexpected fixture request');
};
const access=new DistributionAccess(directory,{id:randomUUID(),createdAt:new Date().toISOString(),mode:'local'});await access.init();
const app=express();app.use(express.json());app.use('/api',access.router);app.use('/api',(_req,res)=>res.status(401).json({error:'Not signed in'}));
const frontend=path.resolve(import.meta.dirname,'../../frontend/dist');app.use(express.static(frontend));app.get('*',(_req,res)=>res.sendFile(path.join(frontend,'index.html')));
const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
try{
 browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
 const context=await browser.newContext({reducedMotion:'reduce'}),page=await context.newPage();page.setDefaultTimeout(10000);
 await page.goto(base+'/studio');await page.getByRole('button',{name:'Forgot password?',exact:true}).click();
 await page.getByLabel('Email address',{exact:true}).fill(email);await page.getByRole('button',{name:'Send recovery code',exact:true}).click();
 await page.getByLabel('Recovery code',{exact:true}).fill('12345678');await page.getByLabel('New password',{exact:true}).fill('old-password-123');
 await page.getByRole('button',{name:'Reset password',exact:true}).click();await page.getByText('Code verified. Choose your new password.',{exact:true}).waitFor();
 assert.match(await page.getByRole('alert').innerText(),/Choose a different password/);
 const recoveryCookie=(await context.cookies()).find(cookie=>cookie.name==='lumen_recovery');assert(recoveryCookie?.httpOnly);assert.equal(recoveryCookie.sameSite,'Strict');
 assert.equal(await page.evaluate(()=>document.cookie.includes('lumen_recovery')),false);
 await page.getByLabel('New password',{exact:true}).fill('different-password-123');await page.getByRole('button',{name:'Reset password',exact:true}).click();
 await page.getByRole('heading',{name:'Password updated.',exact:true}).waitFor();
 assert.equal(verifyCalls,1);assert.equal(updateCalls,2);assert.equal(access.admitted,false);
 assert.equal((await context.cookies()).some(cookie=>cookie.name==='lumen_recovery'),false);
 console.log(JSON.stringify({ok:true,checks:['single-use code','same-password rejection','real HttpOnly cookie on error response','successful password correction','one cloud verification','recovery cookie cleared']}));
}finally{await browser?.close();access.close();await new Promise(resolve=>server.close(resolve));globalThis.fetch=nativeFetch;getDb().close();await fs.rm(directory,{recursive:true,force:true});}
