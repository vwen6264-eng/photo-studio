'use strict';
const $ = id => document.getElementById(id);
chrome.storage.local.get(['targetVault', 'targetFolder'], stored => {
  $('folder').value = stored.targetFolder || '';
  chrome.runtime.sendMessage({ type: 'ps-vaults' }, res => {
    if (res?.ok && Array.isArray(res.data)) {
      $('dot').classList.add('ok');
      $('st').textContent = '已连接';
      $('vault').innerHTML = res.data.map(v => `<option value="${v.id}"${v.id === stored.targetVault ? ' selected' : ''}>${v.name}</option>`).join('');
      if (!stored.targetVault && res.data[0]) chrome.storage.local.set({ targetVault: res.data[0].id });
    } else {
      $('st').textContent = '未启动客户端';
      $('vault').innerHTML = '<option value="">请先打开 Photo Studio</option>';
    }
  });
});
$('vault').onchange = () => chrome.storage.local.set({ targetVault: $('vault').value });
$('folder').oninput = () => chrome.storage.local.set({ targetFolder: $('folder').value.trim() });

async function sendToActiveTab(type) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) chrome.tabs.sendMessage(tab.id, { type }).catch(() => {});
  window.close();
}
$('btnRegion').onclick = () => sendToActiveTab('ps-start-region');
$('btnBatch').onclick = () => sendToActiveTab('ps-toggle-batch');
