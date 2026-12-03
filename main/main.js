'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, protocol, shell, ipcMain, dialog, nativeImage, clipboard } = require('electron');
const { VaultRegistry } = require('./libraries');
const { scanVault, inside } = require('./core/scan');
const { VaultStore } = require('./core/store');
const { runIncrementalIndex } = require('./core/indexer');
const { watchVault } = require('./core/watch');
const { startMcpHttpServer } = require('./core/mcp');

const RENDERER_DIR = path.join(__dirname, '..', 'renderer');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp',
  '.gif': 'image/gif', '.bmp': 'image/bmp',
  '.pdf': 'application/pdf', '.ai': 'application/pdf'
};

protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true }
}]);

let registry, mcpServer;
const windowVault = new Map();     // webContents.id -> vaultId
const vaultCache = new Map();      // vaultId -> { records, store, stopWatch, stopIndex }

function getVaultRuntime(vaultId) {
  const vault = registry.get(vaultId);
  if (!vault) throw new Error('素材库不存在');
  let rt = vaultCache.get(vault.id);
  if (!rt || rt.vault.root !== vault.root || rt.vault.profile.allowDelete !== vault.profile.allowDelete) {
    rt?.stopWatch?.();
    rt?.stopIndex?.();
    const store = new VaultStore(vault);
    const records = scanVault(vault);
    rt = { vault, store, records, stopWatch: null, stopIndex: null };
    rt.stopWatch = watchVault(vault, () => {
      rt.records = scanVault(vault);
      for (const win of BrowserWindow.getAllWindows()) {
        if (windowVault.get(win.webContents.id) === vault.id) {
          win.webContents.send('files:updated');
        }
      }
      startIndexing(rt);
    });
    vaultCache.set(vault.id, rt);
    startIndexing(rt);
  }
  return rt;
}

function startIndexing(rt) {
  rt.stopIndex?.();
  rt.stopIndex = runIncrementalIndex(
    rt.store,
    rt.records,
    (done, total) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (windowVault.get(win.webContents.id) === rt.vault.id) {
          win.webContents.send('index:progress', { done, total });
        }
      }
    },
    updated => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (windowVault.get(win.webContents.id) === rt.vault.id) {
          win.webContents.send('index:progress', { done: 0, total: 0, updated });
        }
      }
    }
  );
}

function rescanRuntime(rt) {
  rt.records = scanVault(rt.vault);
  startIndexing(rt);
  return rt.records;
}

function jsonRes(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
}

function fileRes(filePath, downloadName) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return new Response('未找到文件', { status: 404 });
  }
  const headers = { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream' };
  if (downloadName) {
    headers['Content-Disposition'] = "attachment; filename*=UTF-8''" + encodeURIComponent(downloadName);
  }
  return new Response(fs.createReadStream(filePath), { status: 200, headers });
}

async function handleAppProtocol(req) {
  try {
    const url = new URL(req.url);
    const host = url.hostname; // 'ui' or vaultId
    const p = decodeURIComponent(url.pathname);

    if (host === 'ui') {
      const target = inside(RENDERER_DIR, p === '/' ? 'index.html' : p.slice(1));
      return fileRes(target);
    }

    const rt = getVaultRuntime(host);
    const { vault, store } = rt;

    if (req.method === 'GET' && p === '/api/bootstrap') {
      const records = rescanRuntime(rt);
      const saved = store.readTags();
      const assets = records.map(r => ({ ...r, ...saved[r.id], preview: store.hasPreview(r.hash) }));
      const catalog = store.readJsonRel(vault.profile.primaryFacet?.catalogFile) || {};
      const aliases = store.readJsonRel(vault.profile.aliasesFile) || { roles: {}, series: {} };
      const visual = store.readVisualIndex();
      return jsonRes({ vault, assets, catalog, aliases, visual });
    }

    if (req.method === 'GET' && p === '/api/assets') {
      const records = rescanRuntime(rt);
      const saved = store.readTags();
      return jsonRes(records.map(r => ({ ...r, ...saved[r.id], preview: store.hasPreview(r.hash) })));
    }

    if (req.method === 'GET' && p === '/api/visual-index') {
      return jsonRes(store.readVisualIndex());
    }

    if (req.method === 'POST' && p === '/api/tags') {
      const data = await req.json();
      const known = new Set(rt.records.map(r => r.id));
      if (!Array.isArray(data.ids) || !data.ids.length || data.ids.some(id => !known.has(id))) {
        return jsonRes({ error: '素材不存在' }, 400);
      }
      const patch = { updatedAt: new Date().toISOString() };
      for (const k of ['character', 'note']) {
        if (k in data) {
          if (typeof data[k] !== 'string' || data[k].length > 5000) return jsonRes({ error: '内容无效' }, 400);
          patch[k] = data[k];
        }
      }
      if ('tags' in data) patch.tags = data.tags.map(t => String(t).trim()).filter(Boolean);
      if ('boards' in data) patch.boards = data.boards.map(t => String(t).trim()).filter(Boolean);
      if ('favorite' in data) patch.favorite = !!data.favorite;
      if ('rating' in data && Number.isInteger(data.rating) && data.rating >= 0 && data.rating <= 5) patch.rating = data.rating;
      const saved = store.readTags();
      for (const id of data.ids) saved[id] = { ...saved[id], ...patch };
      store.writeTags(saved);
      return jsonRes({ ok: true });
    }

    if (req.method === 'POST' && p === '/api/tags/batch') {
      const data = await req.json();
      const known = new Set(rt.records.map(r => r.id));
      if (!Array.isArray(data.ids) || !data.ids.length || data.ids.some(id => !known.has(id))) {
        return jsonRes({ error: '素材不存在' }, 400);
      }
      const add = (data.add || []).map(t => String(t).trim()).filter(Boolean);
      const remove = new Set((data.remove || []).map(t => String(t).trim()).filter(Boolean));
      const addBoards = (data.addBoards || []).map(t => String(t).trim()).filter(Boolean);
      const removeBoards = new Set((data.removeBoards || []).map(t => String(t).trim()).filter(Boolean));
      const saved = store.readTags();
      const now = new Date().toISOString();
      for (const id of data.ids) {
        const cur = { ...saved[id], updatedAt: now };
        if (add.length || remove.size) cur.tags = [...new Set([...(cur.tags || []).filter(t => !remove.has(t)), ...add])];
        if (addBoards.length || removeBoards.size) cur.boards = [...new Set([...(cur.boards || []).filter(t => !removeBoards.has(t)), ...addBoards])];
        if ('favorite' in data) cur.favorite = !!data.favorite;
        if ('rating' in data && Number.isInteger(data.rating) && data.rating >= 0 && data.rating <= 5) cur.rating = data.rating;
        saved[id] = cur;
      }
      store.writeTags(saved);
      return jsonRes({ ok: true, count: data.ids.length });
    }

    if (req.method === 'POST' && p === '/api/tags/restore') {
      const data = await req.json();
      const known = new Set(rt.records.map(r => r.id));
      const saved = store.readTags();
      let count = 0;
      for (const [id, val] of Object.entries(data.items || {})) {
        if (!known.has(id)) continue;
        if (val == null) delete saved[id];
        else saved[id] = val;
        count++;
      }
      store.writeTags(saved);
      return jsonRes({ ok: true, count });
    }

    if (req.method === 'GET' && p === '/asset') {
      const id = url.searchParams.get('id');
      const file = inside(vault.root, id);
      return fileRes(file, url.searchParams.has('download') ? path.basename(file) : null);
    }

    if (req.method === 'GET' && p.startsWith('/previews/')) {
      const file = inside(store.previewsDir, p.slice(10));
      return fileRes(file);
    }

    return new Response('Not Found', { status: 404 });
  } catch (err) {
    return new Response(err.message || '请求错误', { status: 400 });
  }
}

function createWindow(vaultId) {
  const bounds = registry.state.bounds || { width: 1440, height: 900 };
  const win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    minWidth: 960,
    minHeight: 620,
    title: 'Photo Studio',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#f5f5f5', symbolColor: '#5c5c5c', height: 48 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  const activeId = vaultId || registry.state.lastId;
  if (activeId) windowVault.set(win.webContents.id, activeId);
  win.loadURL('app://ui/index.html');

  win.on('close', () => {
    if (!win.isMinimized() && !win.isMaximized()) {
      registry.setBounds(win.getBounds());
    }
    windowVault.delete(win.webContents.id);
  });
  return win;
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock && !process.env.PHOTO_STUDIO_TEST) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    registry = new VaultRegistry(app.getPath('userData'));
    protocol.handle('app', handleAppProtocol);
    mcpServer = startMcpHttpServer({
      registry,
      getRuntime: getVaultRuntime,
      notifyUpdated: vaultId => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (windowVault.get(win.webContents.id) === vaultId) {
            win.webContents.send('files:updated');
          }
        }
      }
    });
    ipcMain.handle('mcp:info', () => ({
      ...mcpServer.getStatus(),
      stdioPath: path.join(__dirname, '..', 'mcp-server.cjs')
    }));

    // IPC：多素材库（Obsidian 模式）
    ipcMain.handle('vault:list', () => registry.list());
    ipcMain.handle('vault:active', e => {
      const id = windowVault.get(e.sender.id) || registry.state.lastId;
      return id ? registry.get(id) : null;
    });
    ipcMain.handle('vault:switch', (e, id) => {
      const v = registry.setLast(id);
      if (v) windowVault.set(e.sender.id, v.id);
      return v;
    });
    ipcMain.handle('vault:openFolder', async e => {
      const win = BrowserWindow.fromWebContents(e.sender);
      const res = await dialog.showOpenDialog(win, {
        title: '选择本地素材文件夹（作为独立素材库打开）',
        properties: ['openDirectory']
      });
      if (res.canceled || !res.filePaths[0]) return null;
      const v = registry.openFolder(res.filePaths[0]);
      windowVault.set(e.sender.id, v.id);
      return v;
    });
    ipcMain.handle('vault:update', (_, id, patch) => {
      const v = registry.updateVault(id, patch);
      if (v) vaultCache.delete(id);
      return v;
    });
    ipcMain.handle('vault:remove', (_, id) => {
      const rt = vaultCache.get(id);
      rt?.stopWatch?.(); rt?.stopIndex?.();
      vaultCache.delete(id);
      registry.remove(id);
      return registry.list();
    });
    ipcMain.handle('vault:newWindow', (_, id) => {
      createWindow(id);
      return true;
    });

    // IPC：原生文件操作
    ipcMain.handle('fs:reveal', (_, vaultId, rel) => {
      const rt = getVaultRuntime(vaultId);
      const file = inside(rt.vault.root, rel);
      if (!fs.existsSync(file)) throw new Error('原文件已不存在');
      shell.showItemInFolder(file);
      return '已在资源管理器中定位原文件';
    });
    ipcMain.handle('fs:openPath', async (_, vaultId, rel) => {
      const rt = getVaultRuntime(vaultId);
      const file = inside(rt.vault.root, rel);
      if (!fs.existsSync(file)) throw new Error('原文件已不存在');
      const err = await shell.openPath(file);
      if (err) throw new Error(err);
      return true;
    });
    ipcMain.handle('fs:trash', async (_, vaultId, rels) => {
      const rt = getVaultRuntime(vaultId);
      if (!rt.vault.profile.allowDelete) throw new Error('当前素材库已开启原图保护，禁止删除（可在库设置中开启）');
      const map = new Map(rt.records.map(r => [r.id, r]));
      const saved = rt.store.readTags();
      let count = 0;
      for (const rel of rels) {
        const rec = map.get(rel);
        if (!rec) continue;
        const file = inside(rt.vault.root, rel);
        if (fs.existsSync(file)) await shell.trashItem(file);
        delete saved[rel];
        const prev = rt.store.previewFile(rec.hash);
        if (fs.existsSync(prev)) try { fs.unlinkSync(prev); } catch {}
        count++;
      }
      rt.store.writeTags(saved);
      rescanRuntime(rt);
      return { ok: true, count };
    });
    ipcMain.handle('fs:import', (_, vaultId, filePaths, targetFolder) => {
      const rt = getVaultRuntime(vaultId);
      const imported = rt.store.importFiles(filePaths || [], targetFolder || '');
      rescanRuntime(rt);
      return { ok: true, count: imported.length, files: imported };
    });
    ipcMain.on('fs:startDrag', (e, vaultId, rels) => {
      try {
        const rt = getVaultRuntime(vaultId);
        const files = (rels || []).map(r => inside(rt.vault.root, r)).filter(f => fs.existsSync(f));
        if (!files.length) return;
        const first = rt.records.find(r => r.id === rels[0]);
        let iconPath = path.join(__dirname, '..', 'build', 'icon.png');
        if (first) {
          const p = first.image ? files[0] : (rt.store.hasPreview(first.hash) ? rt.store.previewFile(first.hash) : iconPath);
          if (fs.existsSync(p)) iconPath = p;
        }
        const icon = nativeImage.createFromPath(iconPath).resize({ width: 64, height: 64 });
        e.sender.startDrag({ files, file: files[0], icon });
      } catch {}
    });
    ipcMain.on('ui:theme', (e, theme) => {
      const win = BrowserWindow.fromWebContents(e.sender);
      if (!win || !win.setTitleBarOverlay) return;
      win.setTitleBarOverlay(theme === 'dark'
        ? { color: '#0f0f0f', symbolColor: '#9e9e9e', height: 48 }
        : { color: '#f5f5f5', symbolColor: '#5c5c5c', height: 48 });
    });
    ipcMain.handle('fs:copyImage', (_, vaultId, rel) => {
      const rt = getVaultRuntime(vaultId);
      const rec = rt.records.find(r => r.id === rel);
      const src = rec?.image ? inside(rt.vault.root, rel) : (rec && rt.store.hasPreview(rec.hash) ? rt.store.previewFile(rec.hash) : null);
      if (!src || !fs.existsSync(src)) throw new Error('该素材暂无可复制的图片预览');
      const img = nativeImage.createFromPath(src);
      if (img.isEmpty()) throw new Error('无法解码图片');
      clipboard.writeImage(img);
      return true;
    });
    ipcMain.handle('ui:pinWindow', (_, { url, title }) => {
      const pin = new BrowserWindow({
        width: 420, height: 420, minWidth: 140, minHeight: 140,
        frame: false, transparent: true, hasShadow: false, resizable: true, alwaysOnTop: true,
        backgroundColor: '#00000000',
        title: title || '参考浮窗',
        icon: path.join(__dirname, '..', 'build', 'icon.ico'),
        webPreferences: { preload: path.join(__dirname, 'pin-preload.js'), contextIsolation: true, nodeIntegration: false }
      });
      pin.setAlwaysOnTop(true, 'floating');
      pin.loadURL(`app://ui/pin.html?src=${encodeURIComponent(url)}&title=${encodeURIComponent(title || '')}`);
      return true;
    });
    ipcMain.on('pin:resize', (e, bounds) => {
      const win = BrowserWindow.fromWebContents(e.sender);
      if (!win) return;
      win.setBounds({
        x: Math.round(bounds.x), y: Math.round(bounds.y),
        width: Math.max(140, Math.round(bounds.width)),
        height: Math.max(140, Math.round(bounds.height))
      });
    });
    ipcMain.handle('pin:bounds', e => {
      const win = BrowserWindow.fromWebContents(e.sender);
      return win ? win.getBounds() : null;
    });

    createWindow();
  });

  app.on('window-all-closed', () => {
    mcpServer?.close();
    for (const rt of vaultCache.values()) { rt.stopWatch?.(); rt.stopIndex?.(); }
    app.quit();
  });
}
