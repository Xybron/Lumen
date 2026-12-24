import {authoringRequest, AUTHORING_MODEL, type AuthoringOperation} from '../../../shared/authoring-cloud.js';
interface Access {available?:boolean;status?:number;error?:string}
interface Dependencies {
  authorize:(deviceId:string,hash:string,cost:number)=>Promise<Access>;
  // Returns the Pro time a job reserved when it did not finish. spent: the
  // provider ran it and billed us, so it stays in the free budget.
  refund?:(deviceId:string,hash:string,cost:number,spent:boolean)=>Promise<void>;
  key:()=>Promise<string|undefined>;
  fetch?:typeof fetch;
}
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
const unavailable=()=>json({error:'Intelligent authoring is temporarily unavailable. Please try again shortly.'},503);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
async function boundedJSON(body:ReadableStream<Uint8Array>|null,limit:number){
  if(!body)throw Error();const reader=body.getReader(),decoder=new TextDecoder();let raw='',size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw Error();}raw+=decoder.decode(value,{stream:true});}return JSON.parse(raw+decoder.decode());}finally{reader.releaseLock();}
}
export function createAuthoringHandler(deps:Dependencies){
  return async(req:Request):Promise<Response>=>{
    try{
      if(req.method!=='POST')return json({error:'Method not allowed.'},405);
      if(new URL(req.url).pathname.split('/').pop()!=='generate')return json({error:'Not found.'},404);
      let body:any;try{body=await boundedJSON(req.body,1000000);}catch{return json({error:'Invalid or oversized request.'},400);}
      if(!body||typeof body.deviceId!=='string'||!uuid.test(body.deviceId)||typeof body.secret!=='string'||!/^[a-f0-9]{64}$/.test(body.secret))return json({error:'Invalid activation.'},401);
      let request:Record<string,unknown>;
      try{
        if(Object.keys(body).some(k=>!['deviceId','secret','operation','input'].includes(k)))throw Error();
        request=authoringRequest(body.operation as AuthoringOperation,body.input);
      }catch{return json({error:'Choose valid notes, lyrics or a transcript to prepare.'},400);}
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body.secret))),x=>x.toString(16).padStart(2,'0')).join('');
      const access=await deps.authorize(body.deviceId,hash,0);
      if(!access.available)return json({error:access.error||'Activate this computer to use intelligent authoring.'},access.status||403);
      const key=(await deps.key())?.trim();if(!key){console.error('lumen-authoring: provider key is not configured');return unavailable();}
      // A social set reads a whole recap: more than a quick edit, less than a transcript.
      let cost=body.operation==='recap'||body.operation==='shorts'?8:body.operation==='social'?4:1;
      let reservation=await deps.authorize(body.deviceId,hash,cost);
      // Before the limits migration the database knows only costs 1 and 8.
      if(cost===4&&reservation.status===400){cost=1;reservation=await deps.authorize(body.deviceId,hash,cost);}
      if(!reservation.available)return json({error:reservation.error||'Intelligent authoring is temporarily unavailable.'},reservation.status||403);
      let delivered=false,spent=false;
      const signal=AbortSignal.any([req.signal,AbortSignal.timeout(115000)]);
      try{
        const response=await(deps.fetch??fetch)('https://api.openai.com/v1/chat/completions',{
          method:'POST',redirect:'error',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify(request),
          signal,
        });
        spent=response.ok;
        if(!response.ok){await response.body?.cancel();console.error('lumen-authoring: provider request failed',response.status);return response.status===429?json({error:'Intelligent authoring is busy. Please try again later.'},429):unavailable();}
        const result=await boundedJSON(response.body,1000000),choice=result.choices?.[0];
        if(choice?.finish_reason!=='stop'||choice.message?.refusal||typeof choice.message?.content!=='string')return json({error:'The generated text was incomplete. Your original content is unchanged. Please try again.'},502);
        const content=JSON.parse(choice.message.content);
        if(!content||typeof content!=='object'||Array.isArray(content)){console.error('lumen-authoring: provider result was not an object');return unavailable();}
        // Source text and provider responses are never persisted or logged here.
        delivered=true;
        return json({result:content,model:AUTHORING_MODEL});
      }
      // Cancelled or timed out after sending: the provider may still finish and bill it.
      catch(e){spent||=signal.aborted;throw e;}
      finally{if(!delivered)await deps.refund?.(body.deviceId,hash,cost,spent).catch(()=>console.error('lumen-authoring: refund failed'));}
    }catch(e){
      // Only our own error text or the error type: a parse error can quote provider output.
      console.error('lumen-authoring: request failed',e instanceof SyntaxError?'SyntaxError':e instanceof Error?`${e.name}: ${e.message.slice(0,120)}`:'Unknown');
      return unavailable();
    }
  };
}
