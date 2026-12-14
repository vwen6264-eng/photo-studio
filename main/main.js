'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { app, BrowserWindow, protocol, shell, ipcMain, dialog, nativeImage, clipboard, globalShortcut, desktopCapturer, screen, safeStorage } = require('electron');
const { VaultRegistry } = require('./libraries');
const { scanVault, inside } = require('./core/scan');
const { VaultStore } = require('./core/store');
const { runIncrementalIndex } = require('./core/indexer');
const { watchVault } = require('./core/watch');
const { startMcpHttpServer } = require('./core/mcp');
const { CanvasAgentManager } = require('./core/agent');
const { registerDocStudioIpc } = require('./core/doc-studio');
const { registerOverlayWindows } = require('./windows/overlay-windows');

const RENDERER_DIR = path.join(__dirname, '..', 'renderer');
const NODE_MODULES_DIR = path.join(__dirname, '..', 'node_modules');
const VENDOR_ALLOWED = new Set(['pdf-lib', 'pdfjs-dist']);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp',
  '.gif': 'image/gif', '.bmp': 'image/bmp',
  '.pdf': 'application/pdf', '.ai': 'application/pdf',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};

protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true }
}]);

let registry, mcpServer, agentManager = null, overlayApi = null, dropBridgeProc = null;
const windowVault = new Map();     // webContents.id -> vaultId
const vaultCache = new Map();      // vaultId -> { records, store, stopWatch, stopIndex }

function notifyVaultWindows(vaultId) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (windowVault.get(win.webContents.id) === vaultId) win.webContents.send('files:updated');
  }
  const sw = overlayApi?.getShelfWin?.(); if (sw && !sw.isDestroyed()) sw.webContents.send('shelf:refresh');
}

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
      if (p.startsWith('/vault-file/')) {
        const rest = p.slice('/vault-file/'.length);
        const slash = rest.indexOf('/');
        if (slash > 0) {
          const vid = rest.slice(0, slash);
          const relPath = rest.slice(slash + 1);
          const rt = getVaultRuntime(vid);
          return fileRes(inside(rt.vault.root, relPath));
        }
      }
      const target = inside(RENDERER_DIR, p === '/' ? 'index.html' : p.slice(1));
      return fileRes(target);
    }

    if (host === 'vendor') {
      const rel = p.replace(/^\/+/, '');
      const pkg = rel.split('/')[0];
      if (!VENDOR_ALLOWED.has(pkg)) return new Response('禁止访问', { status: 403 });
      const target = inside(NODE_MODULES_DIR, rel);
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
      const ocrFile = path.join(store.dataDir, 'ocr-index.json');
      const ocr = fs.existsSync(ocrFile) ? (() => { try { return JSON.parse(fs.readFileSync(ocrFile, 'utf8')); } catch { return {}; } })() : {};
      return jsonRes({ vault, assets, catalog, aliases, visual, ocr });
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
      for (const k of ['character', 'note', 'sourceUrl']) {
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
      const name = p.slice(10);
      const file = inside(store.previewsDir, name);
      if (fs.existsSync(file)) return fileRes(file);
      // 毫秒级按需为 HTML 提取首张内嵌图作为缩略图（仅读前 512KB，147MB 大文件也 <3ms）
      const hash = name.replace(/\.jpg$/i, '');
      const rec = rt.records.find(r => r.hash === hash);
      if (rec && (rec.ext === 'html' || rec.ext === 'htm')) {
        try {
          const src = inside(vault.root, rec.id);
          const fd = fs.openSync(src, 'r');
          const buf = Buffer.alloc(524288);
          const n = fs.readSync(fd, buf, 0, buf.length, 0);
          fs.closeSync(fd);
          const head = buf.slice(0, n).toString('utf8');
          const m = head.match(/data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]{200,})/i);
          if (m) {
            fs.mkdirSync(store.previewsDir, { recursive: true });
            fs.writeFileSync(file, Buffer.from(m[2], 'base64'));
            return fileRes(file);
          }
        } catch {}
      }
      return fileRes(file);
    }

    if (req.method === 'GET' && p.startsWith('/ai-output/')) {
      const outDir = path.join(store.dataDir, 'ai-outputs');
      const file = inside(outDir, p.slice(11));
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

function resolveUnpacked(rel) {
  const p = path.join(__dirname, '..', rel);
  return p.includes('app.asar') ? p.replace('app.asar', 'app.asar.unpacked') : p;
}

function runPythonAi(args) {
  return new Promise((resolve, reject) => {
    const script = resolveUnpacked('ai/engine.py');
    const p = spawn('python', [script, ...args], { windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', d => out += d);
    p.stderr.on('data', d => err += d);
    p.once('error', reject);
    p.once('close', code => {
      try {
        const last = out.trim().split('\n').pop() || '{}';
        const parsed = JSON.parse(last);
        if (code === 0 && parsed.ok !== false) resolve(parsed);
        else reject(new Error(parsed.error || err.trim() || `AI 引擎退出码 ${code}`));
      } catch {
        reject(new Error(err.trim() || out.trim() || `AI 引擎执行失败 (${code})`));
      }
    });
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock && !process.env.PHOTO_STUDIO_TEST) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const mainWin = BrowserWindow.getAllWindows().find(w => w !== overlayApi?.getShelfWin?.() && w !== overlayApi?.getCaptureWin?.() && !w.isDestroyed());
    if (mainWin) {
      if (mainWin.isMinimized()) mainWin.restore();
      if (!mainWin.isVisible()) mainWin.show();
      mainWin.focus();
    } else if (app.isReady()) {
      createWindow();
    }
  });

  app.whenReady().then(() => {
    registry = new VaultRegistry(app.getPath('userData'));
    protocol.handle('app', handleAppProtocol);
    mcpServer = startMcpHttpServer({
      registry,
      getRuntime: getVaultRuntime,
      allowWrite: registry.state.mcpAllowWrite !== false,
      notifyUpdated: vaultId => notifyVaultWindows(vaultId),
      rescanAndNotify: vaultId => {
        const rt = getVaultRuntime(vaultId);
        rescanRuntime(rt);
        notifyVaultWindows(vaultId);
      }
    });
    ipcMain.handle('mcp:info', () => ({
      ...mcpServer.getStatus(),
      stdioPath: resolveUnpacked('mcp-server.cjs'),
      extensionDir: resolveUnpacked('extension')
    }));
    ipcMain.handle('mcp:setPerms', (_, patch) => {
      const p = mcpServer.setPermissions(patch);
      registry.state.mcpAllowWrite = p.allowWrite;
      registry.save();
      return p;
    });
    ipcMain.handle('ui:openExtDir', () => {
      const dir = resolveUnpacked('extension');
      shell.openPath(dir);
      return dir;
    });
    ipcMain.handle('ui:openExternal', (_, url) => {
      if (/^https?:\/\//i.test(url || '')) shell.openExternal(url);
      return true;
    });

    async function runSingleMediaTool(rt, rel, tool, opts = {}) {
      const rec = rt.records.find(r => r.id === rel);
      const src = rec?.image ? inside(rt.vault.root, rel) : (rec && rt.store.hasPreview(rec.hash) ? rt.store.previewFile(rec.hash) : null);
      if (!src || !fs.existsSync(src)) throw new Error('该素材暂无可处理的图片源');
      const dir = path.dirname(inside(rt.vault.root, rel));
      const origExt = path.extname(src).toLowerCase() || '.png';
      const base = path.basename(rel, path.extname(rel));
      let extOut = origExt, suffix = '_' + tool, args = [];
      if (tool === 'rembg') {
        extOut = '.png'; suffix = '_nobg'; args = ['rembg', src, ''];
      } else if (tool === 'trim') {
        extOut = '.png'; suffix = '_trim'; args = ['trim', src, ''];
      } else if (tool === 'compress' || tool === 'convert') {
        const fmt = opts.format || (tool === 'compress' ? 'same' : 'webp');
        extOut = fmt === 'same' ? origExt : '.' + (fmt === 'jpeg' ? 'jpg' : fmt);
        suffix = tool === 'compress' && fmt === 'same' ? '_min' : '_' + fmt;
        args = ['compress', src, '', fmt, String(opts.quality || 82)];
      } else if (tool === 'resize') {
        extOut = origExt;
        const mode = opts.mode || 'longside';
        const val = String(opts.value || (mode === 'percent' ? 50 : 1200));
        suffix = mode === 'percent' ? `_${val}pct` : `_${val}px`;
        args = ['resize', src, '', mode, val];
      } else if (tool === 'transform') {
        extOut = origExt; suffix = '_edit';
        args = ['transform', src, '', JSON.stringify({
          crop: opts.crop || null,
          rotate: opts.rotate || 0,
          flipH: !!opts.flipH,
          flipV: !!opts.flipV
        })];
      } else {
        throw new Error('未知图片工具: ' + tool);
      }
      let dst = path.join(dir, base + suffix + extOut), k = 1;
      while (fs.existsSync(dst)) dst = path.join(dir, `${base}${suffix}_${k++}${extOut}`);
      args[2] = dst;
      const res = await runPythonAi(args);
      const finalDst = res?.dst || dst;
      return { ok: true, id: path.relative(rt.vault.root, finalDst).replaceAll('\\', '/'), name: path.basename(finalDst), size: res?.size || 0 };
    }

    // 本地 AI 推理 & 无损媒体工具 IPC
    ipcMain.handle('ai:status', () => runPythonAi(['status']).catch(e => ({ ok: false, error: e.message })));
    ipcMain.handle('ai:tool', async (_, vaultId, rel, tool, opts = {}) => {
      const rt = getVaultRuntime(vaultId);
      const out = await runSingleMediaTool(rt, rel, tool, opts);
      rescanRuntime(rt);
      notifyVaultWindows(vaultId);
      return out;
    });
    ipcMain.handle('ai:toolBatch', async (_, vaultId, rels, tool, opts = {}) => {
      const rt = getVaultRuntime(vaultId);
      const results = [];
      for (const rel of (rels || [])) {
        try { results.push(await runSingleMediaTool(rt, rel, tool, opts)); } catch {}
      }
      if (!results.length) throw new Error('未能处理任何选中素材');
      rescanRuntime(rt);
      notifyVaultWindows(vaultId);
      return { ok: true, count: results.length, items: results };
    });
    ipcMain.handle('ai:ocrFile', (_, vaultId, rel) => {
      const rt = getVaultRuntime(vaultId);
      const rec = rt.records.find(r => r.id === rel);
      const src = rec?.image ? inside(rt.vault.root, rel) : (rec && rt.store.hasPreview(rec.hash) ? rt.store.previewFile(rec.hash) : null);
      if (!src) throw new Error('无预览图可识别');
      return runPythonAi(['ocr-file', src]);
    });
    ipcMain.handle('ai:ocrIndex', (_, vaultId, limit = 150) => {
      const rt = getVaultRuntime(vaultId);
      return runPythonAi(['ocr-index', rt.vault.root, rt.vault.profile.dataDir || '.photo-studio', String(limit)]);
    });
    ipcMain.handle('ai:clipIndex', (_, vaultId, limit = 250) => {
      const rt = getVaultRuntime(vaultId);
      return runPythonAi(['clip-index', rt.vault.root, rt.vault.profile.dataDir || '.photo-studio', String(limit)]);
    });
    ipcMain.handle('ai:clipSearch', (_, vaultId, query) => {
      const rt = getVaultRuntime(vaultId);
      return runPythonAi(['clip-search', rt.vault.root, rt.vault.profile.dataDir || '.photo-studio', query, '100']);
    });
    ipcMain.handle('ai:imageSearch', (_, vaultId, filePath, mode = 'auto') => {
      const rt = getVaultRuntime(vaultId);
      return runPythonAi(['image-search', rt.vault.root, rt.vault.profile.dataDir || '.photo-studio', filePath, '80', mode || 'auto']);
    });
    ipcMain.handle('ai:imageSearchAsset', (_, vaultId, rel, mode = 'auto') => {
      const rt = getVaultRuntime(vaultId);
      const rec = rt.records.find(r => r.id === rel);
      const src = rec?.image ? inside(rt.vault.root, rel) : (rec && rt.store.hasPreview(rec.hash) ? rt.store.previewFile(rec.hash) : null);
      if (!src || !fs.existsSync(src)) throw new Error('该素材暂无可检索的图片源');
      return runPythonAi(['image-search', rt.vault.root, rt.vault.profile.dataDir || '.photo-studio', src, '80', mode || 'auto']);
    });
    ipcMain.handle('fs:savePngDataUrl', async (e, dataUrl, defaultName) => {
      const win = BrowserWindow.fromWebContents(e.sender);
      const res = await dialog.showSaveDialog(win, {
        title: '导出高清图片',
        defaultPath: defaultName || 'PhotoStudio-导出.png',
        filters: [{ name: 'PNG 图片', extensions: ['png'] }]
      });
      if (res.canceled || !res.filePath) return null;
      const b64 = String(dataUrl).replace(/^data:image\/\w+;base64,/, '');
      fs.writeFileSync(res.filePath, Buffer.from(b64, 'base64'));
      return res.filePath;
    });
    function saveBufferToVault(vaultId, buf, fileName, folder = '', meta = {}) {
      const list = registry.list();
      const v = registry.get(vaultId) || registry.get(registry.state.lastId) || list[0];
      if (!v) throw new Error('未找到可用素材库');
      const rt = getVaultRuntime(v.id);
      const tmpFile = path.join(os.tmpdir(), fileName);
      fs.writeFileSync(tmpFile, buf);
      const imported = rt.store.importFiles([tmpFile], (folder || '').trim());
      try { fs.unlinkSync(tmpFile); } catch {}
      if (!imported.length) throw new Error('导入失败');
      const rel = imported[0];
      if (meta.note || meta.sourceUrl) {
        const saved = rt.store.readTags();
        saved[rel] = { ...(saved[rel] || {}), ...meta, updatedAt: new Date().toISOString() };
        rt.store.writeTags(saved);
      }
      rescanRuntime(rt);
      notifyVaultWindows(v.id);
      return { ok: true, vaultId: v.id, vaultName: v.name, id: rel, name: path.basename(rel) };
    }
    ipcMain.handle('fs:saveImageToVault', (_, vaultId, dataUrl, name, folder) => {
      const b64 = String(dataUrl).replace(/^data:image\/\w+;base64,/, '');
      const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
      const fname = (name || `拼贴_${stamp}.png`).replace(/[\\/:*?"<>|]/g, '_');
      return saveBufferToVault(vaultId, Buffer.from(b64, 'base64'), fname, folder || '');
    });
    ipcMain.handle('fs:copyDataUrlImage', (_, dataUrl) => {
      const img = nativeImage.createFromDataURL(String(dataUrl));
      if (img.isEmpty()) throw new Error('图片解码失败');
      clipboard.writeImage(img);
      return true;
    });
    ipcMain.handle('fs:pasteToVault', (_, vaultId, folder = '') => {
      const img = clipboard.readImage();
      if (img.isEmpty()) return { ok: false, empty: true };
      const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
      return saveBufferToVault(vaultId, img.toPNG(), `粘贴_${stamp}.png`, folder || '');
    });
    ipcMain.handle('fs:readImageFile', (_, p) => {
      let fp = String(p || '');
      if (fp.startsWith('file:')) { try { fp = require('node:url').fileURLToPath(fp); } catch { return null; } }
      if (!/\.(png|jpe?g|webp|gif|bmp)$/i.test(fp) || !fs.existsSync(fp)) return null;
      const img = nativeImage.createFromPath(fp);
      if (!img.isEmpty()) { const s = img.getSize(); return { dataUrl: img.toDataURL(), width: s.width, height: s.height, name: path.basename(fp) }; }
      const ext = path.extname(fp).slice(1).toLowerCase().replace('jpg', 'jpeg');
      return { dataUrl: `data:image/${ext};base64,` + fs.readFileSync(fp).toString('base64'), width: 0, height: 0, name: path.basename(fp) };
    });
    ipcMain.handle('ui:readClipboard', () => {
      const img = clipboard.readImage();
      if (!img.isEmpty()) {
        const sz = img.getSize();
        return { type: 'image', dataUrl: img.toDataURL(), width: sz.width, height: sz.height };
      }
      const text = (clipboard.readText() || '').trim();
      if (text) return { type: 'text', text };
      return { type: 'empty' };
    });
    ipcMain.handle('ai:rembgDataUrl', async (_, dataUrl) => {
      const b64 = String(dataUrl || '').replace(/^data:image\/\w+;base64,/, '');
      if (!b64) throw new Error('缺少图片数据');
      const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const src = path.join(os.tmpdir(), `ps_rembg_in_${stamp}.png`);
      const dst = path.join(os.tmpdir(), `ps_rembg_out_${stamp}.png`);
      fs.writeFileSync(src, Buffer.from(b64, 'base64'));
      try {
        await runPythonAi(['rembg', src, dst]);
        const outB64 = fs.readFileSync(dst).toString('base64');
        return { ok: true, dataUrl: 'data:image/png;base64,' + outB64 };
      } finally {
        try { fs.unlinkSync(src); } catch {}
        try { fs.unlinkSync(dst); } catch {}
      }
    });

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
        let icon = nativeImage.createFromPath(iconPath);
        if (icon.isEmpty()) icon = nativeImage.createFromPath(path.join(__dirname, '..', 'build', 'icon.png'));
        icon = icon.resize({ width: 64, height: 64 });
        e.sender.startDrag({ files, file: files[0], icon });
      } catch {}
    });
    ipcMain.on('fs:startDragFile', (e, payload = {}) => {
      try {
        let file = payload.localPath && fs.existsSync(payload.localPath) ? payload.localPath : '';
        if (!file && payload.dataUrl && String(payload.dataUrl).startsWith('data:image/')) {
          const b64 = String(payload.dataUrl).replace(/^data:image\/\w+;base64,/, '');
          const safeName = String(payload.name || `画布图片_${Date.now()}.png`).replace(/[\\/:*?"<>|]/g, '_');
          const fname = /\.(png|jpe?g|webp)$/i.test(safeName) ? safeName : safeName + '.png';
          file = path.join(os.tmpdir(), fname);
          fs.writeFileSync(file, Buffer.from(b64, 'base64'));
        }
        if (!file || !fs.existsSync(file)) return;
        let icon = nativeImage.createFromPath(file);
        if (icon.isEmpty()) icon = nativeImage.createFromPath(path.join(__dirname, '..', 'build', 'icon.png'));
        icon = icon.resize({ width: 64, height: 64 });
        e.sender.startDrag({ files: [file], file, icon });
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

    const overlays = overlayApi = registerOverlayWindows({
      registry, getVaultRuntime, rescanRuntime, notifyVaultWindows, windowVault, createWindow, saveDataUrlToVault,
      baseDir: __dirname
    });
    const createShelfWindow = overlays.createShelfWindow;
    const registerScreenshotShortcut = overlays.registerScreenshotShortcut;
    const getShelfWin = overlays.getShelfWin;
    const getCaptureWin = overlays.getCaptureWin;

    // ---------- v2.3：情绪画布 AI 改图执行器（Antigravity ACP / Codex CLI） ----------
    function getActiveVaultIdForAgent() {
      const focused = BrowserWindow.getFocusedWindow();
      if (focused && windowVault.has(focused.webContents.id)) return windowVault.get(focused.webContents.id);
      return registry.state.lastId || registry.list()[0]?.id || '';
    }
    agentManager = new CanvasAgentManager({
      userDataDir: app.getPath('userData'),
      safeStorage,
      getVaultId: getActiveVaultIdForAgent,
      getOutputDir: () => {
        const vid = getActiveVaultIdForAgent();
        if (vid) {
          try { return path.join(getVaultRuntime(vid).store.dataDir, 'ai-outputs'); } catch {}
        }
        return path.join(app.getPath('userData'), 'ai-outputs');
      }
    });
    const broadcastAgent = (channel, payload) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (win !== shelfWin && win !== captureWin && !win.isDestroyed()) {
          win.webContents.send(channel, payload);
        }
      }
    };
    agentManager.on('change', () => broadcastAgent('agent:state', agentManager.view()));
    agentManager.on('generated', imgs => broadcastAgent('agent:generated', imgs));

    ipcMain.handle('agent:view', () => agentManager.view());
    ipcMain.handle('agent:connect', async () => { await agentManager.connect(); return agentManager.view(); });
    ipcMain.handle('agent:disconnect', () => { agentManager.disconnect(); return agentManager.view(); });
    ipcMain.handle('agent:configure', async (_, key, value, opts) => { await agentManager.configure(key, value, opts); return agentManager.view(); });
    ipcMain.handle('agent:newSession', () => { agentManager.newSession(); return agentManager.view(); });
    ipcMain.handle('agent:selectSession', (_, id) => { agentManager.selectSession(id); return agentManager.view(); });
    ipcMain.handle('agent:removeSession', (_, id) => { agentManager.removeSession(id); return agentManager.view(); });
    ipcMain.handle('agent:stop', async () => { await agentManager.stop(); return agentManager.view(); });
    ipcMain.handle('agent:answer', (_, id, result) => { agentManager.answer(id, result); return agentManager.view(); });
    ipcMain.handle('agent:pickCli', async (e, which) => {
      const win = BrowserWindow.fromWebContents(e.sender);
      const res = await dialog.showOpenDialog(win, {
        title: which === 'antigravity' ? '选择 Antigravity CLI (agy.exe)' : '选择 Codex CLI (codex.exe)',
        filters: [{ name: '可执行文件', extensions: ['exe'] }],
        properties: ['openFile']
      });
      if (res.canceled || !res.filePaths[0]) return null;
      await agentManager.configure(which === 'antigravity' ? 'agyPath' : 'codexPath', res.filePaths[0]);
      return agentManager.view();
    });
    ipcMain.handle('agent:send', async (_, payload) => {
      const vid = payload?.vaultId || getActiveVaultIdForAgent();
      const rt = vid ? getVaultRuntime(vid) : null;
      const resolvedLayers = (payload?.layers || []).map(l => {
        if (l.localPath && fs.existsSync(l.localPath)) return { ...l, absPath: l.localPath };
        if (l.assetId && rt) {
          const rec = rt.records.find(r => r.id === l.assetId);
          const src = rec?.image ? inside(rt.vault.root, l.assetId) : (rec && rt.store.hasPreview(rec.hash) ? rt.store.previewFile(rec.hash) : '');
          if (src && fs.existsSync(src)) return { ...l, absPath: src };
        }
        return l;
      });
      return agentManager.send({
        text: payload?.text || '',
        layers: resolvedLayers,
        annotatedDataUrl: payload?.annotatedDataUrl || ''
      });
    });
    ipcMain.handle('agent:saveOutputToVault', (_, vaultId, localPath, folder = '') => {
      if (!localPath || !fs.existsSync(localPath)) throw new Error('生成图文件不存在');
      const vid = vaultId || getActiveVaultIdForAgent();
      const rt = getVaultRuntime(vid);
      const imported = rt.store.importFiles([localPath], folder || '');
      if (!imported.length) throw new Error('存入素材库失败');
      rescanRuntime(rt);
      notifyVaultWindows(vid);
      return { ok: true, id: imported[0], name: path.basename(imported[0]), vaultName: rt.vault.name };
    });

    registerDocStudioIpc(ipcMain, {
      getVaultRuntime,
      rescanRuntime,
      notifyVaultWindows,
      preloadPath: path.join(__dirname, 'preload.js')
    });

    const mainWin = createWindow();
    mainWin.on('closed', () => {
      const remainingMain = BrowserWindow.getAllWindows().filter(w => w !== getShelfWin() && w !== getCaptureWin());
      if (remainingMain.length === 0) {
        overlays.destroyAll();
      }
    });
    if (!process.env.PHOTO_STUDIO_TEST) createShelfWindow();
    registerScreenshotShortcut();
  });

  app.on('will-quit', () => { globalShortcut.unregisterAll(); });
  app.on('window-all-closed', () => {
    globalShortcut.unregisterAll();
    try { dropBridgeProc?.kill(); dropBridgeProc = null; } catch {}
    try { agentManager?.dispose(); } catch {}
    try { mcpServer?.close(); } catch {}
    for (const rt of vaultCache.values()) { try { rt.stopWatch?.(); rt.stopIndex?.(); } catch {} }
    app.quit();
    setTimeout(() => app.exit(0), 500);
  });
}
