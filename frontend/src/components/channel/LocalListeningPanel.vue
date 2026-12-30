<script setup lang="ts">
import ListeningMethodPicker from './ListeningMethodPicker.vue';
import ProBadge from '@/components/licensing/ProBadge.vue';
import { useAccessStore } from '@/stores/access';
import SegmentedMeter from '@/components/audio/SegmentedMeter.vue';
import { ref,computed,onMounted,watch } from 'vue';
import { AudioLines,Mic,Square,ShieldCheck,Cloud,Cpu,Settings2,Link2,Unlink,ChevronDown,RefreshCw,Headphones,AlertCircle,Check,X,Info,ArrowUpRight,BookOpen } from 'lucide-vue-next';
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription } from '@/components/ui/dialog';
import { Popover,PopoverContent,PopoverTrigger } from '@/components/ui/popover';
import { SkeletonIndicator } from '@/components/ui/skeleton';
import { useConnectivityStore } from '@/stores/connectivity';
import { useWorshipStore } from '@/stores/worship';
import { useIdentityStore } from '@/stores/identity';
import ListeningInputSwitcher from './ListeningInputSwitcher.vue';
import { useSharedListeningStore } from '@/stores/shared-listening';
import { useListeningStatus } from '@/composables/useListeningStatus';
import { useListeningInput } from '@/composables/useListeningInput';
import ListeningExampleReview from './ListeningExampleReview.vue';
import { useConfirmation } from '@/composables/useConfirmation';
import type { ListeningDecision, ListeningRecognition } from '../../../../shared/worship';
import { Notice } from '@/components/ui/notice';
import ProTimeHint from '@/components/licensing/ProTimeHint.vue';

const props=defineProps<{channelId:string;kind:string;canOperate:boolean;compact?:boolean;popover?:boolean}>(),store=useWorshipStore(),identity=useIdentityStore();
const shared=useSharedListeningStore(),connectivity=useConnectivityStore();
const access=useAccessStore();
const sharedSession=computed(()=>shared.session);
const linkedChannel=computed(()=>sharedSession.value?.linkedChannels?.find(channel=>channel.channelId===props.channelId));
const linked=computed(()=>shared.isLinked(props.channelId));
const linking=ref(false),linkError=ref('');
const {confirmAction}=useConfirmation();
const {devices,deviceId,processing,permission,error:inputError,refreshing,testing,level:testLevel,clipping:testClipping,selectedLabel,missing,canUse,refreshDevices,startTest,stopTest,syncCaptureInfo}=useListeningInput();
const reviewPanel=ref<InstanceType<typeof ListeningExampleReview>|null>(null);
const settingsOpen=ref(false),popoverOpen=ref(false),modelChoice=ref(''),modelBusy=ref(false),modelError=ref('');
const ownView=computed(()=>store.listening[props.channelId]);
const view=computed(()=>linked.value&&sharedSession.value?{session:{id:sharedSession.value.id,channelId:props.channelId,provider:sharedSession.value.provider,mode:linkedChannel.value?.mode??'assisted' as const,commands:sharedSession.value.channelId===props.channelId?!!ownView.value?.session?.commands:false,followReading:linkedChannel.value?.followReading??false,language:'en',expiresAt:0},starting:sharedSession.value.state==='starting',busy:false,level:ownView.value?.level??0,peak:ownView.value?.peak??0,clipping:ownView.value?.clipping??false,inputInfo:ownView.value?.inputInfo??null,result:store.sharedResults[props.channelId]??(sharedSession.value.channelId===props.channelId?ownView.value?.result:null)??null,error:store.sharedErrors[props.channelId]||shared.error}:ownView.value?.session&&(ownView.value.session.provider==='assemblyai'||sharedSession.value?.id===ownView.value.session.id)&&!ownView.value.starting?undefined:ownView.value);
const active=computed(()=>linked.value||!!view.value?.session||!!view.value?.starting);
async function stop(){
  if(linking.value&&!ownView.value?.starting)return;
  linkError.value='';linking.value=true;
  try{if(linked.value)await shared.unlinkChannel(props.channelId);else await store.stopListening(props.channelId);}
  catch(cause){linkError.value=(cause as Error).message;}
  finally{linking.value=false;}
}
const controls=computed(()=>store.listeningControlsFor(props.channelId));
// The active session is authoritative. Merely returning to a channel must
// never show a safer mode than the listener is actually running.
const mode=computed<'assisted'|'automatic'>({
  get:()=>{
    return linkedChannel.value?.mode??view.value?.session?.mode??controls.value.mode;
  },
  set:value=>{if(!active.value)controls.value.mode=value;},
});
const followReading=computed<boolean>({get:()=>active.value?!!view.value?.session?.followReading:controls.value.followReading,set:value=>{if(!active.value)controls.value.followReading=value;}});
const commands=computed<boolean>({get:()=>view.value?.session?.commands??controls.value.commands,set:value=>{if(!active.value)controls.value.commands=value;}});
const profiles=computed(()=>store.aiStatus?.profiles??[]);
const chosenModel=computed(()=>profiles.value.find(model=>model.id===modelChoice.value));
const canChangeModel=computed(()=>identity.can('*','author'));
const anyListening=computed(()=>!!sharedSession.value||Object.values(store.listening).some(input=>input.starting||input.session));
const provider=computed<'local'|'assemblyai'>({get:()=>ownView.value?.session?.provider==='local'?'local':sharedSession.value?sharedSession.value.provider:ownView.value?.session?.provider??controls.value.provider,set:value=>{if(!active.value){controls.value.provider=value;controls.value.providerSelected=true;}}});
// Prefer the configured shared listener once per channel; respect an operator's
// explicit provider choice and never change a running or armed session.
watch(()=>[store.aiStatus,props.channelId,props.kind] as const,()=>{
  if(!store.aiStatus||active.value||controls.value.providerSelected||controls.value.mode!=='assisted'||controls.value.commands)return;
  controls.value.provider=store.aiStatus.assemblyai?.available?'assemblyai':'local';
  controls.value.providerSelected=true;
},{immediate:true});
const cloud=computed(()=>provider.value==='assemblyai');
const {available,checking:checkingStatus,reason:listeningReason,refresh:refreshListeningStatus}=useListeningStatus(provider);
watch(provider,value=>{if(value==='assemblyai'&&!active.value){commands.value=false;}});
const level=computed(()=>active.value?view.value?.level??0:testLevel.value);
const clipping=computed(()=>active.value?view.value?.clipping??false:testClipping.value);
const meterPercent=computed(()=>Math.min(100,Math.max(0,level.value*400)));
const signalLabel=computed(()=>sharedSession.value&&!linked.value?'Ready to link':linked.value&&!ownView.value?.session?'Shared input':clipping.value?'Too loud · lower input':active.value||testing.value?level.value<.003?'No signal · check input':level.value<.015?'Low signal':'Receiving audio':missing.value?'Input disconnected':permission.value==='denied'?'Microphone access blocked':permission.value==='granted'?'Input ready':'Microphone access needed');
const modelCommand=computed(()=>`npm run setup:ai -- --model=${chosenModel.value?.id||'small.en'}`);
const decisionLabels:Record<ListeningDecision,string>={listening:'Listening for a match',prepared:'Prepared', 'sent-live':'Sent live','already-live':'Already live',partial:'Waiting for a verse',review:'Needs review',conflict:'Conflicting references',unavailable:'Passage unavailable',cooldown:'Holding briefly',stale:'Result ignored'};
const suggestion=computed(()=>props.kind==='scripture'&&linked.value?store.scriptureSuggestions[props.channelId]:null);
const decisionResult=computed(()=>suggestion.value??(props.kind==='scripture'&&linked.value&&view.value?.result?.candidate?null:view.value?.result));
// A passage the operator typed stays in Prepared, so a new match there was only heard.
const decisionLabel=computed(()=>!decisionResult.value?'':decisionResult.value.decision==='prepared'&&props.kind==='scripture'&&store.holdsPrepared(props.channelId)?'Heard':decisionLabels[decisionResult.value.decision]??'Listening for a match');
const scriptureReview=computed(()=>props.kind==='scripture'&&decisionResult.value?.decision==='review'&&decisionResult.value.candidate?.selection.kind==='scripture');
const recognitionLabels:Record<ListeningRecognition['status'],string>={clear:'Words recognised',uncertain:'Check these words','no-speech':'No clear speech',unavailable:'Words need review'};
const needsAttention=computed(()=>!!linkError.value||(sharedSession.value?!!shared.error:!!view.value?.error||!!inputError.value||missing.value||permission.value==='denied'||!canUse.value||!available.value));
const triggerLabel=computed(()=>view.value?.starting?'Starting…':active.value?mode.value==='automatic'?'Listening · Auto':linked.value?'Linked':'Listening on':needsAttention.value?'Check listening':sharedSession.value?'Link listening':'Lumen Listen');
const triggerDescription=computed(()=>linkError.value||view.value?.error||(sharedSession.value?'':inputError.value)||(!available.value?(cloud.value?connectivity.internetUnavailable?'Cloud listening requires internet. Choose Local to use an installed speech model.':'Ask your station administrator to enable cloud listening.':'Set up a local speech model.'):active.value?`${mode.value==='automatic'?'Auto publish':'Prepare only'}. ${signalLabel.value}. Open listening controls for details.`:sharedSession.value?'Listening is running. Link this channel to receive results.':'Open microphone and listening controls.'));

onMounted(()=>{void refreshListeningStatus();});
watch(popoverOpen,open=>{if(open)void refreshListeningStatus();});
watch(()=>props.channelId,()=>{linkError.value='';});
watch(()=>store.aiStatus?.modelId,id=>{modelChoice.value=id??'';},{immediate:true});
watch(()=>view.value?.inputInfo,info=>{if(info)syncCaptureInfo(info);},{immediate:true});
// Transcript updates recreate the display view; device discovery is only
// needed when the actual session changes, never on each partial result.
watch(()=>view.value?.session?.id,()=>void refreshDevices());
watch(()=>props.canOperate,value=>{
  if(value||!active.value)return;
  // Loss of channel control must release a locally owned microphone even if
  // the station now rejects channel mutations. Followers own no audio input.
  if(ownView.value?.session||ownView.value?.starting)void store.stopListening(props.channelId,false);
  else void stop();
});
watch(permission,access=>{if(access==='denied'&&ownView.value?.session&&(!sharedSession.value||sharedSession.value.channelId===props.channelId))void store.stopListening(props.channelId);});
watch(settingsOpen,open=>{
  if(open){popoverOpen.value=false;modelError.value='';void refreshDevices();void refreshListeningStatus();}
  else {stopTest();if(props.popover)popoverOpen.value=true;}
});
async function toggle(){
  if (!active.value && !access.requirePro('listen')) return;
  if(active.value){await stop();return;}
  if(linking.value)return;
  const sessionId=sharedSession.value?.id;
  const channelId=props.channelId,options={mode:mode.value,followReading:cloud.value&&props.kind==='scripture'&&followReading.value,commands:commands.value,deviceId:deviceId.value,processing:processing.value};
  if(options.mode==='automatic'&&!await confirmAction({
    title:'Enable Auto publish?',
    description:options.followReading?'Scripture follows the reading, spoken directions and translation changes. Confident matches go live automatically.':props.kind==='lyrics'?'Repeated, unambiguous song matches will update this channel’s live lyrics.':'Clear, complete references and distinctive exact quotations will update this channel’s live Scripture.',
    details:['Changes appear wherever this channel is used, including an active Studio scene.','Studio scene switching stays manual.'],
    note:'Manual scripture controls disarm automatic publishing.',
    confirmLabel:'Enable Auto publish',tone:'live',
  }))return;
  // Confirmation is asynchronous: navigation, ownership or device state may
  // change while it is open. Never arm a different channel/input afterward.
  if(props.channelId!==channelId||active.value||!props.canOperate||(!sessionId&&(!canUse.value||!available.value))||sharedSession.value?.id!==sessionId||mode.value!==options.mode||commands.value!==options.commands||(cloud.value&&props.kind==='scripture'&&followReading.value)!==options.followReading||deviceId.value!==options.deviceId||processing.value!==options.processing)return;
  stopTest();
  linkError.value='';linking.value=true;
  try{if(sessionId)await shared.linkChannel(channelId,options.mode,options.followReading);else await store.startListening(channelId,options.deviceId,options.mode,options.commands,options.processing,options.followReading);}
  catch(cause){linkError.value=(cause as Error).message;}
  finally{linking.value=false;}
}
async function changeMode(event:Event){
  const select=event.target as HTMLSelectElement,next=select.value as 'assisted'|'automatic';
  select.value=mode.value;
  if(!linked.value){mode.value=next;return;}
  const sessionId=sharedSession.value?.id,channelId=props.channelId,previous=mode.value;
  if(!sessionId||next===previous||linking.value||!props.canOperate)return;
  linking.value=true;linkError.value='';
  try{
    if(next==='automatic'&&!await confirmAction({title:'Enable Auto publish?',description:props.kind==='lyrics'?'Repeated, unambiguous song matches will update this channel’s live lyrics.':'Confirmed matches and enabled reading directions will update this channel’s live Scripture.',details:['Only this channel changes mode. Shared audio keeps running.'],note:'Manual channel controls turn off Auto publish.',confirmLabel:'Enable Auto publish',tone:'live'}))return;
    if(props.channelId!==channelId||!props.canOperate||!linked.value||sharedSession.value?.id!==sessionId||sharedSession.value.state==='finishing'||mode.value!==previous)return;
    await shared.setChannelMode(channelId,sessionId,next);controls.value.mode=next;
  }catch(cause){linkError.value=(cause as Error).message;void shared.refresh().catch(()=>{});}
  finally{linking.value=false;}
}
async function prepareSuggestion(){
  const candidate=decisionResult.value?.candidate;if(!candidate||!props.canOperate||store.preparing[props.channelId])return;
  try{await store.prepare(props.channelId,candidate.selection);}catch(error){store.sharedErrors[props.channelId]=(error as Error).message;}
}
async function changeFollowReading(event:Event){
  const checkbox=event.target as HTMLInputElement,enabled=checkbox.checked;
  checkbox.checked=followReading.value;
  if(!linked.value){followReading.value=enabled;return;}
  const sessionId=sharedSession.value?.id,channelId=props.channelId;
  if(!sessionId||linking.value||!props.canOperate||sharedSession.value?.state==='finishing'||props.kind!=='scripture'||!cloud.value)return;
  linking.value=true;linkError.value='';
  try{await shared.setFollowReading(channelId,sessionId,enabled);if(props.channelId===channelId)controls.value.followReading=enabled;}
  catch(cause){linkError.value=(cause as Error).message;void shared.refresh().catch(()=>{});}
  finally{linking.value=false;}
}
async function changeModel(){
  if(!canChangeModel.value||modelBusy.value||anyListening.value||!chosenModel.value?.installed)return;
  modelBusy.value=true;modelError.value='';
  try{await store.selectListeningModel(modelChoice.value);}catch(error){modelError.value=(error as Error).message;await store.refreshAi().catch(()=>{});}finally{modelBusy.value=false;}
}
async function checkModels(){
  modelError.value='';
  try{await store.refreshAi(true);}catch(error){modelError.value=(error as Error).message;}
}
</script>

<template>
  <Popover :open="popoverOpen" @update:open="(!$event || active || access.requirePro('listen')) && (popoverOpen=$event)">
    <div v-if="popover" class="w-listening-control">
      <PopoverTrigger as-child><button class="w-button w-listening-trigger" :class="{'is-listening':active,armed:active&&mode==='automatic','needs-attention':needsAttention&&access.allows('listen')}" aria-label="Open listening controls" :aria-description="access.allows('listen')?triggerDescription:'Lumen Listen is included with Pro.'" :title="access.allows('listen')?triggerDescription:'Lumen Listen is included with Pro.'"><SkeletonIndicator v-if="view?.starting" /><AlertCircle v-else-if="needsAttention&&access.allows('listen')" :size="14" /><span v-else-if="active" class="w-listening-dot" /><AudioLines v-else :size="15" /><span role="status">{{!access.allows('listen')&&!active?'Lumen Listen':triggerLabel}}</span><ProBadge feature="listen"/></button></PopoverTrigger>
      <button v-if="active&&!popoverOpen" class="w-button w-listening-stop" :disabled="linking&&!ownView?.starting||shared.busy||!canOperate" :aria-label="view?.starting?'Cancel start':linked?'Unlink channel':'Stop listening'" @click="stop"><Square :size="11" /><span>{{view?.starting?'Cancel':linked?'Unlink':'Stop'}}</span></button>
    </div>
    <!-- Only the controls close. The input/controller above stays mounted, so
         dismissing a popover never tears down listening or requests a new mic. -->
    <component :is="popover?PopoverContent:'section'" class="w-listener listen-panel" :class="[popover?'w-listener-popover':'panel-soft',{'is-cloud':cloud,armed:mode==='automatic','is-listening':active,'w-listener-compact':compact}]" v-bind="popover?{align:'end',sideOffset:8,collisionPadding:12}:{}" aria-label="Lumen Listen" @close-auto-focus="settingsOpen&&$event.preventDefault()">
    <div class="w-listener-title">
      <span class="listen-brand-icon"><AudioLines :size="19" /></span>
      <div><h3>Lumen Listen</h3><span v-if="view?.session&&!linked" class="w-pill">{{mode==='automatic'?'Auto publish':'Prepare only'}}</span></div>
      <button v-if="!popover" class="w-icon w-listener-settings" aria-label="Listening settings" @click="settingsOpen=true"><Settings2 :size="16" /></button>
      <button v-else class="w-icon w-listener-close" aria-label="Close listening controls" @click="popoverOpen=false"><X :size="16" /></button>
    </div>
    <div v-if="!sharedSession&&!active" class="w-listener-field"><span class="flex items-center gap-2">Listening method <Popover><PopoverTrigger as-child><button type="button" class="w-icon" aria-label="About listening connections"><Info :size="13" /></button></PopoverTrigger><PopoverContent class="w-listener-popover"><p class="w-muted">{{cloud?'Audio is processed in the cloud. Only linked channels receive updates.':'Audio is transcribed on your station.'}}</p></PopoverContent></Popover></span><ListeningMethodPicker v-model="provider" :disabled="active" label="Listening connection" /></div>
    <div v-if="active||sharedSession" class="listen-input-summary">
      <Mic :size="16" /><div><span>{{cloud?'Cloud':'Local'}} · {{linked?'Linked':sharedSession?'Ready to link':'Audio input'}}</span><b :title="sharedSession?.inputLabel||view?.inputInfo?.label||selectedLabel">{{sharedSession?.inputLabel||view?.inputInfo?.label||(sharedSession?'Shared microphone':selectedLabel)}}</b></div><button v-if="shared.canChangeInput" class="w-text-button" aria-label="Change audio input" @click="settingsOpen=true">Change</button><Link2 v-else-if="linked" :size="14" class="listen-linked-icon" />
    </div>
    <div class="w-listener-transport">
      <template v-if="popover">
        <label v-if="!sharedSession&&!active" class="w-listener-field"><span>Audio input</span><div class="listen-select"><Mic :size="16" /><select v-model="deviceId" :disabled="!!sharedSession||active||testing" aria-label="Listening audio input"><option value="">System default microphone</option><option v-if="missing" :value="deviceId" disabled>{{selectedLabel}} — disconnected</option><option v-for="(device,i) in devices" :key="device.deviceId||i" :value="device.deviceId">{{device.label||`Audio input ${i+1} — allow access to identify`}}</option></select></div></label>
        <button v-if="!sharedSession&&permission!=='granted'&&!active" class="w-text-button w-listener-access" :disabled="!!sharedSession||refreshing||active||testing||permission==='unsupported'" @click="refreshDevices(true)"><Mic :size="13" />Allow microphone access</button>
        <label v-if="!active||linked" class="w-listener-field"><span>When a match is found</span><div class="listen-select"><component :is="mode==='automatic'?ArrowUpRight:BookOpen" :size="16" /><select :value="mode" @change="changeMode" :disabled="linking||!canOperate||sharedSession?.state==='finishing'||active&&!linked" aria-label="Listening mode"><option value="assisted">Prepare only</option><option value="automatic">Auto publish</option></select></div></label>
      </template>
      <template v-else>
        <button class="w-listener-device" v-if="!sharedSession&&!active" aria-label="Configure listening input" :class="{'has-input-error':missing||permission==='denied'}" @click="settingsOpen=true"><Mic :size="15" /><span><small>Audio input</small><b>{{sharedSession&&!ownView?.session?'Shared audio input':active&&view?.inputInfo?view.inputInfo.label:selectedLabel}}</b></span><ChevronDown :size="14" /></button>
        <select v-if="!active||linked" :value="mode" @change="changeMode" :disabled="linking||!canOperate||sharedSession?.state==='finishing'||active&&!linked" aria-label="Listening mode"><option value="assisted">Prepare only</option><option value="automatic">Auto publish</option></select>
      </template>
    <label v-if="kind==='scripture'&&cloud" class="w-follow-reading" :class="{'is-active':active}"><span><b>Follow reading</b><small>{{followReading?'Verses & spoken directions':'Advance verses as the speaker reads'}}</small></span><input :checked="followReading" @change="changeFollowReading" aria-label="Follow reading" type="checkbox" :disabled="active&&!linked||linking||!canOperate||sharedSession?.state==='finishing'" /><span class="listen-switch" aria-hidden="true"><Check v-if="followReading" :size="11" /></span></label>
      <button class="w-button w-listener-start" :class="{primary:!active&&(available||!!sharedSession)}" :disabled="linking&&!ownView?.starting||shared.busy||sharedSession?.state==='finishing'||!canOperate||!active&&!sharedSession&&(!canUse||!available)" @click="toggle"><SkeletonIndicator v-if="linking||view?.starting" /><Unlink v-else-if="linked" :size="14" /><Square v-else-if="active" :size="12" /><Link2 v-else-if="sharedSession" :size="14" /><Mic v-else :size="14" />{{sharedSession?.state==='finishing'?'Finishing…':view?.starting?'Cancel start':linked?'Unlink channel':active?'Stop listening':sharedSession?'Link channel':checkingStatus?'Checking…':'Start listening'}}</button>
    </div>
    <ProTimeHint/>
    <p v-if="sharedSession" class="w-listener-note listen-link-note" role="status">{{linked?sharedSession.linkedChannels.length===1?'Last linked channel · unlinking stops listening.':'Other channels keep listening when you unlink.':'Link to receive updates from this input.'}}</p>
    <label v-if="mode==='automatic'&&!cloud" class="w-check"><input v-model="commands" type="checkbox" :disabled="active" />Enable “Lumen next / previous” voice commands</label>
    <div v-if="active||testing||missing||permission==='denied'" class="w-listener-signal"><SegmentedMeter data-testid="listening-level-meter" label="Listening input level" :percent="meterPercent" /><span :class="{'w-error':missing||clipping||permission==='denied'}">{{signalLabel}}</span><button v-if="!active&&!popover" class="w-text-button" @click="settingsOpen=true">Configure</button></div>
    <p v-if="mode==='automatic'" class="w-listener-note listen-auto-note">{{active?'Manual changes turn off Auto publish.':'Matches go live automatically.'}}</p>
    <div v-if="view?.result" class="w-transcript"><span>Live transcript <small v-if="view.busy">Processing…</small></span><p>{{view.result.transcript||'No clear speech detected'}}</p><small v-if="view.result.recognition&&!cloud" :title="view.result.recognition.reason" :data-recognition="view.result.recognition.status">{{recognitionLabels[view.result.recognition.status]}}</small></div>
    <div v-if="decisionResult && (kind==='lyrics' || scriptureReview || !(cloud && ['review', 'listening'].includes(decisionResult.decision)))" class="w-listener-decision" :data-decision="decisionResult.decision" data-testid="listening-decision" role="status"><div><span class="w-decision-dot" /><b>{{kind==='lyrics'&&cloud&&decisionResult.candidate?'Suggested song':decisionLabel}}</b><span v-if="decisionResult.candidate">{{decisionResult.candidate.reference}}</span></div><strong v-if="kind==='lyrics'&&decisionResult.candidate" class="w-song-suggestion-title">{{decisionResult.candidate.title}}</strong><p v-if="!cloud||kind==='lyrics'||scriptureReview||['unavailable','conflict'].includes(decisionResult.decision)">{{decisionResult.reason}}</p><button v-if="cloud&&decisionResult.candidate&&(kind==='lyrics'||scriptureReview)" class="w-button" :disabled="!canOperate||store.preparing[channelId]" :aria-description="scriptureReview?'Prepares this passage for review without sending it live.':undefined" @click="prepareSuggestion">{{scriptureReview?'Prepare passage':'Prepare song'}}</button><button v-if="suggestion" class="w-text-button" :disabled="!canOperate" @click="store.dismissSuggestion(channelId)">Dismiss suggestion</button></div>
    <Notice v-if="linkError||view?.error||!sharedSession&&inputError" class="w-error" :message="linkError||view?.error||inputError" />
    <div v-if="!sharedSession&&!active&&!available" class="w-listener-availability"><p class="w-listener-note" role="status">{{listeningReason}}</p><button class="w-text-button" :disabled="checkingStatus" @click="refreshListeningStatus"><RefreshCw :size="12" />Check again</button><button v-if="!cloud&&!checkingStatus" class="w-text-button" @click="settingsOpen=true">Set up local listening<ChevronDown :size="12" /></button></div>
    <div v-if="popover" class="w-listener-popover-footer"><button class="w-text-button" aria-label="Listening settings" @click="settingsOpen=true"><Settings2 :size="14" />Settings</button><span class="w-local"><component :is="cloud?Cloud:Cpu" :size="14" />{{cloud?'Cloud':'Local'}}</span></div>
    </component>
  </Popover>

  <ListeningExampleReview v-if="kind==='scripture'" ref="reviewPanel" :channel-id="channelId" :enabled="false" :show-controls="false" />
  <Dialog v-model:open="settingsOpen"><DialogContent class="w-dialog listening-settings-dialog listen-settings" :class="{'is-cloud':cloud,'is-shared':!!sharedSession}" @close-auto-focus="popover&&$event.preventDefault()"><DialogHeader><DialogTitle>Listening settings</DialogTitle><DialogDescription>Microphone and recognition preferences.</DialogDescription></DialogHeader>
    <ListeningInputSwitcher v-if="sharedSession" />
    <div v-else class="listening-settings-grid">
      <section class="listening-settings-section"><div class="listening-settings-heading"><Mic :size="16" /><h3>Audio input</h3><button class="w-icon" aria-label="Refresh devices" :disabled="refreshing" @click="refreshDevices()"><SkeletonIndicator v-if="refreshing" /><RefreshCw v-else :size="14" /></button></div>
        <label class="w-label" for="listening-input-device">MICROPHONE OR AUDIO INTERFACE</label>
        <select id="listening-input-device" v-model="deviceId" :disabled="!!sharedSession||active||testing" aria-label="Listening input"><option value="">System default microphone</option><option v-if="missing" :value="deviceId" disabled>{{selectedLabel}} — disconnected</option><option v-for="(device,i) in devices" :key="device.deviceId||i" :value="device.deviceId">{{device.label||`Audio input ${i+1} — allow access to identify`}}</option></select>
        <p v-if="permission!=='granted'" class="w-muted">Allow access to identify your microphones.</p>
        <button v-if="permission!=='granted'" class="w-button" :disabled="!!sharedSession||refreshing||active||testing||permission==='unsupported'" @click="refreshDevices(true)"><Mic :size="14" />Allow microphone access</button>
        <p v-if="missing" class="w-error"><AlertCircle :size="13" />Reconnect this device or choose another input.</p>
        <label class="w-label" for="listening-input-processing">INPUT PROCESSING</label>
        <select id="listening-input-processing" v-model="processing" :disabled="!!sharedSession||active||testing" aria-label="Input processing"><option value="speech">Microphone · speech cleanup</option><option value="mixer">Mixer / line input · clean feed</option></select>
        <p class="w-muted">{{processing==='speech'?'Reduces noise and echo where supported.':'Preserves the mixer signal. Use a clear vocal feed.'}}</p>
        <div class="listening-test"><div class="listening-test-top"><span><Headphones :size="14" />Check your signal</span><button class="w-button" :disabled="!!sharedSession||active||!canUse" @click="testing?stopTest():startTest()">{{testing?'Stop test':'Test microphone'}}</button></div><SegmentedMeter data-testid="listening-test-meter" label="Test microphone level" :percent="meterPercent" /><p>{{signalLabel}}</p><small>Signal check only · audio is not recorded.</small></div>
        <p v-if="sharedSession||active" class="w-muted">Stop listening from the top bar to change this input.</p><Notice v-if="inputError" class="w-error" :message="inputError" />
      </section>
      <section v-if="!cloud&&!sharedSession" class="listening-settings-section"><div class="listening-settings-heading"><AudioLines :size="16" /><h3>Recognition</h3><ShieldCheck :size="14" /></div>
        <label class="w-label" for="listening-model-choice">LOCAL SPEECH MODEL</label>
        <select id="listening-model-choice" v-model="modelChoice" :disabled="modelBusy||anyListening||!canChangeModel" aria-label="Local speech model"><option v-if="!profiles.length" value="">Checking installed models…</option><option v-for="profile in profiles" :key="profile.id" :value="profile.id">{{profile.label}}{{profile.installed?'':' · Install required'}}</option></select>
        <p class="w-muted">{{chosenModel?.description||'Models run on this station. A stronger model uses more memory and may take longer.'}}</p>
        <button v-if="chosenModel?.installed" class="w-button" :disabled="modelBusy||anyListening||!canChangeModel||modelChoice===store.aiStatus?.modelId" @click="changeModel"><SkeletonIndicator v-if="modelBusy" /><Check v-else :size="13" />{{modelChoice===store.aiStatus?.modelId?'In use':'Use model'}}</button>
        <div v-else-if="chosenModel" class="listening-install"><span v-if="chosenModel.id==='custom'">Ask your station administrator to check the configured local speech model.</span><template v-else><span>Install while online · {{chosenModel.downloadMiB}} MiB download · available offline afterward</span><code>{{modelCommand}}</code></template><button class="w-text-button" @click="checkModels"><RefreshCw :size="12" />Check installation</button></div>
        <p v-if="anyListening" class="w-muted">Stop listening on every channel before changing the shared station model.</p><p v-if="!canChangeModel" class="w-muted">A station-wide author can change the model.</p><Notice v-if="modelError" class="w-error" :message="modelError" />
        <p v-if="store.aiStatus?.speechDetection==='neural'" class="w-muted">Speech detection helps separate voices from silence and background noise.</p>
        <div v-else-if="store.aiStatus?.speechDetection==='energy'" class="listening-install"><span>Add local speech detection to reduce recognition of background noise.</span><code>npm run setup:ai -- --vad-only</code></div>
        <div class="listening-language"><span>RECOGNITION LANGUAGE</span><b>English</b><p>Compare Small English and Turbo with recordings of your speakers. Base uses fewer resources but can miss accented speech and Bible names.</p><p>Uncertain words and approximate quotations are prepared for your review. English mixed with Twi still needs separate evaluation and language support.</p></div>
        <p class="w-listener-note">Use Prepare only while checking accuracy. Recognition uses unprompted beam decoding, not a supplied list of Bible names. This is not accent training.</p>
      </section>
    </div>
    <div v-if="kind==='scripture'&&(cloud||store.examples[channelId]?.length)" class="listen-review-tools">
      <button v-if="cloud&&ownView?.session&&active&&!view?.starting" class="w-button" :disabled="store.exampleBusy[channelId]" @click="store.saveListeningExample(channelId)">Save last 12 seconds for review</button>
      <details v-if="store.examples[channelId]?.length"><summary>Saved listening examples ({{store.examples[channelId].length}})</summary><button v-for="example in store.examples[channelId]" :key="example.id" class="w-button" @click="settingsOpen=false;popoverOpen=false;reviewPanel?.edit(example)">{{example.reviewed?'Reviewed':'Review'}} · {{new Date(example.createdAt).toLocaleTimeString()}}</button></details>
    </div>
    <div class="listening-settings-footer"><span><ShieldCheck :size="13" />{{cloud?'Cloud processing · saved examples stay on this station.':'Audio is processed on your station.'}}</span><button class="w-button" @click="settingsOpen=false">Done</button></div>
  </DialogContent></Dialog>
</template>

<style scoped>
.w-listener-title { gap: 10px; min-height: 36px; }
.w-listener-title > div { flex: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.listen-brand-icon { display: grid; place-items: center; width: 36px; height: 36px; flex-shrink: 0; border-radius: 11px; background: color-mix(in srgb, var(--accent) 9%, transparent); color: var(--accent); }
.w-listener h3 { font-size: 14px; font-weight: 600; letter-spacing: -.2px; }
.w-listener .w-pill { font-size: 9px; letter-spacing: 0; border: 0; border-radius: 6px; padding: 3px 6px; background: #ffffff07; color: var(--text-muted); }
.w-listener.armed .w-pill { color: #e3ba66; background: #e3ba6610; }
.w-listener .w-icon { width: 28px; height: 28px; border-radius: 8px; flex-shrink: 0; }
.w-listener .w-icon:hover { background: #ffffff08; }
.w-listener-field { gap: 8px; font-size: 11px; }
.w-listener-field > span { display: flex; align-items: center; justify-content: space-between; }
.w-listener-field > span .w-icon { width: 18px; height: 18px; }
.w-listener .w-listener-transport { display: flex; flex-direction: column; gap: 14px; }
.listen-select { position: relative; display: flex; align-items: center; min-width: 0; color: var(--text-muted); }
.listen-select > svg { position: absolute; left: 13px; pointer-events: none; }
.listen-select select { appearance:none; padding-left:39px; min-height:var(--field-height); border-radius:var(--field-radius); }
.w-listener-compact .listen-brand-icon { width: 28px; height: 28px; border-radius: 9px; }
.w-listener-compact h3 { font-size: 12px; white-space: nowrap; }
.w-listener .w-listener-transport > select { min-height:var(--field-height); border-radius:var(--field-radius); padding:var(--field-padding-y) var(--field-padding-x); }
.w-listener-device { border-radius: 12px; min-height: 46px; padding: 10px 12px; }
.listen-input-summary { display: flex; align-items: center; gap: 10px; padding: 12px; border-radius: 12px; background: var(--surface-2); color: var(--text-muted); }
.listen-input-summary > svg { flex-shrink: 0; }
.listen-input-summary > div { display: grid; gap: 4px; min-width: 0; flex: 1; }
.listen-input-summary span { font-size: 10px; }
.listen-input-summary b { font-size: 12px; font-weight: 450; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.listen-linked-icon { color: #96cdb9; }
.w-follow-reading { position: relative; display: flex; align-items: center; gap: 12px; padding: 12px; border: 1px solid var(--listen-border); border-radius: 12px; cursor: pointer; }
.w-follow-reading > span:first-child { display: grid; gap: 4px; flex: 1; }
.w-follow-reading b { font-size: 12px; font-weight: 500; }
.w-follow-reading small { color: var(--text-muted); font-size: 10px; line-height: 1.4; }
.w-follow-reading input { position: absolute; width: 1px; height: 1px; opacity: 0; }
.listen-switch { position: relative; width: 32px; height: 19px; flex-shrink: 0; border: 1px solid #ffffff24; background: #ffffff0a; border-radius: 20px; transition: background-color 140ms; }
.listen-switch::after { content: ''; position: absolute; left: 3px; top: 3px; width: 11px; height: 11px; border-radius: 50%; background: #a5a8ad; transition: transform 140ms; }
.listen-switch svg { position: absolute; left: 3px; top: 3px; color: #22281a; }
.w-follow-reading input:checked + .listen-switch { background: var(--accent); border-color: var(--accent); }
.w-follow-reading input:checked + .listen-switch::after { transform: translateX(13px); background: #22281a; }
.w-follow-reading input:focus-visible + .listen-switch { outline: 2px solid var(--accent); outline-offset: 3px; }
.w-follow-reading:has(input:disabled) { cursor: default; }
.w-follow-reading:has(input:disabled) .listen-switch { opacity: .65; }
.w-listener .w-listener-start { min-height: 44px; border-radius: 12px; justify-content: center; font-size: 12px; gap: 8px; }
.w-listener .w-listener-start:disabled { opacity: .45; cursor: not-allowed; }
.w-listener-availability { display: grid; gap: 8px; }
.w-listener .w-listener-note { font-size: 10px; line-height: 1.5; }
.listen-link-note, .listen-auto-note { margin-top: -6px; }
.w-listener .w-listener-signal { gap: 12px; }
.w-listener .w-listener-signal > .segmented-meter { flex: 0 1 90px; }
.w-listener .w-listener-signal > span { font-size: 10px; max-width: none; }
.w-listener .w-transcript { min-height: 0; max-height: 160px; border-radius: 12px; border: 0; padding: 13px 14px; background: #0002; }
.w-listener .w-transcript > span { font-size: 10px; letter-spacing: 0; color: var(--text-muted); }
.w-listener .w-transcript p { font-size: 13px; line-height: 1.65; margin: 7px 0 0; }
.w-listener .w-listener-decision { padding: 0; gap: 6px; }
.w-listener .w-listener-decision > div { font-size: 11px; }
.w-listener .w-listener-decision p { font-size: 11px; }
.w-listener-popover-footer { margin: 0; padding-top: 12px; }
.w-listener-popover-footer .w-text-button { color: var(--text-muted); }
.w-listener-popover-footer .w-text-button:hover { color: var(--text-primary); }
.w-listener-popover-footer .w-local { color: var(--text-muted); }
.listen-review-tools { display: grid; gap: 8px; }
.listen-review-tools details { color: var(--text-muted); font-size: 12px; }
.listen-review-tools summary { cursor: pointer; padding: 8px 0; }
.listening-settings-dialog.is-cloud .listening-settings-grid { grid-template-columns: minmax(0, 1fr); }
.listening-settings-dialog .w-button { border-radius:var(--radius-control); }
.listening-settings-dialog :is(.listening-test, .listening-settings-section) { border-radius:12px; }
@media (prefers-reduced-motion: reduce) { .listen-select select, .listen-switch, .listen-switch::after { transition: none; } }
</style>

<style>
/* Popover and Dialog portal roots need unscoped styles; their content remains scoped above. */
.w-listener.listen-panel { --listen-border: var(--border-hair, #ffffff12); }
.w-listener.listen-panel.panel-soft, .w-listener.listen-panel.w-listener-popover { padding: 18px; gap: 16px; border-radius: 18px; background: var(--surface-1, #18191c); }
.w-listener.listen-panel.w-listener-popover { --listen-border:var(--border-glow); width:344px; max-width:calc(100vw - 24px); max-height:min(700px, var(--reka-popover-content-available-height, calc(100dvh - 24px))); border-color:var(--border-glow); border-radius:var(--radius-menu); background:var(--overlay-surface); box-shadow:var(--shadow-menu); }
.w-listener.listen-panel.armed { border-color:var(--listen-border); }
.w-listener.listen-panel.w-listener-compact.panel-soft { padding: 14px 10px; }
.listen-settings.is-cloud, .listen-settings.is-shared { width: min(460px, calc(100vw - 24px)); }
</style>
