import { createApp } from 'vue';
import RemoteApp from './RemoteApp.vue';
import { createRemoteClient } from './lib/client';

createApp(RemoteApp, { client: createRemoteClient() }).mount('#app');
