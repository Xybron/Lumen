import { createApp, type App } from 'vue';
import RemoteApp from '../RemoteApp.vue';
import { cases } from './cases';
import { createFake, type Fake } from './fake-client';
import { trouble } from './measure';

// To look at the screens without a station: `?case=approval`, or any other name in cases.ts. In the console `show('held')`
// starts over with another one, `fake` changes anything else, and `trouble()` measures the page.
declare global { interface Window { fake: Fake; show(name: string): Promise<void>; trouble: typeof trouble } }
const fake = window.fake = createFake();
let app: App | undefined;
function open(name: string) {
  if (!(name in cases)) throw new Error(`There is no case called ${name}`);
  cases[name](fake); app = createApp(RemoteApp, { client: fake.client }); app.mount('#app'); fake.drawn.play();
}
window.show = async name => {
  // What was open leaves the history a moment later, and that must not reach the next one.
  const travels = history.state?.lumen > 1 ? new Promise(done => addEventListener('popstate', done, { once: true })) : null;
  app?.unmount(); await travels; sessionStorage.clear(); localStorage.clear(); open(name);
};
window.trouble = trouble;
open(new URLSearchParams(location.search).get('case') ?? 'every');
