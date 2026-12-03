'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('studio', {
  isDesktop: true,
  platform: process.platform,
  // 素材库管理（Obsidian 式多库切换）
  listVaults: () => ipcRenderer.invoke('vault:list'),
  getActiveVault: () => ipcRenderer.invoke('vault:active'),
  switchVault: id => ipcRenderer.invoke('vault:switch', id),
  openFolderVault: () => ipcRenderer.invoke('vault:openFolder'),
  updateVault: (id, patch) => ipcRenderer.invoke('vault:update', id, patch),
  removeVault: id => ipcRenderer.invoke('vault:remove', id),
  openNewWindow: id => ipcRenderer.invoke('vault:newWindow', id),
  // 原生文件能力
  reveal: (vaultId, rel) => ipcRenderer.invoke('fs:reveal', vaultId, rel),
  openPath: (vaultId, rel) => ipcRenderer.invoke('fs:openPath', vaultId, rel),
  trash: (vaultId, rels) => ipcRenderer.invoke('fs:trash', vaultId, rels),
  importFiles: (vaultId, filePaths, targetFolder) => ipcRenderer.invoke('fs:import', vaultId, filePaths, targetFolder),
  startDrag: (vaultId, rels) => ipcRenderer.send('fs:startDrag', vaultId, rels),
  copyImage: (vaultId, rel) => ipcRenderer.invoke('fs:copyImage', vaultId, rel),
  pinWindow: payload => ipcRenderer.invoke('ui:pinWindow', payload),
  getMcpInfo: () => ipcRenderer.invoke('mcp:info'),
  getPathForFile: file => {
    try { return webUtils.getPathForFile(file); } catch { return file?.path || ''; }
  },
  // 主题同步标题栏按钮颜色
  setThemeOverlay: theme => ipcRenderer.send('ui:theme', theme),
  // 事件订阅
  onVaultChanged: fn => ipcRenderer.on('vault:changed', (_, data) => fn(data)),
  onIndexProgress: fn => ipcRenderer.on('index:progress', (_, data) => fn(data)),
  onFilesUpdated: fn => ipcRenderer.on('files:updated', () => fn())
});
