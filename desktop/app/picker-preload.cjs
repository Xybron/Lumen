'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lumenPicker', {
  sources: () => ipcRenderer.invoke('lumen:picker:sources'),
  choose: (id, audio) => ipcRenderer.invoke('lumen:picker:choose', { id, audio }),
  settings: () => ipcRenderer.invoke('lumen:picker:settings'),
  cancel: () => ipcRenderer.send('lumen:picker:cancel'),
});
