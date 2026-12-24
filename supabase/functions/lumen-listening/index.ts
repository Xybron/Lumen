import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {createListeningHandler} from './handler.ts';

const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
Deno.serve(createListeningHandler({
  key:async plan=>{
    // Free can have its own provider key with its own spending limit. Before the
    // limits migration this function does not exist: use the shared key.
    const own=await db.rpc('lumen_listening_key_for',{p_plan:plan??null});
    if(!own.error)return own.data||undefined;
    const {data,error}=await db.rpc('lumen_listening_key');
    if(error)throw new Error('Listening configuration unavailable '+(error.code??''));
    return data||undefined;
  },
  authorize:async(deviceId,hash,mint,continuing)=>{
    const {data,error}=await db.rpc('lumen_listening_access',{p_device:deviceId,p_hash:hash,p_mint:mint,p_continue:continuing});
    if(error||!data)throw new Error('Listening access unavailable '+(error?.code??'empty'));
    return data;
  },
}));
