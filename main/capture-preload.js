'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('captureApi', {
  onInit: fn => ipcRenderer.on('capture:init', (_, data) => fn(data)),
  save: (dataUrl, copyOnly, annotate) => ipcRenderer.invoke('capture:finish', { dataUrl, copyOnly: !!copyOnly, annotate: !!annotate }),
  cancel: () => ipcRenderer.send('capture:cancel')
});
