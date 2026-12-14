'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('shelfApi', {
  expand: tall => ipcRenderer.send('shelf:expand', !!tall),
  collapse: () => ipcRenderer.send('shelf:collapse'),
  setPinned: pinned => ipcRenderer.send('shelf:pin', !!pinned),
  focusMain: assetId => ipcRenderer.invoke('shelf:focusMain', assetId || ''),
  getState: () => ipcRenderer.invoke('shelf:state'),
  setTarget: (vaultId, folder) => ipcRenderer.invoke('shelf:setTarget', vaultId, folder),
  setShortcut: accel => ipcRenderer.invoke('capture:setShortcut', accel),
  captureArea: () => ipcRenderer.invoke('capture:start', 'area'),
  captureFullscreen: () => ipcRenderer.invoke('capture:start', 'fullscreen'),
  listWindows: () => ipcRenderer.invoke('capture:listWindows'),
  captureWindow: sourceId => ipcRenderer.invoke('capture:window', sourceId),
  pasteClipboard: () => ipcRenderer.invoke('shelf:paste'),
  uploadFiles: () => ipcRenderer.invoke('shelf:upload'),
  collectUrl: url => ipcRenderer.invoke('shelf:collectUrl', url),
  importDrop: filePaths => ipcRenderer.invoke('shelf:importDrop', filePaths),
  trash: (vaultId, rel) => ipcRenderer.invoke('shelf:trash', vaultId, rel),
  startDrag: (vaultId, rels) => ipcRenderer.send('fs:startDrag', vaultId, rels),
  getPathForFile: file => {
    try { return webUtils.getPathForFile(file); } catch { return file?.path || ''; }
  },
  onRefresh: fn => ipcRenderer.on('shelf:refresh', () => fn())
});
