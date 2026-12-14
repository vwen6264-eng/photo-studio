'use strict';
const API = 'http://127.0.0.1:41590';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'ps-save-image',
      title: '保存到 Photo Studio 素材库',
      contexts: ['image']
    });
    chrome.contextMenus.create({
      id: 'ps-region-capture',
      title: '区域截图保存到 Photo Studio (Ctrl+A)',
      contexts: ['page', 'image']
    });
  });
});

async function rememberFolder(folder) {
  const f = (folder || '').trim();
  if (!f) return;
  const { recentFolders = [] } = await chrome.storage.local.get(['recentFolders']);
  const next = [f, ...recentFolders.filter(x => x !== f)].slice(0, 6);
  await chrome.storage.local.set({ recentFolders: next });
}

async function collectToStudio(payload) {
  const { targetVault = '', targetFolder = '' } = await chrome.storage.local.get(['targetVault', 'targetFolder']);
  const folder = payload.folder !== undefined ? payload.folder : targetFolder;
  const res = await fetch(`${API}/v1/collect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      vault: payload.vault || targetVault,
      folder,
      imageUrl: payload.imageUrl || '',
      dataUrl: payload.dataUrl || '',
      sourceUrl: payload.sourceUrl || '',
      title: payload.title || '',
      note: payload.note || ''
    })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '保存失败');
  if (folder) await rememberFolder(folder);
  return data;
}

async function collectBatchToStudio(payload) {
  const { targetVault = '', targetFolder = '' } = await chrome.storage.local.get(['targetVault', 'targetFolder']);
  const folder = payload.folder !== undefined ? payload.folder : targetFolder;
  const res = await fetch(`${API}/v1/collect/batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      vault: payload.vault || targetVault,
      folder,
      sourceUrl: payload.sourceUrl || '',
      items: payload.items || []
    })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '批量保存失败');
  if (folder) await rememberFolder(folder);
  return data;
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'ps-region-capture' && tab?.id) {
    chrome.tabs.sendMessage(tab.id, { type: 'ps-start-region' }).catch(() => {});
    return;
  }
  if (info.menuItemId !== 'ps-save-image' || !info.srcUrl) return;
  try {
    const r = await collectToStudio({ imageUrl: info.srcUrl, sourceUrl: tab?.url || '', title: tab?.title || '' });
    if (tab?.id) chrome.tabs.sendMessage(tab.id, { type: 'ps-toast', text: `已保存至「${r.vault}」：${r.name}` }).catch(() => {});
  } catch (err) {
    if (tab?.id) chrome.tabs.sendMessage(tab.id, { type: 'ps-toast', text: `保存失败（请先启动 Photo Studio）：${err.message}`, error: true }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'ps-collect') {
    collectToStudio(msg.payload)
      .then(data => sendResponse({ ok: true, data }))
      .catch(err => sendResponse({ ok: false, error: err.message }));
    return true;
  }
  if (msg.type === 'ps-collect-batch') {
    collectBatchToStudio(msg.payload)
      .then(data => sendResponse({ ok: true, data }))
      .catch(err => sendResponse({ ok: false, error: err.message }));
    return true;
  }
  if (msg.type === 'ps-vaults') {
    fetch(`${API}/v1/vaults`)
      .then(r => r.json())
      .then(data => sendResponse({ ok: true, data }))
      .catch(err => sendResponse({ ok: false, error: err.message }));
    return true;
  }
  if (msg.type === 'ps-folders') {
    chrome.storage.local.get(['targetVault', 'recentFolders'], async stored => {
      try {
        const r = await fetch(`${API}/v1/folders?vault=${encodeURIComponent(stored.targetVault || '')}`);
        const data = await r.json();
        const remote = (data.folders || []).map(f => f.name);
        const merged = [...new Set([...(stored.recentFolders || []), ...remote])].slice(0, 6);
        sendResponse({ ok: true, vaultName: data.vaultName || '', folders: merged });
      } catch (err) {
        sendResponse({ ok: false, folders: stored.recentFolders || [], error: err.message });
      }
    });
    return true;
  }
  if (msg.type === 'ps-capture-tab') {
    chrome.tabs.captureVisibleTab(sender.tab?.windowId, { format: 'png' }, dataUrl => {
      if (chrome.runtime.lastError || !dataUrl) {
        sendResponse({ ok: false, error: chrome.runtime.lastError?.message || '截图失败' });
      } else {
        sendResponse({ ok: true, dataUrl });
      }
    });
    return true;
  }
});
