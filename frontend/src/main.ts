import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { router } from './router';
import { installStationFetchErrors } from './lib/station-fetch';
import './styles/main.css';

// Before anything talks to the station: never show a bare "Failed to fetch".
installStationFetchErrors();
const app = createApp(App);
app.use(createPinia());
app.use(router);
app.mount('#app');
