import {assemblyKey} from './assemblyai-stream.js';
import type {AssemblyBridgeOptions} from './assemblyai-bridge.js';

interface Access {
  managed:boolean;
  listeningStatus:()=>Promise<{available:boolean;reason?:string}>;
  listeningToken:(continuing?:boolean)=>Promise<string>;
}
const SESSION_MEMORY_MS=6*3600_000;
/** Paid Cloud listening streams open right now, for Pro time and fair use. */
export function createStreamCounter(){
  let open=0;
  return {count:()=>open,opened:()=>{open++;let released=false;return ()=>{if(!released){released=true;open--;}};}};
}
export function cloudListeningOptions(access:Access,configuredKey=assemblyKey,streams=createStreamCounter()):Pick<AssemblyBridgeOptions,'key'|'availability'|'streamOpened'>{
  if(!access.managed)return {};
  // A token for a session that already had one is a reconnect of a running
  // session, which the server lets finish even when limits are reached.
  const sessions=new Map<string,number>();
  let ownKey=false;
  // Preserve explicitly configured stations during the rollout. Fresh desktop
  // installations have no provider key and use their workspace automatically.
  return {
    availability:async()=>await configuredKey()?{available:true}:access.listeningStatus(),
    key:async(session?:string)=>{
      const configured=await configuredKey();ownKey=!!configured;if(configured)return configured;
      const now=Date.now();for(const [id,at] of sessions)if(now-at>SESSION_MEMORY_MS)sessions.delete(id);
      const continuing=!!session&&sessions.has(session);
      const token=await access.listeningToken(continuing);
      if(session)sessions.set(session,now);
      return token;
    },
    // Streams on the station's own provider key are not Lumen's to count.
    streamOpened:()=>ownKey?()=>{}:streams.opened(),
  };
}
