export type ListeningProcessing = 'speech' | 'mixer';
export interface ListeningLevels { rms:number; peak:number; clipping:boolean }
export interface ListeningInputInfo { deviceId:string; label:string; sampleRate:number; processing:ListeningProcessing }
export type SwitchListeningInput = (deviceId:string,beforeCommit:(info:ListeningInputInfo)=>Promise<void>)=>Promise<ListeningInputInfo>;
export interface ListeningCaptureOptions {
  onInputControl?:(change:SwitchListeningInput)=>void;
  onInputChanged?:()=>void;
  /** Existing Program audio. Only cloned tracks are owned/stopped by listening. */
  stream?:MediaStream;
  signal?:AbortSignal;
  processing?:ListeningProcessing;
  onInfo?:(info:ListeningInputInfo)=>void;
  onLevels?:(levels:ListeningLevels)=>void;
  /** Called after capture stops because recognition cannot keep up with live audio. */
  onOverflow?:()=>void;
}

export function listeningInputError(error:unknown):string {
  const name=error instanceof Error?error.name:'';
  if(name==='NotAllowedError'||name==='PermissionDeniedError')return 'Microphone access is blocked. Allow it in your browser’s site settings and your system’s Microphone privacy settings, then try again.';
  if(name==='NotFoundError'||name==='DevicesNotFoundError')return 'No audio input was found. Connect a microphone or audio interface, then refresh the device list.';
  if(name==='OverconstrainedError'||name==='ConstraintNotSatisfiedError')return 'The selected audio input is unavailable. Reconnect it or explicitly select another device.';
  if(name==='NotReadableError'||name==='TrackStartError')return 'The audio input could not be opened. Check the device connection and whether another application has exclusive access.';
  if(name==='SecurityError')return 'Microphone access is disabled. Use localhost or HTTPS and allow microphone access for this site.';
  return error instanceof Error?error.message:'The audio input could not be opened. Check its connection and permissions.';
}

export function listeningAudioConstraints(deviceId:string,processing:ListeningProcessing='speech'):MediaStreamConstraints {
  const enabled=processing==='speech';
  return {audio:{deviceId:deviceId?{exact:deviceId}:undefined,channelCount:{ideal:1},echoCancellation:enabled,noiseSuppression:enabled,autoGainControl:enabled},video:false};
}

export function wav16k(samples:Float32Array,rate:number):Blob {
  const ratio=rate/16000,length=Math.floor(samples.length/ratio),buffer=new ArrayBuffer(44+length*2),view=new DataView(buffer);
  const text=(offset:number,value:string)=>{for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i));};
  text(0,'RIFF');view.setUint32(4,36+length*2,true);text(8,'WAVE');text(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);text(36,'data');view.setUint32(40,length*2,true);
  for(let i=0;i<length;i++){const start=Math.floor(i*ratio),end=Math.max(start+1,Math.floor((i+1)*ratio));let sample=0;for(let j=start;j<end;j++)sample+=samples[j]??0;sample=Math.max(-1,Math.min(1,sample/(end-start)));view.setInt16(44+i*2,sample<0?sample*32768:sample*32767,true);}
  return new Blob([buffer],{type:'audio/wav'});
}
/** getUserMedia cannot be aborted by browsers; a late stream is stopped before
 * it can be attached to an audio graph. Every graph produces only silence. */
async function openListeningInput(deviceId:string,onSamples:(samples:Float32Array,rate:number)=>void,onEnded:()=>void,options:ListeningCaptureOptions) {
  if(!options.stream&&!navigator.mediaDevices?.getUserMedia)throw new Error('Listening requires localhost or HTTPS and a browser with microphone support.');
  const signal=options.signal,processing=options.processing??'speech';
  let stopped=false,stream:MediaStream|undefined,context:AudioContext|undefined,source:MediaStreamAudioSourceNode|undefined,node:AudioWorkletNode|undefined;
  let effectiveDeviceId='',deviceCheckSequence=0,switching=false;
  let pendingStream:MediaStream|undefined;
  const ended=()=>{if(stopped)return;stop();onEnded();};
  const deviceChange=()=>{
    const sequence=++deviceCheckSequence;
    if(!effectiveDeviceId||!navigator.mediaDevices.enumerateDevices)return;
    void navigator.mediaDevices.enumerateDevices().then(devices=>{
      if(stopped||sequence!==deviceCheckSequence)return;
      if(!devices.some(device=>device.kind==='audioinput'&&device.deviceId===effectiveDeviceId))ended();
    }).catch(error=>{
      if(stopped||sequence!==deviceCheckSequence)return;
      if(error instanceof Error&&['NotAllowedError','SecurityError'].includes(error.name))ended();
    });
  };
  const abortError=()=>new DOMException('Audio input cancelled.','AbortError');
  const check=()=>{if(stopped||signal?.aborted)throw abortError();};
  const stop=()=>{
    if(stopped)return;
    stopped=true;signal?.removeEventListener('abort',stop);
    navigator.mediaDevices?.removeEventListener?.('devicechange',deviceChange);
    if(node){node.port.onmessage=null;node.port.close();node.disconnect();}
    source?.disconnect();
    stream?.getTracks().forEach(track=>{track.onended=null;track.stop();});
    pendingStream?.getTracks().forEach(track=>track.stop());pendingStream=undefined;
    if(context&&context.state!=='closed')void context.close().catch(()=>{});
  };
  signal?.addEventListener('abort',stop,{once:true});
  try {
    check();
    const acquired=options.stream
      ?new MediaStream(options.stream.getAudioTracks().map(track=>track.clone()))
      :await navigator.mediaDevices.getUserMedia(listeningAudioConstraints(deviceId,processing));
    if(stopped||signal?.aborted){acquired.getTracks().forEach(track=>track.stop());throw abortError();}
    stream=acquired;
    const track=stream.getAudioTracks()[0];
    if(!track||track.readyState==='ended')throw new Error('The selected audio input disconnected. Reconnect it or select another device.');
    track.onended=ended;
    const settings=track.getSettings();
    effectiveDeviceId=settings.deviceId||deviceId;
    // The live capture outlives channel panels. Guard its actual device here,
    // not only in the settings component: a browser may keep a default track
    // alive after unplugging it and otherwise switch microphones silently.
    if(!options.stream&&effectiveDeviceId&&!['default','communications'].includes(effectiveDeviceId))navigator.mediaDevices.addEventListener?.('devicechange',deviceChange);
    else effectiveDeviceId='';
    context=new AudioContext();
    await context.audioWorklet.addModule('/listening-worklet.js');check();
    await context.resume();check();
    node=new AudioWorkletNode(context,'lumen-listening');
    source=context.createMediaStreamSource(stream);source.connect(node);node.connect(context.destination);
    const sampleRate=context.sampleRate;let meterSamples=0,power=0,peak=0;
    node.port.onmessage=event=>{
      if(stopped)return;
      const samples=event.data as Float32Array;
      if(!(samples instanceof Float32Array))return;
      onSamples(samples,sampleRate);
      if(options.onLevels){
        for(const sample of samples){power+=sample*sample;peak=Math.max(peak,Math.abs(sample));}
        meterSamples+=samples.length;
        if(meterSamples>=sampleRate*.06){options.onLevels({rms:Math.sqrt(power/meterSamples),peak,clipping:peak>=.98});meterSamples=0;power=0;peak=0;}
      }
    };
    options.onInfo?.({deviceId:settings.deviceId??deviceId,label:track.label||'Audio input',sampleRate,processing});
    options.onInputControl?.(async(nextDevice,beforeCommit)=>{
      check();if(switching)throw new Error('An audio input change is already in progress.');
      switching=true;let acquired:MediaStream|undefined,nextSource:MediaStreamAudioSourceNode|undefined;
      try{
        acquired=await navigator.mediaDevices.getUserMedia(listeningAudioConstraints(nextDevice,processing));
        pendingStream=acquired;check();
        const nextTrack=acquired.getAudioTracks()[0];
        if(!nextTrack||nextTrack.readyState!=='live')throw new Error('The selected audio input disconnected.');
        const nextSettings=nextTrack.getSettings();
        const info={deviceId:nextSettings.deviceId??nextDevice,label:nextTrack.label||'Audio input',sampleRate,processing};
        nextSource=context!.createMediaStreamSource(acquired);
        // Keep the current source audible to recognition until the replacement
        // is open and the station accepts its metadata. No new session/lease.
        await beforeCommit(info);check();
        if(nextTrack.readyState!=='live')throw new Error('The selected audio input disconnected.');
        source?.disconnect();stream?.getTracks().forEach(t=>{t.onended=null;t.stop();});
        stream=acquired;source=nextSource;pendingStream=undefined;
        nextTrack.onended=ended;
        navigator.mediaDevices.removeEventListener?.('devicechange',deviceChange);
        effectiveDeviceId=info.deviceId;deviceCheckSequence++;
        if(effectiveDeviceId&&!['default','communications'].includes(effectiveDeviceId))navigator.mediaDevices.addEventListener?.('devicechange',deviceChange);
        else effectiveDeviceId='';
        options.onInputChanged?.();source.connect(node!);options.onInfo?.(info);
        acquired=undefined;return info;
      }catch(error){nextSource?.disconnect();acquired?.getTracks().forEach(t=>t.stop());throw error;}
      finally{pendingStream=undefined;switching=false;}
    });
    return stop;
  }catch(error){stop();throw error;}
}

/** Local-only device test: no WAV generation, network requests, or monitoring. */
export function monitorListeningInput(deviceId:string,onEnded:()=>void,options:ListeningCaptureOptions={}) {
  return openListeningInput(deviceId,()=>{},onEnded,options);
}

/** Ten seconds of 16 kHz 16-bit mono PCM. A busy station or a brief network
 * stall queues audio rather than ending listening; the provider accepts the
 * backlog at about 1.25x real time, so recognition lags and then catches up. */
export const STREAMING_BACKLOG_LIMIT_BYTES=320000;

/** Continuous, non-overlapping 100 ms PCM packets for cloud streaming. */
export function captureStreaming(deviceId:string,onPacket:(pcm:ArrayBuffer)=>void,onEnded:()=>void,options:ListeningCaptureOptions={}){
  let pending=new Float32Array(0),used=0,rate=0;
  return openListeningInput(deviceId,(samples,sampleRate)=>{
    if(rate!==sampleRate){rate=sampleRate;pending=new Float32Array(Math.round(rate/10));used=0;}
    for(const sample of samples){
      pending[used++]=sample;
      if(used===pending.length){
        const bytes=new ArrayBuffer(3200),view=new DataView(bytes),ratio=rate/16000;
        for(let i=0;i<1600;i++){
          const from=Math.floor(i*ratio),to=Math.max(from+1,Math.floor((i+1)*ratio));let value=0;
          for(let j=from;j<to;j++)value+=pending[j]??0;
          value=Math.max(-1,Math.min(1,value/(to-from)));view.setInt16(i*2,value<0?value*32768:value*32767,true);
        }
        used=0;onPacket(bytes);
      }
    }
  },onEnded,{...options,onInputChanged:()=>{used=0;options.onInputChanged?.();}});
}

/** Return false to defer a window, or a promise to hold subsequent windows until
 * recognition completes. Audio continues accumulating while that promise runs.
 * Scheduling follows captured samples, so background-tab timer throttling cannot
 * repeatedly submit the same audio or silently skip the intervening speech. */
export async function captureListening(deviceId:string,onWindow:(audio:Blob,level:number)=>void|boolean|Promise<unknown>,onEnded:()=>void,options:ListeningCaptureOptions={}) {
  let rate=0,ring=new Float32Array(0),cursor=0,count=0,fresh=0,busy=false,stopped=false;
  let stopInput:(()=>void)|undefined;
  const stop=()=>{
    if(stopped)return;
    stopped=true;stopInput?.();options.signal?.removeEventListener('abort',stop);
    ring=new Float32Array(0);count=0;fresh=0;
  };
  const emit=()=>{
    if(stopped||busy||!rate||fresh<rate*2.5)return;
    // Keep 2.5 seconds of previously submitted context when there is room.
    // Under load, extend the window to include every unsubmitted sample, up to
    // the station's 12-second limit, rather than dropping busy-time windows.
    const length=Math.min(count,Math.round(fresh+rate*2.5)),samples=new Float32Array(length),start=(cursor-length+ring.length)%ring.length;
    let power=0;
    for(let i=0;i<length;i++){const sample=ring[(start+i)%ring.length];samples[i]=sample;power+=sample*sample;}
    const submitted=fresh,result=onWindow(wav16k(samples,rate),Math.sqrt(power/length));
    if(result===false||stopped)return;
    fresh-=submitted;
    if(result&&typeof result==='object'&&'then' in result){
      busy=true;
      // The caller handles request errors; completion always releases the next
      // buffered window. A stopped capture cannot restart from this callback.
      void Promise.resolve(result).catch(()=>{}).finally(()=>{busy=false;emit();});
    }
  };
  stopInput=await openListeningInput(deviceId,(samples,sampleRate)=>{
    if(stopped)return;
    if(rate!==sampleRate){rate=sampleRate;ring=new Float32Array(Math.round(rate*12));cursor=0;count=0;fresh=0;}
    if(fresh+samples.length>ring.length){
      stop();
      if(options.onOverflow)options.onOverflow();else onEnded();
      return;
    }
    for(const sample of samples){ring[cursor]=sample;cursor=(cursor+1)%ring.length;count=Math.min(ring.length,count+1);}
    fresh+=samples.length;emit();
  },()=>{stop();onEnded();},{...options,onInputChanged:()=>{ring.fill(0);cursor=0;count=0;fresh=0;options.onInputChanged?.();}});
  if(stopped||options.signal?.aborted){stopInput();stop();return stop;}
  options.signal?.addEventListener('abort',stop,{once:true});
  return stop;
}
