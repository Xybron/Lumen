// Isolated signed cloud fixture; never imported by the application.
import fs from 'node:fs/promises';
import path from 'node:path';
import { generateKeyPairSync, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import {pathToFileURL} from 'node:url';
const backend=path.resolve(process.env.LUMEN_TEST_BACKEND||path.join(import.meta.dirname,'../dist/server.js'));
const {distribution}=await import(pathToFileURL(path.resolve(path.dirname(backend),'../../shared/distribution.js')).href);
if (!process.send || !path.basename(process.env.LUMEN_DATA_DIR || '').startsWith('lumen-update-browser-')) throw Error('Disposable IPC fixture required');
const directory=process.env.LUMEN_DATA_DIR, keyfile=path.join(directory,'fixture-key.pem');
let pem;try{pem=await fs.readFile(keyfile,'utf8')}catch{pem=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'});await fs.writeFile(keyfile,pem,{mode:0o600});}
const privateKey=createPrivateKey(pem);distribution.publicKey=createPublicKey(privateKey).export({type:'spki',format:'pem'});
const nativeFetch=globalThis.fetch;
let plan=process.env.LUMEN_TEST_PLAN || 'pro', proExpiresAt=null, upgradeRequest=null;
let mode=process.env.LUMEN_TEST_RELEASE || 'none', online=true, released=false, cloudDenied=false, cloudChecks=0, cloudTokens=0, proof;
const owner='3be6cf05-c388-4456-a6f5-2decd2fe18de', workspace={id:'4be6cf05-c388-4456-a6f5-2decd2fe18de',name:'Light & Life Church',location:'Accra',license_status:'approved'};
function signed(value){const payload=Buffer.from(JSON.stringify(value)).toString('base64url');return{payload,signature:sign(null,Buffer.from(payload),privateKey).toString('base64url')}}
globalThis.fetch=async(input,init)=>{
 const url=String(input);if(!url.startsWith(distribution.url))return nativeFetch(input,init);
 if(!online)throw Error('Fixture offline');
 const body=init?.body?JSON.parse(init.body):{},json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
 if(url.includes('/releases?'))return json(signed({kind:'release',issuer:distribution.issuer,platform:process.platform,arch:process.arch,channel:'stable',checkedAt:Math.floor(Date.now()/1000),release:mode==='none'?null:{platform:process.platform,arch:process.arch,channel:'stable',version:'1.2.0',minimum_version:mode==='required'?'1.2.0':'1.0.0',download_url:'https://example.invalid/lumen/download',sha256:'a'.repeat(64),notes:'Smoother scene transitions.\nImproved reliability for streaming and recording.',published_at:new Date().toISOString()}}));
 if(url.includes('/token?'))return json({access_token:'fixture',user:{id:owner,email_confirmed_at:new Date().toISOString()}});
 if(url.includes('/lumen-listening/')){
  if(!proof||proof.deviceId!==body.deviceId||proof.secret!==body.secret||cloudDenied||released)return json({error:'Cloud listening requires an active workspace.'},403);
  if(url.endsWith('/status')){cloudChecks++;return json({available:true});}
  if(url.endsWith('/token')){cloudTokens++;return json({token:'synthetic-token-not-a-provider-key'});}
 }
 if(url.endsWith('/upgrade-status')||url.endsWith('/upgrade-request')) {
  if(!proof||proof.deviceId!==body.deviceId||proof.secret!==body.secret||released)return json({error:'Invalid activation'},403);
  const alreadyPro=plan==='pro'&&(proExpiresAt===null||proExpiresAt*1000>Date.now());
  if(url.endsWith('/upgrade-request')&&!alreadyPro&&!upgradeRequest)upgradeRequest={id:'5be6cf05-c388-4456-a6f5-2decd2fe18de',status:'pending',requestedAt:new Date().toISOString(),reviewedAt:null};
  return json({alreadyPro,request:upgradeRequest});
 }
 if(url.endsWith('/workspace'))return json({workspace});
 if(url.endsWith('/release')){released=true;return json({released:true});}
 if(url.endsWith('/renew')&&released)return json({error:'Released'},403);
 if(url.endsWith('/activate')||url.endsWith('/renew')){proof=body;return json({lease:signed({kind:'license',issuer:distribution.issuer,version:1,plan,proExpiresAt,workspaceId:workspace.id,ownerId:owner,deviceId:body.deviceId,name:workspace.name,location:workspace.location,issuedAt:Math.floor(Date.now()/1000),expiresAt:Math.floor(Date.now()/1000)+30*86400})});}
 return json({ok:true});
};
process.on('message',message=>{if(message.mode)mode=message.mode;if(message.plan)plan=message.plan;if('proExpiresAt' in message)proExpiresAt=message.proExpiresAt;if(typeof message.online==='boolean')online=message.online;if(typeof message.cloudDenied==='boolean')cloudDenied=message.cloudDenied;process.send({ack:message.id,cloudChecks,cloudTokens});});
const {startLumenServer}=await import(pathToFileURL(backend).href);const station=await startLumenServer();
process.send({ready:true});process.on('SIGTERM',()=>void station.close().then(()=>process.exit(0)));
