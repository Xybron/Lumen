<script setup lang="ts">
import { LUMEN_PRIVACY_URL, LUMEN_TERMS_URL } from '@/lib/lumen-links';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { ArrowLeft, ArrowRight, Monitor, WifiOff, ShieldCheck, Check, Circle, MailCheck, LoaderCircle, Download, Eye, EyeOff, PanelsTopLeft, Radio, BookOpen } from 'lucide-vue-next';
import FacetMark from '@/components/shell/FacetMark.vue';
import EarlyAccessBadge from '@/components/shell/EarlyAccessBadge.vue';
import ReleaseChecksum from '@/components/shell/ReleaseChecksum.vue';
import { AccessActionError, useAccessStore } from '@/stores/access';
import { useIdentityStore } from '@/stores/identity';
import { useRouter } from 'vue-router';
import { useWelcomeMotion } from '@/composables/useWelcomeMotion';
import '@/styles/onboarding.css';
import { Notice } from '@/components/ui/notice';
import WorkspaceBadge from '@/components/identity/WorkspaceBadge.vue';
import WelcomeIcon from './WelcomeIcon.vue';
import AccountPicker from '@/components/identity/AccountPicker.vue';
import { useAccountSpaces } from '@/composables/useAccountSpaces';
import { formatProTime } from '@/lib/pro-time';
import { useWorkspaceBrandStore } from '@/stores/workspace-brand';

const access = useAccessStore(), identity = useIdentityStore(), church = useWorkspaceBrandStore(), router = useRouter();
const spaces = useAccountSpaces();
type AccountMode = 'accounts' | 'signup' | 'signin' | 'verify' | 'recover' | 'reset' | 'recovered';
const mode = ref<AccountMode>('signin');
const code = ref('');
const recoveryVerified = ref(false);
const email = ref(''), password = ref(''), name = ref(''), location = ref('');
const busy = ref(false), error = ref(''), notice = ref(''), showPassword = ref(false), resendSeconds = ref(0);
let resendTimer: ReturnType<typeof setInterval> | undefined;
const state = computed(() => access.status);
// Signing in brings the church's logo along, and nothing else tells this screen so.
watch(state, () => void church.load(), { immediate: true });
const account = computed(() => state.value?.account);
// A deleted account can be created again with the same email, and finds its station as it was.
const again = ref(false);
void spaces.load().then(() => {
  if (!spaces.available.value || mode.value !== 'signin') return;
  if (spaces.entry.value === 'signup' && !account.value) mode.value = 'signup';
  else if (!spaces.entry.value && spaces.accounts.value.length > 1) mode.value = 'accounts';
});
const anotherAccount = () => spaces.accounts.value.length > (account.value ? 1 : 0) ? chooseMode('accounts') : void run(() => spaces.create('signin'));
// Free Pro time also counts per computer. Say what is left before anyone signs up.
const trial = ref<{ allowanceSeconds: number; remainingSeconds: number } | null>(null);
watch(mode, async value => {
  if (value !== 'signup' || trial.value) return;
  try { trial.value = (await (await fetch('/api/access/trial', { signal: AbortSignal.timeout(15000) })).json()).trial ?? null; } catch { /* The plan page shows it after signing up. */ }
}, { immediate: true });
const trialNote = computed(() => !trial.value || trial.value.remainingSeconds >= trial.value.allowanceSeconds ? ''
  : trial.value.remainingSeconds > 0 ? `This computer has ${formatProTime(trial.value.remainingSeconds)} of free Pro time left. It is shared by the accounts on it.`
  : 'The free Pro time on this computer has been used. Everything in Lumen Free still works.');
const step = computed(() => {
  if (!state.value || state.value.checking) return 'loading';
  if (state.value.update?.required && !state.value.complete) return 'update';
  if (state.value.ready && account.value?.signedIn) return 'ready';
  if (!account.value?.signedIn || !state.value.cloudSession) return 'account';
  if (!state.value.workspace) return 'workspace';
  return 'approval';
});
const stage = computed(() => step.value === 'account' ? 1 : step.value === 'workspace' ? 2 : 3);
const showSteps = computed(() => ['workspace', 'approval', 'ready'].includes(step.value) || step.value === 'account' && ['signup','verify'].includes(mode.value) && !account.value);
const offlineUnlock = computed(() => !!account.value && !!(state.value?.ready || state.value?.complete && state.value?.offlineUntil));
const shell = ref<HTMLElement | null>(null), layout = ref<HTMLElement | null>(null), artwork = ref<HTMLElement | null>(null), panel = ref<HTMLElement | null>(null);
const motionStep = computed(() => `${step.value}:${mode.value}`);
useWelcomeMotion(shell, layout, artwork, panel, motionStep);
const offlineDate = computed(() => state.value?.offlineUntil ? new Date(state.value.offlineUntil).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) : '');
watch(() => account.value?.email, value => { if (value && !email.value) email.value = value; }, { immediate: true });
onBeforeUnmount(() => { clearInterval(resendTimer); password.value = ''; code.value = ''; });

async function run(task: () => Promise<unknown>) {
  if (busy.value) return;
  busy.value = true; error.value = ''; notice.value = '';
  try { await task(); } catch (e) { error.value = (e as Error).message; }
  finally { busy.value = false; }
}
function chooseMode(next: AccountMode) {
  if (busy.value) return;
  if (mode.value === 'reset') void access.action('cancel-recovery').catch(() => {});
  mode.value = next; again.value = false; error.value = ''; notice.value = ''; password.value = ''; code.value = ''; showPassword.value = false; recoveryVerified.value = false;
}
function startResendCooldown() {
  clearInterval(resendTimer); resendSeconds.value = 60;
  resendTimer = setInterval(() => { if (--resendSeconds.value <= 0) clearInterval(resendTimer); }, 1000);
}
async function authenticate() {
  await run(async () => {
    const address = email.value.trim() || account.value?.email || '';
    email.value = address;
    if (mode.value === 'signup') {
      await access.action('signup', { email: address, password: password.value });
      password.value = ''; showPassword.value = false; mode.value = 'verify'; startResendCooldown();
    } else {
      if (offlineUnlock.value) { await identity.login(address, password.value); await access.load(); }
      else await access.action('signin', { email: address, password: password.value });
      password.value = ''; showPassword.value = false;
    }
  });
}
async function resendConfirmation() {
  if (resendSeconds.value > 0) return;
  await run(async () => {
    await access.action('resend-signup', { email: email.value.trim() }); startResendCooldown();
    notice.value = 'Confirmation email requested. Check your spam folder too.';
  });
}
async function confirmEmail() {
  await run(async () => {
    await access.action('confirm-signup', { email: email.value.trim(), token: code.value.trim() });
    mode.value = 'signin'; code.value = ''; notice.value = 'Email confirmed. Sign in to create your workspace.';
  });
}
async function requestRecovery() {
  await run(async () => {
    await access.action('recover', { email: email.value.trim() });
    mode.value = 'reset'; code.value = ''; password.value = ''; showPassword.value = false; recoveryVerified.value = false; startResendCooldown();
  });
}
async function resetPassword() {
  await run(async () => {
    try { await access.action('reset-password', { email: email.value.trim(), token: code.value.trim(), password: password.value }); }
    catch (e) { if (e instanceof AccessActionError) recoveryVerified.value = e.recoveryVerified; throw e; }
    password.value = ''; code.value = ''; showPassword.value = false; mode.value = 'recovered';
  });
}
async function enter() { await run(async () => { await access.action('enter'); await identity.load(); await router.replace('/studio'); }); }
</script>

<template>
  <main ref="shell" class="welcome-shell">
    <div ref="layout" class="welcome-layout">
      <aside class="welcome-story" aria-label="Lumen">
        <div class="welcome-backdrop" aria-hidden="true"><div ref="artwork" class="welcome-art"><picture><source media="(max-width: 760px)" srcset="/images/lumen-refract-onboarding-900.webp"/><img src="/images/lumen-refract-onboarding-1586.webp" width="1586" height="990" alt="" decoding="async" /></picture></div><div class="welcome-shade"></div></div>
        <div class="welcome-brand"><FacetMark class="welcome-brand-icon" /><span>lumen</span></div>
        <div class="welcome-story-copy">
          <p class="welcome-eyebrow">Made for the message</p>
          <h2>Your message.<br /> <span>In its best light.</span></h2>
          <p class="welcome-introduction">Bring your screens, sound and scripture together. Make space for what matters.</p>
          <div class="welcome-capabilities"><span><PanelsTopLeft :size="14" aria-hidden="true"/>Projection</span><span><Radio :size="14" aria-hidden="true"/>Streaming</span><span><BookOpen :size="14" aria-hidden="true"/>Scripture</span></div>
        </div>
      </aside>
      <div class="welcome-entry">
        <nav v-if="showSteps" class="welcome-steps" aria-label="Setup progress"><ol><li v-for="(label,index) in ['Account','Workspace','Studio']" :key="label" :class="{ current:stage===index+1, done:stage>index+1 }" :aria-current="stage===index+1 ? 'step' : undefined"><span class="welcome-step-number"><Check v-if="stage>index+1" :size="12" aria-hidden="true"/><template v-else>{{ index+1 }}</template></span><span>{{ label }}</span></li></ol></nav>
        <div class="welcome-main">
          <section ref="panel" class="welcome-card" :class="{ 'welcome-card--loading': step==='loading' }" :aria-busy="busy || step==='loading' && !access.error">
            <template v-if="step==='loading'">
              <div class="welcome-loading-symbol" aria-hidden="true"><LoaderCircle v-if="!access.error" class="welcome-loading-ring welcome-spin" :size="72" :stroke-width="1"/><FacetMark /></div>
              <div role="status"><h1>Getting your station ready.</h1><p>Checking activation and available updates.</p></div>
              <Notice v-if="access.error" class="welcome-error" :message="access.error" />
              <button v-if="access.error" type="button" class="welcome-primary" @click="access.load">Try again <ArrowRight :size="17" aria-hidden="true"/></button>
            </template>
            <template v-else-if="step==='account' && mode==='verify'">
              <button class="welcome-link welcome-back" type="button" :disabled="busy" @click="chooseMode('signup')"><ArrowLeft :size="15" aria-hidden="true"/>Back to account</button>
              <span class="welcome-feature-icon"><MailCheck :size="28" aria-hidden="true"/></span><p class="welcome-eyebrow">Almost there</p>
              <h1>Check your inbox.</h1><p>Enter the confirmation code sent to <strong class="welcome-email">{{ email }}</strong></p>
              <form @submit.prevent="confirmEmail"><div class="welcome-field"><label for="welcome-confirm-code">Verification code</label><input id="welcome-confirm-code" v-model="code" class="welcome-code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{8}" minlength="8" maxlength="8" placeholder="00000000" required :disabled="busy"/></div><button class="welcome-primary" type="submit" :disabled="busy">{{ busy ? 'Confirming…' : 'Confirm email' }}<ArrowRight :size="17" aria-hidden="true"/></button></form>
              <button class="welcome-secondary welcome-resend" type="button" :disabled="busy || resendSeconds>0" @click="resendConfirmation">{{ resendSeconds>0 ? `Resend email in ${resendSeconds}s` : 'Resend confirmation email' }}</button>
              <p class="welcome-footnote">Wrong address? <button type="button" class="welcome-link" :disabled="busy" @click="chooseMode('signup')">Change email</button></p>
            </template>
            <template v-else-if="step==='account' && ['recover','reset','recovered'].includes(mode)">
              <button v-if="mode!=='recovered'" class="welcome-link welcome-back" type="button" :disabled="busy" @click="chooseMode('signin')"><ArrowLeft :size="15" aria-hidden="true"/>Back to sign in</button>
              <span class="welcome-feature-icon"><Check v-if="mode==='recovered'" :size="28" aria-hidden="true"/><MailCheck v-else :size="28" aria-hidden="true"/></span>
              <p class="welcome-eyebrow">{{ mode==='recovered' ? 'You’re all set' : 'Account recovery' }}</p>
              <template v-if="mode==='recovered'"><h1>Password updated.</h1><p>Sign in with your new password. Your workspace and everything you’ve created are right where you left them.</p><button class="welcome-primary" type="button" @click="chooseMode('signin')">Back to sign in <ArrowRight :size="17" aria-hidden="true"/></button></template>
              <template v-else-if="mode==='recover'"><h1>Let’s get you back in.</h1><p>Enter your account email. We’ll send a code so you can choose a new password here in Lumen.</p><form @submit.prevent="requestRecovery"><div class="welcome-field"><label for="welcome-recovery-email">Email address</label><input id="welcome-recovery-email" v-model="email" :readonly="!!account" type="email" autocomplete="username" maxlength="254" placeholder="you@yourchurch.org" required :disabled="busy"/></div><button class="welcome-primary" type="submit" :disabled="busy">{{ busy ? 'Sending…' : 'Send recovery code' }}<ArrowRight :size="17" aria-hidden="true"/></button></form><p class="welcome-footnote">Your notes, scenes and media stay safe.</p></template>
              <template v-else><h1>A fresh start.</h1><p>If an account exists for <strong>{{ email }}</strong>, a recovery code is on its way. Check your inbox and spam folder. If nothing comes, there may be no account with this email yet.</p><form @submit.prevent="resetPassword"><div class="welcome-field"><label for="welcome-recovery-code">Recovery code</label><input id="welcome-recovery-code" :readonly="recoveryVerified" v-model="code" class="welcome-code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{8}" minlength="8" maxlength="8" placeholder="00000000" required :disabled="busy"/><p v-if="recoveryVerified" class="welcome-password-hint is-met" role="status"><Check :size="13" aria-hidden="true"/>Code verified. Choose your new password.</p></div><div class="welcome-field"><label for="welcome-new-password">New password</label><div class="welcome-password"><input id="welcome-new-password" v-model="password" :type="showPassword?'text':'password'" autocomplete="new-password" minlength="8" maxlength="256" placeholder="At least 8 characters" required :disabled="busy"/><button class="welcome-password-toggle" type="button" :aria-label="showPassword?'Hide password':'Show password'" :aria-pressed="showPassword" :disabled="busy" @click="showPassword=!showPassword"><EyeOff v-if="showPassword" :size="17" aria-hidden="true"/><Eye v-else :size="17" aria-hidden="true"/></button></div></div><button class="welcome-primary" type="submit" :disabled="busy">{{ busy ? 'Updating…' : 'Reset password' }}<ArrowRight :size="17" aria-hidden="true"/></button></form><button class="welcome-secondary welcome-resend" type="button" :disabled="busy || resendSeconds>0" @click="requestRecovery">{{ resendSeconds>0 ? `Resend code in ${resendSeconds}s` : 'Send a new code' }}</button><p class="welcome-footnote">Wrong address? <button type="button" class="welcome-link" :disabled="busy" @click="chooseMode('recover')">Change email</button></p></template>
            </template>
            <template v-else-if="step==='account' && mode==='accounts'">
              <h1>Who’s using Lumen?</h1><p>Choose your account to sign in.</p>
              <AccountPicker @current="chooseMode('signin')" />
            </template>
            <template v-else-if="step==='account'">
              <nav class="welcome-account-switch" aria-label="Account access"><button type="button" :aria-pressed="mode==='signup'" :disabled="busy" @click="chooseMode('signup')">Create account</button><button type="button" :aria-pressed="mode==='signin'" :disabled="busy" @click="chooseMode('signin')">Sign in</button></nav>
              <template v-if="mode==='signup' && account && !again">
                <WelcomeIcon :icon="ShieldCheck"/><h1>{{ spaces.available.value ? 'Add another account?' : 'This station has an account.' }}</h1>
                <p><strong>{{ account.email }}</strong> uses Lumen here. Its notes, scenes and media stay with that account.</p>
                <template v-if="spaces.available.value"><p>A new account gets a space of its own on this computer. You can switch between them any time.</p><button class="welcome-primary" type="button" :disabled="busy || spaces.reopening.value" @click="run(() => spaces.create('signup'))">{{ spaces.reopening.value ? 'Opening Lumen again…' : 'Create another account' }}<ArrowRight v-if="!spaces.reopening.value" :size="17" aria-hidden="true"/></button></template>
                <button v-else class="welcome-primary" type="button" @click="chooseMode('signin')">Back to sign in <ArrowRight :size="17" aria-hidden="true"/></button>
                <p class="welcome-footnote">Was this account deleted? <button type="button" class="welcome-link" :disabled="busy" @click="email=account.email;again=true">Create it again with the same email</button> and everything here comes back.</p>
              </template>
              <template v-else>
                <WorkspaceBadge v-if="mode==='signin'" class="welcome-workspace"/><h1>{{ mode==='signup' ? 'Create your account.' : 'Welcome back.' }}</h1>
                <p>{{ mode==='signup' ? 'A home for your church’s creativity. Start free and build your workspace next.' : offlineUnlock ? 'Sign in to unlock this station. Your saved offline access is ready.' : 'Sign in and pick up where your service left off.' }}</p>
                <form @submit.prevent="authenticate">
                  <div class="welcome-field"><label for="welcome-email">Email address</label><input id="welcome-email" v-model="email" :readonly="!!account" placeholder="you@yourchurch.org" type="email" autocomplete="username" maxlength="254" required :disabled="busy"/></div>
                  <div class="welcome-field"><div class="welcome-label-row"><label for="welcome-password">Password</label><button v-if="mode==='signin'" type="button" class="welcome-link" :disabled="busy" @click="chooseMode('recover')">Forgot password?</button></div><div class="welcome-password"><input id="welcome-password" v-model="password" :type="showPassword?'text':'password'" :autocomplete="mode==='signup'?'new-password':'current-password'" minlength="8" maxlength="256" :placeholder="mode==='signup'?'Create a password':'Enter your password'" :aria-describedby="mode==='signup'?'welcome-password-hint':undefined" required :disabled="busy"/><button class="welcome-password-toggle" type="button" :aria-label="showPassword?'Hide password':'Show password'" :aria-pressed="showPassword" :disabled="busy" @click="showPassword=!showPassword"><EyeOff v-if="showPassword" :size="17" aria-hidden="true"/><Eye v-else :size="17" aria-hidden="true"/></button></div><p v-if="mode==='signup'" id="welcome-password-hint" class="welcome-password-hint" :class="{ 'is-met': password.length>=8 }"><Check v-if="password.length>=8" :size="13" aria-hidden="true"/><Circle v-else :size="13" aria-hidden="true"/>At least 8 characters</p></div>
                  <button class="welcome-primary" :disabled="busy" type="submit"><LoaderCircle v-if="busy" :size="17" class="welcome-spin" aria-hidden="true"/><span>{{ busy ? 'Please wait…' : mode==='signup' ? 'Create free account' : 'Sign in to Lumen' }}</span><ArrowRight v-if="!busy" :size="17" aria-hidden="true"/></button>
                </form>
                <p v-if="mode==='signup'" class="welcome-free"><Check :size="14" aria-hidden="true"/>Start on Lumen Free. No card needed.</p>
                <p v-if="mode==='signup' && trialNote" class="welcome-footnote" data-testid="welcome-trial">{{ trialNote }}</p>
                <p v-if="mode==='signin' && spaces.available.value && (account || spaces.accounts.value.length)" class="welcome-footnote">{{ account ? 'Not you?' : 'Already use Lumen on this computer?' }} <button type="button" class="welcome-link" :disabled="busy || spaces.reopening.value" @click="anotherAccount">{{ spaces.accounts.value.length > (account ? 1 : 0) ? 'Choose another account' : 'Use another account' }}</button></p>
                <p class="welcome-footnote">{{ mode==='signup' ? 'One account for your church. Pro is there when you need it.' : 'Your notes, scenes and media stay on this computer.' }}</p>
                <p v-if="mode==='signup'" class="welcome-legal" data-testid="welcome-legal">By creating an account, you agree to the <a :href="LUMEN_TERMS_URL">Terms of Use</a> and <a :href="LUMEN_PRIVACY_URL">Privacy Policy</a>.</p>
                <p v-if="state?.released" class="welcome-muted">This computer was released. Sign in online with your account to activate it again.</p>
                <p v-if="state?.issue" class="welcome-muted">{{ state.issue }}</p>
              </template>
            </template>
            <template v-else-if="step==='workspace'">
              <span class="welcome-feature-icon"><Monitor :size="28" aria-hidden="true"/></span><p class="welcome-eyebrow">Your church workspace</p><h1>Make yourself at home.</h1><p>Give your workspace a name. You can change these details later in Settings.</p>
              <form @submit.prevent="run(() => access.action('workspace', { name, location }))"><div class="welcome-field"><label for="welcome-church">Church or ministry name</label><input id="welcome-church" v-model="name" maxlength="80" placeholder="e.g. Grace Community Church" autocomplete="organization" required :disabled="busy"/></div><div class="welcome-field"><label for="welcome-location">Location <small>· Optional</small></label><input id="welcome-location" v-model="location" maxlength="120" placeholder="City or campus" :disabled="busy"/></div><button class="welcome-primary" type="submit" :disabled="busy"><LoaderCircle v-if="busy" :size="17" class="welcome-spin" aria-hidden="true"/>Create workspace <ArrowRight v-if="!busy" :size="17" aria-hidden="true"/></button></form>
              <p class="welcome-free"><Check :size="14" aria-hidden="true"/>Lumen Free · Your core production tools included</p>
            </template>
            <template v-else-if="step==='approval'">
              <WelcomeIcon :icon="ShieldCheck"/><p class="welcome-eyebrow">{{ state?.workspace?.license_status==='approved' ? 'Ready when you are' : 'Workspace access' }}</p><h1>{{ state?.otherComputer ? 'Your workspace is in use.' : state?.workspace?.license_status==='approved' ? 'Your next service starts here.' : 'Your workspace is saved.' }}</h1><p>{{ state?.workspace?.license_status==='approved' ? 'Activate Lumen on this computer and step into your studio.' : 'This workspace needs an access review. Contact Lumen to continue.' }}</p>
              <p v-if="state?.otherComputer" class="welcome-muted">Active on <strong>{{ state.otherComputer }}</strong>. Open Settings → Account &amp; billing there and choose <strong>Sign out &amp; release this computer</strong>. Then try again here.</p>
              <dl class="welcome-summary"><div><dt>Workspace</dt><dd>{{ state?.workspace?.name }}</dd></div><div><dt>Account</dt><dd>{{ account?.email }}</dd></div><div><dt>Production computer</dt><dd>This computer</dd></div></dl>
              <button class="welcome-primary" :disabled="busy" @click="run(() => access.action('activate'))"><LoaderCircle v-if="busy" class="welcome-spin" :size="17" aria-hidden="true"/>{{ state?.workspace?.license_status==='approved' ? 'Activate this computer' : 'Check approval & activate' }}<ArrowRight v-if="!busy" :size="17" aria-hidden="true"/></button><p class="welcome-footnote">After activation, keep presenting offline for up to 30 days.</p>
            </template>
            <template v-else-if="step==='ready'">
              <WelcomeIcon :icon="Check"/><p class="welcome-eyebrow">Welcome to Lumen</p><h1>Your studio is ready.</h1><p><strong>{{ state?.workspace?.name }}</strong> is activated on this computer. Bring your next service to life.</p><div class="welcome-offline-summary"><WifiOff :size="19" aria-hidden="true"/><div><strong>Offline access is ready</strong><p>Available through {{ offlineDate }}.<br />Lumen renews this allowance when you open it online.</p></div></div><button class="welcome-primary" :disabled="busy" @click="enter"><LoaderCircle v-if="busy" class="welcome-spin" :size="17" aria-hidden="true"/>Open Studio <ArrowRight v-if="!busy" :size="17" aria-hidden="true"/></button><p class="welcome-footnote">Your content stays on this computer.</p>
            </template>
            <template v-else-if="step==='update'">
              <span class="welcome-feature-icon"><Download :size="28" aria-hidden="true"/></span><p class="welcome-eyebrow">Update required</p><h1>A newer Lumen is ready.</h1><p>Install version {{ state?.update?.release.version }} before starting this session. Your workspace, media and settings stay in place.</p><div class="welcome-update-notes"><strong>What’s changed</strong><p>{{ state?.update?.release.notes || 'This release includes required reliability and compatibility improvements.' }}</p></div><a class="welcome-primary" :href="state?.update?.release.download_url" target="_blank" rel="noopener noreferrer">Download update <Download :size="17" aria-hidden="true"/></a><p class="welcome-footnote">Download the installer, quit Lumen and install the new version. Then reopen the app.</p><ReleaseChecksum v-if="state?.update" :release="state.update.release"/>
            </template>
            <Notice v-if="error" class="welcome-error" :message="error" /><p v-if="notice" class="welcome-notice" role="status">{{ notice }}</p>
          </section>
        </div>
        <footer class="welcome-footer"><span><ShieldCheck :size="14" aria-hidden="true"/>Your workspace. Your content.</span><span class="welcome-build">Lumen {{ state?.version }} <EarlyAccessBadge/></span></footer>
      </div>
    </div>
  </main>
</template>
