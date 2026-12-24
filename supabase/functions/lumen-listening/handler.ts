// plan and maxSessionSeconds are absent until the limits migration is applied.
interface Access {available?:boolean;status?:number;error?:string;plan?:string;maxSessionSeconds?:number}
interface Dependencies {
  // continuing: reconnecting a session that is already running. Limits on
  // Pro time, the free budget and fair use stop new sessions, never a running one.
  authorize:(deviceId:string,secretHash:string,mint:boolean,continuing:boolean)=>Promise<Access>;
  key:(plan?:string)=>string|undefined|Promise<string|undefined>;
  fetch?:typeof fetch;
}
const headers={'Content-Type':'application/json','Cache-Control':'no-store'};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
const unavailable=()=>json({error:'Cloud listening is temporarily unavailable. Please try again.'},503);
// Log only our own error text or the error type; a parse error can quote an upstream body.
export const failureReason=(e:unknown)=>e instanceof SyntaxError?'SyntaxError':e instanceof Error?`${e.name}: ${e.message.slice(0,120)}`:'Unknown';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const tokenPolicy={
  product:'streaming', expires_in_seconds:15, max_session_duration_seconds:10800,
  access:{streaming:{enabled:true},speech_to_speech:{enabled:false},sync:{enabled:false},dictation:{enabled:false},tts:{enabled:false},llm_gateway:{enabled:false}},
};

export function createListeningHandler(deps:Dependencies){
  return async(req:Request):Promise<Response>=>{
    try{
      const action=new URL(req.url).pathname.split('/').pop();
      if(req.method!=='POST')return json({error:'Method not allowed.'},405);
      if(action!=='status'&&action!=='token')return json({error:'Not found.'},404);
      // Bound the body before allocating it, including chunked requests.
      const reader=req.body?.getReader();let size=0,raw='';const decoder=new TextDecoder();
      if(reader)try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>1024){await reader.cancel();return json({error:'Request is too large.'},413);}raw+=decoder.decode(value,{stream:true});}raw+=decoder.decode();}finally{reader.releaseLock();}
      let body:any;try{body=JSON.parse(raw);}catch{return json({error:'Invalid activation.'},401);}
      if(!body||typeof body.deviceId!=='string'||!uuid.test(body.deviceId)||typeof body.secret!=='string'||!/^[a-f0-9]{64}$/.test(body.secret))return json({error:'Invalid activation.'},401);
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body.secret))),x=>x.toString(16).padStart(2,'0')).join('');
      if(body.continue!==undefined&&typeof body.continue!=='boolean')return json({error:'Invalid request.'},400);
      const continuing=body.continue===true;
      const access=await deps.authorize(body.deviceId,hash,false,continuing);
      if(!access.available)return json({error:access.error||'Activate this computer to use cloud listening.'},access.status||403);
      const key=(await deps.key(access.plan))?.trim();
      if(!key){console.error('lumen-listening: provider key is not configured');return unavailable();}
      if(action==='status')return json({available:true});
      const reservation=await deps.authorize(body.deviceId,hash,true,continuing);
      if(!reservation.available)return json({error:reservation.error||'Cloud listening could not start.'},reservation.status||403);
      // The database shortens a session that is finishing in its grace period.
      const limit=Number(reservation.maxSessionSeconds),maxSessionSeconds=Number.isInteger(limit)&&limit>=60&&limit<tokenPolicy.max_session_duration_seconds?limit:tokenPolicy.max_session_duration_seconds;
      const upstream=await(deps.fetch??fetch)('https://token.assemblyai.com/v1/token',{
        method:'POST',headers:{Authorization:key,'Content-Type':'application/json'},
        body:JSON.stringify({...tokenPolicy,max_session_duration_seconds:maxSessionSeconds}),signal:AbortSignal.timeout(10000),
      });
      if(!upstream.ok){await upstream.body?.cancel();console.error('lumen-listening: token request failed',upstream.status);return unavailable();}
      const result=await upstream.json();
      if(typeof result.token!=='string'||!result.token||result.token.length>16000){console.error('lumen-listening: token response was unusable');return unavailable();}
      return json({token:result.token,expiresInSeconds:15,maxSessionSeconds});
    }catch(e){console.error('lumen-listening: request failed',failureReason(e));return unavailable();} // Never return or log upstream bodies/credentials.
  };
}
