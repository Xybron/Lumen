import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {createAuthoringHandler} from './handler.ts';
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
Deno.serve(createAuthoringHandler({
  key:async()=>{const {data,error}=await db.rpc('lumen_authoring_key');if(error)throw Error('Configuration unavailable '+(error.code??''));return data||undefined;},
  refund:async(deviceId,hash,cost,spent)=>{
    const job={p_device:deviceId,p_hash:hash,p_cost:cost};let {error}=await db.rpc('lumen_authoring_refund',{...job,p_spent:spent});
    // Before the limits migration the function has no p_spent.
    if(error?.code==='PGRST202')({error}=await db.rpc('lumen_authoring_refund',job));
    if(error)throw Error('Refund unavailable '+(error.code??''));},
  authorize:async(deviceId,hash,cost)=>{const {data,error}=await db.rpc('lumen_authoring_access',{p_device:deviceId,p_hash:hash,p_cost:cost});if(error||!data)throw Error('Access unavailable '+(error?.code??'empty'));return data;},
}));
