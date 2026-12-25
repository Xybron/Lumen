import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {createRemoteHandler,StepError} from './handler.ts';

const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
// The first request opens the key for everyone after it, so a database that hangs must not hang them all. Two
// calls in a row fit into the 15 seconds a station waits for a pass.
const ask=(name:string,args?:Record<string,unknown>)=>db.rpc(name,args).abortSignal(AbortSignal.timeout(6000));
const why=(error:{code?:string}|null)=>error?error.code||'without an answer':'empty';
Deno.serve(createRemoteHandler({
  passAccess:async(deviceId,hash,route)=>{
    const {data,error}=await ask('lumen_remote_pass_access',{p_device:deviceId,p_hash:hash,p_route:route});
    if(error||!data)throw new StepError('pass access unavailable '+why(error));
    return data;
  },
  emailAccess:async(deviceId,hash,address)=>{
    const {data,error}=await ask('lumen_remote_email_access',{p_device:deviceId,p_hash:hash,p_address:address});
    if(error||!data)throw new StepError('email access unavailable '+why(error));
    return data;
  },
  passKey:async offered=>{
    const {data,error}=await ask('lumen_remote_pass_key',{p_new:offered??null});
    if(error)throw new StepError('pass key unavailable '+why(error));
    return data||undefined;
  },
  emailKey:async()=>{
    const {data,error}=await ask('lumen_remote_email_key');
    if(error)throw new StepError('email key unavailable '+why(error));
    return data||undefined;
  },
}));
