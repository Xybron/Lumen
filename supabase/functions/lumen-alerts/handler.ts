// Sends queued operator alerts to Telegram. The database wakes this function
// when an alert is queued (and every 10 minutes while any are due), sending the
// wake secret it generated; the same secret claims and settles alerts, so only
// the database can make this function send anything.
export interface Alert {id:number;message:string}
export interface Claim {status:number;error?:string;token?:string;chat?:string;alerts?:Alert[]}
export interface Result {id:number;error:string|null;retry_after?:number}
interface Dependencies {
  claim:(secret:string)=>Promise<Claim>;
  finish:(secret:string,results:Result[])=>Promise<void>;
  fetch?:typeof fetch;
}
const headers={'Content-Type':'application/json','Cache-Control':'no-store'};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
// Network errors can quote the request URL, which holds the bot token: log and
// store only the error type.
export const failureReason=(e:unknown)=>e instanceof Error?e.name:'Unknown';
const rounds=4;

export function createAlertsHandler(deps:Dependencies){
  const send=async(token:string,chat:string,alert:Alert):Promise<Result>=>{
    try{
      const response=await(deps.fetch??fetch)(`https://api.telegram.org/bot${token}/sendMessage`,{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({chat_id:chat,text:alert.message,link_preview_options:{is_disabled:true}}),
        signal:AbortSignal.timeout(10000),
      });
      let body:any=null;try{body=await response.json();}catch{/* Telegram always answers JSON; anything else is an error below. */}
      if(response.ok&&body?.ok===true)return {id:alert.id,error:null};
      const description=typeof body?.description==='string'?`: ${body.description.split(token).join('[token]').slice(0,200)}`:'';
      if(response.status===429)return {id:alert.id,error:`Telegram rate limit${description}`,retry_after:Math.max(1,Math.min(3600,Number(body?.parameters?.retry_after)||30))};
      return {id:alert.id,error:`Telegram HTTP ${response.status}${description}`};
    }catch(e){return {id:alert.id,error:`Network error (${failureReason(e)})`};}
  };
  return async(req:Request):Promise<Response>=>{
    try{
      if(req.method!=='POST')return json({error:'Method not allowed.'},405);
      await req.body?.cancel();
      const secret=req.headers.get('x-lumen-alerts-secret')??'';
      if(!/^[a-f0-9]{64}$/.test(secret))return json({error:'Unauthorized.'},401);
      let sent=0,failed=0;
      for(let round=0;round<rounds;round++){
        const claim=await deps.claim(secret);
        if(claim.status===401)return json({error:'Unauthorized.'},401);
        if(claim.status===503){console.error('lumen-alerts: Telegram is not configured');return json({error:'Telegram is not configured.',sent,failed},503);}
        if(claim.status!==200||!claim.token||!claim.chat||!Array.isArray(claim.alerts))throw new Error('Unexpected claim response');
        if(!claim.alerts.length)break;
        const results:Result[]=[];let wait=0;
        // One at a time, oldest first, so alerts arrive in order. After a rate
        // limit the rest wait as long as Telegram asked.
        for(const alert of claim.alerts){
          if(wait){results.push({id:alert.id,error:'Waiting for Telegram rate limit',retry_after:wait});continue;}
          const result=await send(claim.token,claim.chat,alert);
          if(result.error===null)sent++;else{failed++;if(result.retry_after)wait=result.retry_after;}
          results.push(result);
        }
        await deps.finish(secret,results);
        if(wait)break;
      }
      if(failed)console.error('lumen-alerts: some alerts failed and will be retried',failed);
      return json({sent,failed});
    }catch(e){console.error('lumen-alerts: request failed',failureReason(e));return json({error:'Alerts are temporarily unavailable.'},503);}
  };
}
