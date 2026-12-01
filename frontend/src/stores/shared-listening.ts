import {computed,ref,watch,shallowReactive} from 'vue';
import {defineStore} from 'pinia';
import {useIdentityStore} from './identity';
import {listeningInputError,type ListeningInputInfo,type SwitchListeningInput} from '@/lib/worship/audio';
import type {SharedListeningSnapshot} from '../../../shared/listening';

const empty=():SharedListeningSnapshot=>({session:null,result:null,final:false,turn:-1});

/** Private session events contain text only; only the producer captures audio. */
export const useSharedListeningStore=defineStore('shared-listening',()=>{
  const identity=useIdentityStore(),snapshot=ref<SharedListeningSnapshot>(empty());
  const connected=ref(false),busy=ref(false),error=ref(''),notice=ref('');
  const session=computed(()=>snapshot.value.session);
  let events:EventSource|undefined,generation=0,eventRevision=0,refreshId=0;
  const producers=shallowReactive(new Map<string,{stop:()=>Promise<void>;change?:SwitchListeningInput}>());
  const inputBusy=ref(false),inputError=ref(''),inputInfo=ref<ListeningInputInfo|null>(null);
  const canChangeInput=computed(()=>!!session.value&&session.value.state==='listening'&&session.value.ownerId===identity.me?.id&&!!producers.get(session.value.id)?.change);
  async function changeInput(deviceId:string){
    const current=session.value,producer=current&&producers.get(current.id);
    if(inputBusy.value||!canChangeInput.value||!current||!producer?.change)return;
    inputBusy.value=true;inputError.value='';
    try{
      const info=await producer.change(deviceId,async info=>{
        if(session.value?.id!==current.id)throw new Error('This listening session has ended.');
        const response=await fetch('/api/listening/shared/input',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:current.id,inputLabel:info.label})});
        if(!response.ok){const value=await response.json();throw new Error(value.error||'Could not change audio input.');}
      });
      if(session.value?.id===current.id)inputInfo.value=info;
      void refresh().catch(()=>{});
    }catch(cause){inputError.value=listeningInputError(cause);}
    finally{inputBusy.value=false;}
  }
  function reportError(message:string){notice.value=message;}
  function dismissError(){notice.value='';}
  function registerProducer(id:string,stop:()=>Promise<void>,change?:SwitchListeningInput,info?:ListeningInputInfo|null){
    const producer={stop,change};producers.set(id,producer);inputInfo.value=info??null;inputError.value='';
    return()=>{if(producers.get(id)===producer){producers.delete(id);inputInfo.value=null;}};
  }
  function disconnect(){generation++;eventRevision++;refreshId++;events?.close();events=undefined;connected.value=false;snapshot.value=empty();}
  function connect(){
    if(events||!identity.isAuthenticated)return;
    const source=new EventSource('/api/listening/shared/events');events=source;
    source.onopen=()=>{if(events===source){connected.value=true;error.value='';}};
    source.onmessage=event=>{
      if(events!==source)return;
      try{const value=JSON.parse(event.data) as SharedListeningSnapshot;if(!('session'in value))return;eventRevision++;if(value.session&&value.session.id!==snapshot.value.session?.id)notice.value='';snapshot.value=value;connected.value=true;error.value='';}catch{error.value='The listening status could not be read.';}
    };
    source.onerror=()=>{if(events===source){connected.value=false;error.value='Reconnecting to shared listening…';}};
  }
  async function refresh(){
    if(!identity.isAuthenticated)return;
    const current=generation,revision=eventRevision,id=++refreshId;
    const response=await fetch('/api/listening/shared',{cache:'no-store'});
    if(!response.ok)throw new Error('The shared listening session is unavailable.');
    const value=await response.json();if(current===generation&&revision===eventRevision&&id===refreshId)snapshot.value=value;
    connect();
  }
  function isLinked(channelId:string){return !!session.value?.linkedChannels?.some(link=>link.channelId===channelId);}
  async function changeLink(channelId:string,method:'POST'|'DELETE',mode:'assisted'|'automatic'='assisted',followReading=false){
    const current=session.value;if(!current||current.state==='finishing')throw new Error('Start Lumen Listen before linking a channel.');
    const response=await fetch(`/api/worship/channels/${encodeURIComponent(channelId)}/listening/link${method==='DELETE'?`?session=${encodeURIComponent(current.id)}`:''}`,{
      method,headers:{'Content-Type':'application/json'},...(method==='POST'?{body:JSON.stringify({sessionId:current.id,mode,followReading})}:{}),
    });
    if(!response.ok){const value=await response.json();throw new Error(value.error||'Could not update this listening link.');}
    await refresh();
  }
  function linkChannel(channelId:string,mode:'assisted'|'automatic'='assisted',followReading=false){return changeLink(channelId,'POST',mode,followReading);}
  function unlinkChannel(channelId:string){return changeLink(channelId,'DELETE');}
  async function setChannelMode(channelId:string,sessionId:string,mode:'assisted'|'automatic'){
    const response=await fetch(`/api/worship/channels/${encodeURIComponent(channelId)}/listening/link`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId,mode})});
    if(!response.ok){const value=await response.json();throw new Error(value.error||'Could not change listening mode.');}
    await refresh();
  }
  async function setFollowReading(channelId:string,sessionId:string,followReading:boolean){
    const response=await fetch(`/api/worship/channels/${encodeURIComponent(channelId)}/listening/link`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId,followReading})});
    if(!response.ok){const value=await response.json();throw new Error(value.error||'Could not change Follow reading.');}
    await refresh();
  }
  async function stop(){
    const current=session.value;if(!current||busy.value||current.ownerId!==identity.me?.id)return;
    busy.value=true;error.value='';
    try{
      const producer=producers.get(current.id);
      if(producer)await producer.stop();
      else{
        const response=await fetch(`/api/listening/shared?session=${encodeURIComponent(current.id)}`,{method:'DELETE'});
        if(!response.ok){const value=await response.json();throw new Error(value.error||'Could not stop listening.');}
      }
      await refresh();
    }catch(cause){error.value=(cause as Error).message;}
    finally{busy.value=false;}
  }
  watch(()=>identity.me?.id,()=>{disconnect();error.value='';notice.value='';if(identity.isAuthenticated)connect();},{immediate:true});
  return{canChangeInput,changeInput,inputBusy,inputError,inputInfo,isLinked,linkChannel,unlinkChannel,setChannelMode,setFollowReading,snapshot,session,connected,busy,error,notice,reportError,dismissError,connect,disconnect,refresh,stop,registerProducer};
});
