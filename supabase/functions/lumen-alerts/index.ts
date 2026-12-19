import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {createAlertsHandler} from './handler.ts';

const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
Deno.serve(createAlertsHandler({
  claim:async secret=>{
    const {data,error}=await db.rpc('lumen_alerts_claim',{p_secret:secret,p_limit:25});
    if(error||!data)throw new Error('Alert claim failed '+(error?.code??'empty'));
    return data;
  },
  finish:async(secret,results)=>{
    const {data,error}=await db.rpc('lumen_alerts_finish',{p_secret:secret,p_results:results});
    if(error||data===-1)throw new Error('Alert finish failed '+(error?.code??'refused'));
  },
}));
