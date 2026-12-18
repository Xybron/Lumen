import fs from 'node:fs/promises';
import path from 'node:path';
import {parseEnv} from 'node:util';
import WebSocket from 'ws';
import {ROOT,DATA_DIR} from './paths.js';
import {BOOK_NAMES} from './scripture-reference.js';

export const ASSEMBLYAI_MODEL='assemblyai-stt-3-7-realtime-agent';
/** Ten seconds of 16 kHz 16-bit mono PCM. The provider accepts a backlog at
 * about 1.25x real time, so a short upload stall delays recognition instead of
 * ending a live session. Beyond this the connection is not recovering. */
export const UPLOAD_BACKLOG_LIMIT_BYTES=320000;
export async function assemblyKey(environment:NodeJS.ProcessEnv=process.env,files:readonly string[]=[path.join(ROOT,'.env'),path.join(DATA_DIR,'.env')]){
  const configured=environment.ASSEMBLYAI_API_KEY?.trim();if(configured)return configured;
  // Desktop updates replace application resources, while station settings stay
  // in DATA_DIR. Read only this provider's key; never load the file into env.
  for(const file of files){
    try{const key=parseEnv(await fs.readFile(file,'utf8')).ASSEMBLYAI_API_KEY?.trim();if(key)return key;}catch{/* Missing/unreadable config must not expose secrets in logs. */}
  }
  return '';
}
export function assemblyUrl(){
  const url=new URL('wss://streaming.assemblyai.com/v3/ws');
  // Let the provider finalize at natural pauses. Manual mode disabled its
  // end-of-turn detector and left auto publish waiting for our 10-second timer.
  for(const [key,value] of Object.entries({sample_rate:'16000',encoding:'pcm_s16le',speech_model:ASSEMBLYAI_MODEL,mode:'min_latency',language_codes:JSON.stringify(['en']),keyterms_prompt:JSON.stringify(BOOK_NAMES),voice_focus:'near-field',voice_focus_threshold:'0.5',previous_context_n_turns:'0'}))url.searchParams.set(key,value);
  return String(url);
}
export interface AssemblyTurn {type:'Turn';turn_order:number;transcript:string;end_of_turn:boolean;words?:{text:string;start:number;end:number;confidence:number}[]}
export class AssemblyStream {
  private socket:WebSocket;
  private stopped=false;
  private ready=false;
  private deadline:ReturnType<typeof setTimeout>;
  private rejectReady!:(error:Error)=>void;
  readonly connected:Promise<void>;
  constructor(key:string,onTurn:(turn:AssemblyTurn)=>void,onError:(message:string)=>void,url=assemblyUrl()){
    this.socket=new WebSocket(url,{headers:{Authorization:key},handshakeTimeout:12000,maxPayload:256*1024});
    let resolveReady!:()=>void;
    this.connected=new Promise<void>((resolve,reject)=>{resolveReady=resolve;this.rejectReady=reject;});
    const fail=(message:string)=>{if(this.stopped)return;this.rejectReady(new Error(message));onError(message);this.close();};
    this.deadline=setTimeout(()=>fail('Lumen Listen could not connect. Check the station connection and try again.'),15000);
    this.socket.on('unexpected-response',(_req,response)=>{response.resume();fail(`Lumen Listen is unavailable (HTTP ${response.statusCode}). Contact your station administrator.`);});
    this.socket.on('error',()=>fail('Lumen Listen connection failed. Check internet access and restart listening.'));
    this.socket.on('close',()=>fail('Lumen Listen disconnected. Listening has stopped.'));
    this.socket.on('message',data=>{
      if(this.stopped)return;
      let event:any;try{event=JSON.parse(String(data));}catch{fail('Lumen Listen received an invalid response.');return;}
      if(event.type==='Begin'){
        if(event.configuration?.model!==ASSEMBLYAI_MODEL||event.configuration?.voice_focus!=='near-field'){fail('Lumen Listen could not initialize the requested listening configuration.');return;}
        clearTimeout(this.deadline);this.ready=true;resolveReady();
      }else if(event.type==='Turn'){
        if(!Number.isInteger(event.turn_order)||typeof event.transcript!=='string'||event.transcript.length>12000){fail('Lumen Listen received an unsupported transcript.');return;}
        onTurn(event);
      }else if(event.type==='error'||event.error)fail('Lumen Listen could not process this audio. Contact your station administrator.');
    });
  }
  send(pcm:Buffer){
    if(this.stopped||!this.ready||this.socket.readyState!==WebSocket.OPEN)throw new Error('Lumen Listen is not connected.');
    if(this.socket.bufferedAmount>UPLOAD_BACKLOG_LIMIT_BYTES)throw new Error('This station’s internet upload fell more than 10 seconds behind. Listening stopped. Check the station’s internet connection, then start listening again.');
    this.socket.send(pcm);
  }
  finish(){
    if(this.stopped||!this.ready||this.socket.readyState!==WebSocket.OPEN)throw new Error('Lumen Listen is not connected.');
    this.socket.send(JSON.stringify({type:'ForceEndpoint'}));
  }
  close(){
    if(this.stopped)return;this.stopped=true;clearTimeout(this.deadline);
    if(!this.ready)this.rejectReady(new Error('Listening start cancelled.'));
    if(this.socket.readyState===WebSocket.OPEN){this.socket.send(JSON.stringify({type:'Terminate'}));this.socket.close();}
    else this.socket.terminate();
    setTimeout(()=>this.socket.terminate(),1000).unref();
  }
}
