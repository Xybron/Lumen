<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArrowRight, Monitor, WifiOff, ShieldCheck, Check, Mail, LoaderCircle, Download, KeyRound, PanelsTopLeft, Radio, BookOpen } from 'lucide-vue-next';
import FacetMark from '@/components/shell/FacetMark.vue';
import EarlyAccessBadge from '@/components/shell/EarlyAccessBadge.vue';
import { useAccessStore } from '@/stores/access';
import { useIdentityStore } from '@/stores/identity';
import { useRouter } from 'vue-router';
import { useWelcomeMotion } from '@/composables/useWelcomeMotion';
import '@/styles/onboarding.css';
const access = useAccessStore(), identity = useIdentityStore(), router = useRouter();
const started = ref(false), mode = ref<'signup'|'signin'|'verify'>('signup'), email = ref(''), password = ref(''), name = ref(''), location = ref('');
const busy = ref(false), error = ref('');
const state = computed(() => access.status);
const account = computed(() => state.value?.account);
const step = computed(() => {
  if (!state.value || state.value.checking) return 'loading';
  if (state.value.update?.required && !state.value.complete) return 'update';
  if (state.value.ready && account.value?.signedIn) return 'ready';
  if (!started.value && !account.value) return 'welcome';
  if (!account.value?.signedIn || !state.value.cloudSession) return 'account';
  if (!state.value.workspace) return 'workspace';
  return 'approval';
});
const stage = computed(() => ['welcome','loading'].includes(step.value) ? 0 : step.value === 'account' ? 1 : step.value === 'workspace' ? 2 : 3);
const shell = ref<HTMLElement | null>(null), layout = ref<HTMLElement | null>(null), artwork = ref<HTMLElement | null>(null), panel = ref<HTMLElement | null>(null);
useWelcomeMotion(shell, layout, artwork, panel, step);
const offlineDate = computed(() => state.value?.offlineUntil ? new Date(state.value.offlineUntil).toLocaleDateString(undefined, { month:'long', day:'numeric', year:'numeric' }) : '');
async function run(task: () => Promise<unknown>) { if (busy.value) return; busy.value = true; error.value = ''; try { await task(); } catch (e) { error.value = (e as Error).message; } finally { busy.value = false; } }
function begin(signin = false) { started.value = true; mode.value = signin ? 'signin' : 'signup'; }
async function authenticate() {
  await run(async () => {
    const address = email.value || account.value?.email || '';
    if (mode.value === 'signup' && !account.value) {
      await access.action('signup', { email: address, password: password.value }); mode.value = 'verify'; password.value = '';
    } else {
      // A previously activated station can unlock its local account offline.
      if ((state.value?.ready || state.value?.complete && state.value?.offlineUntil) && account.value) { await identity.login(address, password.value); await access.load(); }
      else await access.action('signin', { email: address, password: password.value });
      password.value = '';
    }
  });
}
async function enter() { await run(async () => { await access.action('enter'); await identity.load(); await router.replace('/studio'); }); }
</script>
<template>
  <main ref="shell" class="welcome-shell" :class="{ 'welcome-shell--intro': step==='welcome', 'welcome-shell--form': step!=='welcome' }">
    <div class="welcome-backdrop" aria-hidden="true">
      <div ref="artwork" class="welcome-art"><picture><source media="(max-width: 760px)" srcset="/images/lumen-refract-onboarding-900.webp"/><img src="/images/lumen-refract-onboarding-1586.webp" width="1586" height="990" alt="" decoding="async" /></picture></div>
      <div class="welcome-shade"></div>
    </div>
    <div ref="layout" class="welcome-layout">
      <header class="welcome-header">
        <div class="welcome-brand" aria-label="Lumen"><FacetMark class="welcome-brand-icon" /><span>lumen</span></div>
        <nav v-if="['account','workspace','approval','ready'].includes(step)" class="welcome-steps" aria-label="Setup progress"><ol><li v-for="(label,index) in ['Account','Workspace','Activation']" :key="label" :class="{ current:stage===index+1, done:stage>index+1 }" :aria-current="stage===index+1 ? 'step' : undefined"><span class="welcome-step-number"><Check v-if="stage>index+1" :size="12"/><template v-else>{{ index+1 }}</template></span><span>{{ label }}</span></li></ol></nav>
        <span v-else class="welcome-header-caption">Church production.<br>In a new light.</span>
      </header>
      <div class="welcome-main">
      <section ref="panel" class="welcome-card" :class="{ 'welcome-card--intro':step==='welcome' }" aria-live="polite" :aria-busy="busy || step==='loading'">
        <template v-if="step==='loading'"><LoaderCircle class="welcome-spin" :size="26"/><h2>Getting your station ready</h2><p>Checking activation and available updates.</p><p v-if="access.error" class="welcome-error" role="alert">{{ access.error }}</p><button v-if="access.error" class="welcome-primary" @click="access.load">Try again</button></template>
        <template v-else-if="step==='welcome'">
          <p class="welcome-eyebrow">Welcome to your studio</p>
          <h1 class="welcome-title"><span class="welcome-title-word">Your message.</span> <span class="welcome-title-word">In its best light.</span></h1>
          <p class="welcome-introduction">Screens, sound and scripture.<br>Together in one focused workspace.</p>
          <div class="welcome-hero-actions"><button class="welcome-primary" @click="begin()">Get started <ArrowRight :size="18"/></button><button class="welcome-link" @click="begin(true)">Already have an account? <span>Sign in</span></button></div>
          <div class="welcome-capabilities" aria-label="Production tools"><span><PanelsTopLeft :size="14"/>Projection</span><i aria-hidden="true"></i><span><Radio :size="14"/>Streaming</span><i aria-hidden="true"></i><span><BookOpen :size="14"/>Scripture</span></div>
        </template>
        <template v-else-if="step==='account' && mode==='verify'"><span class="welcome-feature-icon"><Mail :size="25"/></span><h2>Check your inbox</h2><p>Open the confirmation email sent to <strong>{{ email }}</strong>, confirm your email address, then return here to sign in.</p><p class="welcome-muted">Check your spam folder too. If an account already exists, use its password to sign in.</p><button class="welcome-primary" @click="mode='signin'">I’ve confirmed my email <ArrowRight :size="18"/></button><button class="welcome-link" @click="mode='signup'">Use a different email</button></template>
        <template v-else-if="step==='account'"><span class="welcome-feature-icon"><KeyRound :size="24"/></span><p class="welcome-eyebrow">{{ state?.ready ? 'Welcome back' : 'Your account' }}</p><h2>{{ account || mode==='signin' ? 'Sign in to Lumen' : 'One account for your church.' }}</h2><p>{{ state?.ready ? 'Use your account password to unlock this computer. No internet needed.' : 'Use an email your church can keep access to. This account will own your workspace and license.' }}</p><form @submit.prevent="authenticate"><label>Email address<input v-model="email" :placeholder="account?.email || 'you@yourchurch.org'" type="email" autocomplete="username" :required="!account?.email" :disabled="busy"/></label><label>Password<input v-model="password" type="password" :autocomplete="mode==='signup' && !account ? 'new-password' : 'current-password'" minlength="8" maxlength="256" placeholder="At least 8 characters" required :disabled="busy"/></label><button class="welcome-primary" :disabled="busy" type="submit"><LoaderCircle v-if="busy" :size="18" class="welcome-spin"/>{{ busy ? 'Please wait…' : account || mode==='signin' ? 'Sign in' : 'Create account' }}<ArrowRight v-if="!busy" :size="18"/></button></form><button v-if="!account" class="welcome-link" :disabled="busy" @click="mode=mode==='signup'?'signin':'signup';error=''">{{ mode==='signup' ? 'Already have an account? Sign in' : 'New to Lumen? Create an account' }}</button><p v-if="state?.released" class="welcome-muted">This computer was released. Your notes and media are still here. Sign in online to activate it again when your license is available.</p><p v-if="state?.issue" class="welcome-muted">{{ state.issue }}</p></template>
        <template v-else-if="step==='workspace'"><span class="welcome-feature-icon"><Monitor :size="24"/></span><p class="welcome-eyebrow">Church workspace</p><h2>A home for your services.</h2><p>Your license belongs to this church workspace. You can name your scenes and channels once you’re inside.</p><form @submit.prevent="run(() => access.action('workspace', { name, location }))"><label>Church name<input v-model="name" maxlength="80" placeholder="Your church name" autocomplete="organization" required :disabled="busy"/></label><label>Location <small>Optional</small><input v-model="location" maxlength="120" placeholder="City or campus" :disabled="busy"/></label><button class="welcome-primary" type="submit" :disabled="busy"><LoaderCircle v-if="busy" :size="18" class="welcome-spin"/>Request license <ArrowRight :size="18"/></button></form></template>
        <template v-else-if="step==='approval'"><span class="welcome-feature-icon"><ShieldCheck :size="26"/></span><p class="welcome-eyebrow">{{ state?.workspace?.license_status==='approved' ? 'License approved' : 'Request received' }}</p><h2>{{ state?.otherComputer ? 'Your workspace is in use.' : state?.workspace?.license_status==='approved' ? 'Ready to activate.' : 'Your workspace is saved.' }}</h2><p>{{ state?.workspace?.license_status==='approved' ? 'Activate this computer for your church. It will be your production station.' : 'Lumen approves each church license personally. Once yours is approved, you can activate this computer and begin.' }}</p><p v-if="state?.otherComputer" class="welcome-muted">Active on <strong>{{ state.otherComputer }}</strong>. On that computer, open Settings → Workspace license and choose <strong>Sign out &amp; release this computer</strong>. Then try activating here again. If that computer is unavailable, contact Lumen.</p><div class="welcome-summary"><strong>{{ state?.workspace?.name }}</strong><span>{{ account?.email }}</span><code>{{ state?.workspace?.id }}</code></div><button class="welcome-primary" :disabled="busy" @click="run(() => access.action('activate'))"><LoaderCircle v-if="busy" class="welcome-spin" :size="18"/>{{ state?.workspace?.license_status==='approved' ? 'Activate this computer' : 'Check approval & activate' }}<ArrowRight :size="18"/></button><p class="welcome-muted">You can close Lumen and return later. Your request will stay saved.</p></template>
        <template v-else-if="step==='ready'"><span class="welcome-feature-icon"><Check :size="27"/></span><p class="welcome-eyebrow">This computer is activated</p><h2>Welcome, {{ state?.workspace?.name }}.</h2><p>Your studio is ready. Start with a blank scene, add your media, then connect your screens and audio when you need them.</p><div class="welcome-summary"><strong><WifiOff :size="17"/> Offline access is ready</strong><span>Available through {{ offlineDate }}.</span><span>Lumen renews this allowance when you open it online.</span></div><button class="welcome-primary" :disabled="busy" @click="enter">Open Studio <ArrowRight :size="18"/></button><p class="welcome-muted">Projection, recording and streaming stay on this computer.</p></template>
        <template v-else-if="step==='update'"><span class="welcome-feature-icon"><Download :size="25"/></span><p class="welcome-eyebrow">Update required</p><h2>A newer Lumen is ready.</h2><p>Install version {{ state?.update?.release.version }} before starting this session. Your church workspace, media and settings stay in place.</p><div class="welcome-summary"><strong>What’s changed</strong><p>{{ state?.update?.release.notes || 'This release includes required reliability and compatibility improvements.' }}</p></div><a class="welcome-primary" :href="state?.update?.release.download_url" target="_blank" rel="noopener noreferrer">Download update <Download :size="18"/></a><p class="welcome-muted">Download the installer, quit Lumen and install the new version. Then reopen the app.</p></template>
        <p v-if="error" class="welcome-error" role="alert">{{ error }}</p>
      </section>
      </div>
      <footer class="welcome-footer"><div class="welcome-offline"><WifiOff :size="15"/><span>Up to 30 days offline <small>after activation</small></span></div><span class="welcome-footer-signature">Made for the people behind the service.</span><span class="welcome-build"><span>{{ state?.version || '1.1.2' }}</span><EarlyAccessBadge/></span></footer>
    </div>
  </main>
</template>
