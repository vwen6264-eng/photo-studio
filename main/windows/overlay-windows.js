'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow, ipcMain, dialog, nativeImage, clipboard, globalShortcut, desktopCapturer, screen, shell } = require('electron');
const { inside } = require('../core/scan');
const { uiUrl, vaultAssetUrl, vaultPreviewUrl } = require('../core/urls');

function registerOverlayWindows({ registry, getVaultRuntime, rescanRuntime, notifyVaultWindows, windowVault, createWindow, saveDataUrlToVault, baseDir }) {
  let shelfWin = null;
  let captureWin = null;
  const __dirname = baseDir;

  // ---------- v2.1：顶部吸附搁板（Windows Notch Shelf） & 全局截图（默认 Ctrl+A） ----------
  let shelfTargetVault = registry.state.shelfVault || registry.state.lastId || '';
  let shelfTargetFolder = registry.state.shelfFolder || '';
  let shelfPinned = false;
  let screenshotShortcut = registry.state.screenshotShortcut || 'CommandOrControl+A';

  function getShelfBounds(expanded, tall = false) {
    const wa = screen.getPrimaryDisplay().bounds;
    const w = expanded ? Math.min(1280, Math.max(920, Math.round(wa.width * 0.72))) : 168;
    const h = expanded ? (tall ? 420 : 362) : 11;
    return { x: Math.round(wa.x + (wa.width - w) / 2), y: wa.y, width: w, height: h };
  }

  function createShelfWindow() {
    if (shelfWin && !shelfWin.isDestroyed()) return shelfWin;
    const b = getShelfBounds(false);
    shelfWin = new BrowserWindow({
      ...b,
      frame: false, transparent: true, hasShadow: false, resizable: false, movable: false,
      alwaysOnTop: true, skipTaskbar: true, focusable: true, show: false,
      backgroundColor: '#00000000',
      webPreferences: { preload: path.join(__dirname, 'shelf-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
    });
    shelfWin.setAlwaysOnTop(true, 'screen-saver');
    shelfWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    shelfWin.loadURL('app://ui/shelf.html');
    shelfWin.once('ready-to-show', () => {
      if (!process.env.PHOTO_STUDIO_TEST) shelfWin.showInactive();
    });
    shelfWin.on('closed', () => { shelfWin = null; });
    return shelfWin;
  }

  function getTargetVaultId() {
    const v = registry.get(shelfTargetVault) || registry.get(registry.state.lastId) || registry.list()[0];
    return v ? v.id : '';
  }

  ipcMain.on('shelf:expand', (_, tall) => {
    if (!shelfWin || shelfWin.isDestroyed()) return;
    shelfWin.setBounds(getShelfBounds(true, !!tall), false);
  });
  ipcMain.on('shelf:collapse', () => {
    if (!shelfWin || shelfWin.isDestroyed() || shelfPinned) return;
    shelfWin.setBounds(getShelfBounds(false), false);
  });
  ipcMain.on('shelf:pin', (_, p) => { shelfPinned = !!p; });
  ipcMain.handle('shelf:toggle', () => {
    const w = createShelfWindow();
    if (w.isVisible()) w.hide();
    else { w.setBounds(getShelfBounds(true), false); w.show(); }
    return w.isVisible();
  });
  ipcMain.handle('shelf:state', () => {
    const vaults = registry.list().map(v => ({ id: v.id, name: v.name }));
    const vid = getTargetVaultId();
    let recent = [], folders = [];
    if (vid) {
      try {
        const rt = getVaultRuntime(vid);
        const fset = new Set();
        for (const r of rt.records) if (r.character && r.character !== '未分组') fset.add(r.character);
        folders = [...fset].slice(0, 40);
        const list = shelfTargetFolder
          ? rt.records.filter(r => r.character === shelfTargetFolder)
          : rt.records;
        recent = [...list].sort((a, b) => (b.mtime || 0) - (a.mtime || 0)).slice(0, 24).map(r => ({
          id: r.id, name: r.name, ext: r.ext,
          thumb: r.image ? `app://${vid}/asset?id=${encodeURIComponent(r.id)}`
            : (rt.store.hasPreview(r.hash) ? `app://${vid}/previews/${r.hash}.jpg` : '')
        }));
      } catch {}
    }
    return { vaults, targetVault: vid, targetFolder: shelfTargetFolder, folders, recent, shortcut: screenshotShortcut };
  });
  ipcMain.handle('shelf:setTarget', (_, vid, folder) => {
    shelfTargetVault = vid || '';
    shelfTargetFolder = (folder || '').trim();
    registry.state.shelfVault = shelfTargetVault;
    registry.state.shelfFolder = shelfTargetFolder;
    registry.save();
    return true;
  });
  ipcMain.handle('shelf:focusMain', (_, assetId) => {
    const mainWins = BrowserWindow.getAllWindows().filter(w => w !== shelfWin && w !== captureWin && windowVault.has(w.webContents.id));
    let win = mainWins[0];
    if (!win) win = createWindow(getTargetVaultId());
    if (win.isMinimized()) win.restore();
    win.show(); win.focus();
    if (assetId) win.webContents.send('asset:focus', assetId);
    return true;
  });
  ipcMain.handle('shelf:paste', async () => {
    const vid = getTargetVaultId();
    const img = clipboard.readImage();
    if (!img.isEmpty()) {
      const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
      const r = saveBufferToVault(vid, img.toPNG(), `粘贴_${stamp}.png`, shelfTargetFolder);
      return { ok: true, msg: `已粘贴图片到「${r.vaultName}」：${r.name}` };
    }
    const txt = (clipboard.readText() || '').trim();
    if (/^https?:\/\//i.test(txt)) {
      const resp = await fetch(txt, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!resp.ok) throw new Error('下载剪贴板链接失败');
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (!ct.startsWith('image/')) throw new Error('剪贴板链接不是图片直链');
      const ext = ct.includes('png') ? '.png' : ct.includes('webp') ? '.webp' : '.jpg';
      const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
      const r = saveBufferToVault(vid, Buffer.from(await resp.arrayBuffer()), `链接_${stamp}${ext}`, shelfTargetFolder, { sourceUrl: txt });
      return { ok: true, msg: `已采集链接到「${r.vaultName}」：${r.name}` };
    }
    throw new Error('剪贴板中没有图片或图片链接');
  });
  ipcMain.handle('shelf:collectUrl', async (_, rawUrl) => {
    const u = String(rawUrl || '').trim();
    if (!/^https?:\/\//i.test(u)) throw new Error('请输入有效的 http/https 链接');
    const resp = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    const ext = ct.includes('png') ? '.png' : ct.includes('webp') ? '.webp' : ct.includes('gif') ? '.gif' : '.jpg';
    const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
    return saveBufferToVault(getTargetVaultId(), Buffer.from(await resp.arrayBuffer()), `链接_${stamp}${ext}`, shelfTargetFolder, { sourceUrl: u });
  });
  ipcMain.handle('shelf:upload', async () => {
    const res = await dialog.showOpenDialog({
      title: '选择要收集到 Photo Studio 的文件',
      properties: ['openFile', 'multiSelections']
    });
    if (res.canceled || !res.filePaths.length) return { ok: true, count: 0 };
    const vid = getTargetVaultId();
    const rt = getVaultRuntime(vid);
    const imported = rt.store.importFiles(res.filePaths, shelfTargetFolder);
    rescanRuntime(rt);
    notifyVaultWindows(vid);
    return { ok: true, count: imported.length, vaultName: rt.vault.name };
  });
  ipcMain.handle('shelf:importDrop', (_, filePaths) => {
    const vid = getTargetVaultId();
    const rt = getVaultRuntime(vid);
    const imported = rt.store.importFiles(filePaths || [], shelfTargetFolder);
    rescanRuntime(rt);
    notifyVaultWindows(vid);
    return { ok: true, count: imported.length, vaultName: rt.vault.name };
  });
  ipcMain.handle('shelf:trash', async (_, vaultId, rel) => {
    const vid = vaultId || getTargetVaultId();
    const rt = getVaultRuntime(vid);
    const rec = rt.records.find(r => r.id === rel);
    const file = inside(rt.vault.root, rel);
    if (fs.existsSync(file)) await shell.trashItem(file);
    const saved = rt.store.readTags();
    delete saved[rel];
    rt.store.writeTags(saved);
    if (rec) {
      const prev = rt.store.previewFile(rec.hash);
      if (fs.existsSync(prev)) try { fs.unlinkSync(prev); } catch {}
    }
    rescanRuntime(rt);
    notifyVaultWindows(vid);
    return { ok: true };
  });

  async function startAreaCapture() {
    if (captureWin && !captureWin.isDestroyed()) return false;
    const disp = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const sf = disp.scaleFactor || 1;
    const physW = Math.round(disp.bounds.width * sf);
    const physH = Math.round(disp.bounds.height * sf);
    if (shelfWin && !shelfWin.isDestroyed()) shelfWin.setBounds(getShelfBounds(false), false);
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: physW, height: physH } });
    const src = sources.find(s => String(s.display_id) === String(disp.id)) || sources[0];
    if (!src) throw new Error('未能捕获屏幕画面');
    const dataUrl = src.thumbnail.toDataURL();
    captureWin = new BrowserWindow({
      x: disp.bounds.x, y: disp.bounds.y, width: disp.bounds.width, height: disp.bounds.height,
      frame: false, transparent: false, resizable: false, movable: false, fullscreenable: false,
      alwaysOnTop: true, skipTaskbar: true,
      webPreferences: { preload: path.join(__dirname, 'capture-preload.js'), contextIsolation: true, nodeIntegration: false }
    });
    captureWin.setAlwaysOnTop(true, 'screen-saver');
    captureWin.loadURL('app://ui/capture.html');
    captureWin.webContents.once('did-finish-load', () => {
      captureWin?.webContents.send('capture:init', { dataUrl, width: physW, height: physH });
      captureWin?.focus();
    });
    captureWin.on('closed', () => { captureWin = null; });
    return true;
  }

  ipcMain.handle('capture:start', async (_, mode = 'area') => {
    if (mode === 'fullscreen') {
      const disp = screen.getPrimaryDisplay();
      const sf = disp.scaleFactor || 1;
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(disp.bounds.width * sf), height: Math.round(disp.bounds.height * sf) } });
      if (!sources[0]) throw new Error('未能获取全屏画面');
      const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
      return saveBufferToVault(getTargetVaultId(), sources[0].thumbnail.toPNG(), `全屏截图_${stamp}.png`, shelfTargetFolder);
    }
    return startAreaCapture();
  });
  ipcMain.handle('capture:listWindows', async () => {
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 160, height: 100 } });
    return sources.filter(s => s.name && !s.name.includes('Photo Studio 顶部搁板')).map(s => ({ id: s.id, name: s.name }));
  });
  ipcMain.handle('capture:window', async (_, sourceId) => {
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 1920, height: 1200 } });
    const s = sources.find(x => x.id === sourceId);
    if (!s) throw new Error('窗口已关闭');
    const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
    return saveBufferToVault(getTargetVaultId(), s.thumbnail.toPNG(), `窗口截图_${stamp}.png`, shelfTargetFolder);
  });
  ipcMain.handle('capture:finish', (_, { dataUrl, copyOnly, annotate }) => {
    if (captureWin && !captureWin.isDestroyed()) captureWin.close();
    if (!dataUrl) return { ok: false };
    const img = nativeImage.createFromDataURL(String(dataUrl));
    clipboard.writeImage(img);
    if (copyOnly) return { ok: true, copied: true };
    const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
    const saved = saveBufferToVault(getTargetVaultId(), img.toPNG(), `截图_${stamp}.png`, shelfTargetFolder);
    if (annotate && saved?.ok) {
      const mainWins = BrowserWindow.getAllWindows().filter(w => w !== shelfWin && w !== captureWin && windowVault.has(w.webContents.id));
      const win = mainWins[0] || createWindow(saved.vaultId);
      if (win.isMinimized()) win.restore();
      win.show(); win.focus();
      win.webContents.send('asset:annotate', saved.id);
    }
    return saved;
  });
  ipcMain.on('capture:cancel', () => {
    if (captureWin && !captureWin.isDestroyed()) captureWin.close();
  });

  function registerScreenshotShortcut(accel) {
    globalShortcut.unregisterAll();
    screenshotShortcut = accel || 'CommandOrControl+A';
    registry.state.screenshotShortcut = screenshotShortcut;
    registry.save();
    if (process.env.PHOTO_STUDIO_TEST || screenshotShortcut === 'off') return { ok: true, shortcut: screenshotShortcut };
    try {
      const ok = globalShortcut.register(screenshotShortcut, () => { startAreaCapture().catch(() => {}); });
      return { ok, shortcut: screenshotShortcut, error: ok ? '' : `快捷键 ${screenshotShortcut} 已被其他软件占用` };
    } catch (e) {
      return { ok: false, shortcut: screenshotShortcut, error: e.message };
    }
  }
  function stopDropBridge() {
    if (dropBridgeProc) { try { dropBridgeProc.kill(); } catch {} dropBridgeProc = null; }
  }
  ipcMain.handle('mb:dropBridge', (e, active) => {
    if (!active || process.env.PHOTO_STUDIO_TEST) { stopDropBridge(); return false; }
    if (dropBridgeProc) return true;
    const exe = resolveUnpacked('native/ps-drop-bridge.exe');
    if (!fs.existsSync(exe)) return false;
    const win = BrowserWindow.fromWebContents(e.sender);
    const b = win ? win.getBounds() : null;
    const args = b ? [String(Math.max(12, b.x + 260)), String(Math.max(12, b.y + b.height - 96))] : [];
    const proc = spawn(exe, args, { windowsHide: false, stdio: ['ignore', 'pipe', 'ignore'] });
    dropBridgeProc = proc;
    let buf = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', chunk => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.ok && msg.path && fs.existsSync(msg.path)) {
            const ext = path.extname(msg.path).slice(1).toLowerCase().replace('jpg', 'jpeg') || 'png';
            const dataUrl = `data:image/${ext};base64,` + fs.readFileSync(msg.path).toString('base64');
            for (const w of BrowserWindow.getAllWindows()) {
              if (w !== shelfWin && w !== captureWin && !w.isDestroyed()) {
                w.webContents.send('mb:nativeDrop', { dataUrl, localPath: msg.path, name: path.basename(msg.path) });
              }
            }
          }
        } catch {}
      }
    });
    proc.on('exit', () => { if (dropBridgeProc === proc) dropBridgeProc = null; });
    return true;
  });
  ipcMain.handle('capture:getShortcut', () => screenshotShortcut);
  ipcMain.handle('capture:setShortcut', (_, accel) => registerScreenshotShortcut(accel));

  return {
    createShelfWindow,
    registerScreenshotShortcut: () => registerScreenshotShortcut(screenshotShortcut),
    getShelfWin: () => shelfWin,
    getCaptureWin: () => captureWin,
    destroyAll: () => {
      if (shelfWin && !shelfWin.isDestroyed()) shelfWin.destroy();
      if (captureWin && !captureWin.isDestroyed()) captureWin.destroy();
    }
  };
}

module.exports = { registerOverlayWindows };
