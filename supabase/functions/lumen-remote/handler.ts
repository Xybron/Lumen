import {isRemoteRoute,toBase64Url} from '../../../shared/remote-link.js';
import {joinCodeEmail} from './email.ts';

// What a station can't do alone for a shared remote link: prove to the public relay that it's an activated
// Lumen computer, and email a join code to someone the church chose. Links, people and phones stay on the
// station. This never sees a link, and never stores, checks or accepts a code.
interface Access {available?:boolean;status?:number;error?:string}
interface Dependencies {
  // Both check the installation proof and count the attempt in one transaction.
  passAccess:(deviceId:string,secretHash:string,route:string)=>Promise<Access&{email?:boolean;askAgainBefore?:number|null}>;
  emailAccess:(deviceId:string,secretHash:string,addressHash:string)=>Promise<Access&{church?:string;from?:string}>;
  // The key that signs passes. An offered one is saved only when there is none yet, and what is saved comes
  // back, so two first requests at once end up with the same key.
  passKey:(offered?:string)=>Promise<string|undefined>;
  emailKey:()=>Promise<string|undefined>;
  fetch?:typeof fetch;
  now?:()=>number;
  wait?:(ms:number)=>Promise<void>;
}
interface Signer {publicKey:string;sign:(text:string)=>Promise<Uint8Array>}

/** Our own words for a failed step, safe to log. Any other error may quote a key, an address or a request. */
export class StepError extends Error {}
export const failureReason=(e:unknown)=>e instanceof StepError?e.message.slice(0,120):e instanceof Error?e.name:'Unknown';

/** Long enough for a morning of services when the cloud is down, short enough that a revoked computer loses the relay the same day. */
export const PASS_SECONDS=6*3600;
const TRIES=3;
const headers={'Content-Type':'application/json','Cache-Control':'no-store'};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// One plain address, by the rules the station uses: nothing that adds a second person, a name or a header.
const address=/^(?=.{1,64}@)[a-z0-9_'+-]+(?:\.[a-z0-9_'+-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/i;
// name+anything@ arrives in the same mailbox, so it shares one limit. Gmail also leaves out dots, and has two names.
const mailbox=(to:string)=>{
  const [name,host]=to.toLowerCase().replace(/\+[^@]*(?=@)/,'').split('@');
  return host==='gmail.com'||host==='googlemail.com'?`${name.replaceAll('.','')}@gmail.com`:`${name}@${host}`;
};
const encoder=new TextEncoder();
const sha256=async(text:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(text))),x=>x.toString(16).padStart(2,'0')).join('');

// Bound the body before allocating it, including chunked requests. Null when it's too large.
async function boundedText(body:ReadableStream<Uint8Array>|null,limit:number){
  if(!body)return '';const reader=body.getReader(),decoder=new TextDecoder();let raw='',size=0;
  try{while(true){const {done,value}=await reader.read();if(done)return raw+decoder.decode();size+=value.length;if(size>limit){await reader.cancel();return null;}raw+=decoder.decode(value,{stream:true});}}finally{reader.releaseLock();}
}

async function newPassKey(){
  const pair=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']) as CryptoKeyPair;
  const {x,d}=await crypto.subtle.exportKey('jwk',pair.privateKey);
  // Only these four. Runtimes disagree about a key's optional fields.
  return JSON.stringify({kty:'OKP',crv:'Ed25519',x,d});
}
async function openPassKey(saved:string):Promise<Signer>{
  try{
    const {kty,crv,x,d}=JSON.parse(saved);
    const key=await crypto.subtle.importKey('jwk',{kty,crv,x,d},{name:'Ed25519'},false,['sign']);
    const sign=async(text:string)=>new Uint8Array(await crypto.subtle.sign('Ed25519',key,encoder.encode(text)));
    // Deno ignores x when d is there. If they didn't belong together, the relay would refuse every pass.
    const check=await crypto.subtle.importKey('jwk',{kty,crv,x},{name:'Ed25519'},false,['verify']);
    if(await crypto.subtle.verify('Ed25519',check,await sign('lumen'),encoder.encode('lumen')))return {publicKey:x,sign};
  }catch{/* An error here can quote the key. */}
  throw new StepError('the saved pass key can\'t be used');
}

export function createRemoteHandler(deps:Dependencies){
  let opening:Promise<Signer>|undefined;
  const signer=()=>opening??=(async()=>{
    const saved=await deps.passKey()||await deps.passKey(await newPassKey());
    if(!saved)throw new StepError('the pass key could not be saved');
    return openPassKey(saved);
  })().catch(e=>{opening=undefined;throw e;});

  const givePass=async(body:any,secretHash:string)=>{
    if(!isRemoteRoute(body.route))return json({error:'Invalid request.'},400);
    // Before the attempt counts: a key we can't use must not cost a church its limit.
    const {sign}=await signer();
    const access=await deps.passAccess(body.deviceId,secretHash,body.route);
    if(!access.available)return json({error:access.error||'Activate this computer to use remote links.'},access.status||403);
    const iat=Math.floor((deps.now??Date.now)()/1000),exp=iat+PASS_SECONDS;
    const payload=toBase64Url(encoder.encode(JSON.stringify({v:1,route:body.route,iat,exp})));
    // Outside the pass, times are milliseconds like everywhere on the station.
    return json({pass:`${payload}.${toBase64Url(await sign(payload))}`,expiresAt:exp*1000,email:access.email===true,...(access.askAgainBefore?{askAgainBefore:access.askAgainBefore}:{})});
  };

  // Resend takes ten requests a second for everyone together, so a Sunday morning can need another try.
  // All tries carry the same key, so the email goes out once. Returns what went wrong, or nothing.
  const send=async(key:string,requestId:string,message:unknown)=>{
    for(let attempt=1;;attempt++){
      let problem:string,again=true;
      try{
        const response=await(deps.fetch??fetch)('https://api.resend.com/emails',{
          method:'POST',redirect:'error',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json','Idempotency-Key':requestId,'User-Agent':'lumen-remote/1'},
          body:JSON.stringify(message),signal:AbortSignal.timeout(6000),
        });
        const answer=await response.json().catch(()=>null),name=answer?.name;
        // The id is Resend's own word that it has the email. Without one, something else answered.
        if(response.ok&&typeof answer?.id==='string')return '';
        // The fixed name only. The message next to it can quote the address.
        problem=`${response.status}${typeof name==='string'&&/^[a-z_]{1,60}$/.test(name)?` ${name}`:''}`;
        // Of all the ways to be too many, only a used-up quota isn't over in a moment.
        again=response.ok||response.status>=500||response.status===429&&!/quota/.test(name)||name==='concurrent_idempotent_requests';
      }catch(e){problem=failureReason(e);}
      if(!again||attempt===TRIES)return problem;
      await(deps.wait??(ms=>new Promise<void>(done=>setTimeout(done,ms))))(attempt*1000);
    }
  };
  const emailCode=async(body:any,secretHash:string)=>{
    // No free text at all, or a station could make Lumen email strangers whatever it likes.
    if(Object.keys(body).some(name=>!['deviceId','secret','to','code','requestId'].includes(name))
      ||typeof body.code!=='string'||!/^\d{6}$/.test(body.code)||typeof body.requestId!=='string'||!uuid.test(body.requestId))return json({error:'Invalid request.'},400);
    if(typeof body.to!=='string'||body.to.length>254||!address.test(body.to))return json({error:'Check the email address.'},400);
    const access=await deps.emailAccess(body.deviceId,secretHash,await sha256(mailbox(body.to)));
    if(!access.available)return json({error:access.error||'Activate this computer to email codes.'},access.status||403);
    const key=(await deps.emailKey())?.trim();
    if(!key||!access.from)throw new StepError('the email key or sender is not configured');
    const problem=await send(key,body.requestId,{from:`Lumen <${access.from}>`,to:[body.to],...joinCodeEmail(body.code,access.church)});
    if(problem)throw new StepError(`the mail provider: ${problem}`);
    return json({sent:true});
  };

  return async(req:Request):Promise<Response>=>{
    const action=new URL(req.url).pathname.split('/').pop();
    if(action!=='pass'&&action!=='key'&&action!=='email-code')return json({error:'Not found.'},404);
    try{
      if(req.method!==(action==='key'?'GET':'POST'))return json({error:'Method not allowed.'},405);
      if(action==='key')return json({publicKeys:[(await signer()).publicKey]});
      const raw=await boundedText(req.body,1024);if(raw===null)return json({error:'Request is too large.'},413);
      let body:any;try{body=JSON.parse(raw);}catch{return json({error:'Invalid activation.'},401);}
      if(!body||typeof body.deviceId!=='string'||!uuid.test(body.deviceId)||typeof body.secret!=='string'||!/^[a-f0-9]{64}$/.test(body.secret))return json({error:'Invalid activation.'},401);
      const secretHash=await sha256(body.secret);
      return action==='pass'?await givePass(body,secretHash):await emailCode(body,secretHash);
    }catch(e){
      console.error(`lumen-remote: ${action} failed:`,failureReason(e));
      return json({error:action==='email-code'?'The code could not be sent. Please try again.':'Remote links are temporarily unavailable. Please try again.'},503);
    }
  };
}
