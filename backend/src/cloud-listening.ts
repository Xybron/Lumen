import {assemblyKey} from './assemblyai-stream.js';
import type {AssemblyBridgeOptions} from './assemblyai-bridge.js';

interface Access {
  managed:boolean;
  listeningStatus:()=>Promise<{available:boolean;reason?:string}>;
  listeningToken:()=>Promise<string>;
}
export function cloudListeningOptions(access:Access,configuredKey=assemblyKey):Pick<AssemblyBridgeOptions,'key'|'availability'>{
  if(!access.managed)return {};
  // Preserve explicitly configured stations during the rollout. Fresh desktop
  // installations have no provider key and use their workspace automatically.
  return {
    availability:async()=>await configuredKey()?{available:true}:access.listeningStatus(),
    key:async()=>await configuredKey()||access.listeningToken(),
  };
}
