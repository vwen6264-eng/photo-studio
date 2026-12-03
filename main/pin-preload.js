'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pinApi', {
  getBounds: () => ipcRenderer.invoke('pin:bounds'),
  setBounds: bounds => ipcRenderer.send('pin:resize', bounds)
});
