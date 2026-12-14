'use strict';
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');

const MCP_PORT = Number(process.env.PHOTO_STUDIO_PORT) || 41590;

const TOOLS = [
  {
    name: 'list_vaults',
    description: '列出 Photo Studio 中已注册的所有本地素材库（如迪士尼角色素材、鞋型分类、自定义文件夹）及其路径与素材数量。',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'search_assets',
    description: '在指定素材库中搜索与筛选素材，返回文件路径、预览路径、标签、配色、尺寸与评分。',
    inputSchema: {
      type: 'object',
      properties: {
        vault: { type: 'string', description: '素材库 ID 或名称（如 "disney"、"迪士尼角色素材"、"鞋型分类"）；省略则使用当前活动库' },
        query: { type: 'string', description: '关键词（匹配文件名、路径、标签、备注）' },
        category: { type: 'string', description: '主分类名（如 "草莓熊"、"14板鞋"）' },
        folder: { type: 'string', description: '来源文件夹 / 系列名（如 "玩具总动员"、"玛丽珍"）' },
        code: { type: 'string', description: '迪士尼系统编号（如 "CA"、"BG"、"SB"、"PN"）' },
        color: { type: 'string', description: '主色系（粉/红/橙/黄/绿/蓝/紫/棕/黑/灰）' },
        format: { type: 'string', description: '文件扩展名（如 "ai"、"jpg"、"png"、"eps"）' },
        unlabeled: { type: 'boolean', description: '仅返回未标注主分类的素材' },
        min_rating: { type: 'integer', description: '最低星级（1-5）' },
        limit: { type: 'integer', description: '返回数量上限（默认 30，最大 200）' },
        offset: { type: 'integer', description: '分页偏移量（默认 0）' }
      }
    }
  },
  {
    name: 'get_asset',
    description: '获取单份素材的完整信息（绝对路径、预览图路径、自然宽高、真实 HEX 配色占比、全部标签、备注、评分与收藏夹）。',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        vault: { type: 'string', description: '素材库 ID 或名称；省略则使用当前活动库' },
        id: { type: 'string', description: '素材相对路径 ID（如 "玩具总动员/草莓熊/1598153_BG002.ai"）' }
      }
    }
  },
  {
    name: 'list_facets',
    description: '统计指定素材库的文件夹、主分类（角色或32鞋型）、系统编号、文件格式与标签分布。',
    inputSchema: {
      type: 'object',
      properties: {
        vault: { type: 'string', description: '素材库 ID 或名称；省略则使用当前活动库' }
      }
    }
  },
  {
    name: 'find_similar',
    description: '基于视觉感知哈希（dHash）查找与指定素材画面最相似的素材。',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        vault: { type: 'string', description: '素材库 ID 或名称；省略则使用当前活动库' },
        id: { type: 'string', description: '基准素材相对路径 ID' },
        limit: { type: 'integer', description: '返回数量（默认 12）' }
      }
    }
  },
  {
    name: 'update_tags',
    description: '安全增删素材标签、修改备注/评分/收藏夹（原子写入 tags.json，并实时刷新 Photo Studio 界面）。',
    inputSchema: {
      type: 'object',
      required: ['ids'],
      properties: {
        vault: { type: 'string', description: '素材库 ID 或名称；省略则使用当前活动库' },
        ids: { type: 'array', items: { type: 'string' }, description: '要修改的素材相对路径 ID 列表' },
        add_tags: { type: 'array', items: { type: 'string' }, description: '要追加的标签（如 ["角色:草莓熊"] 或 ["款式:14板鞋","材质:网布"]）' },
        remove_tags: { type: 'array', items: { type: 'string' }, description: '要移除的标签' },
        note: { type: 'string', description: '设置设计备注' },
        rating: { type: 'integer', description: '设置星级（0-5）' },
        add_boards: { type: 'array', items: { type: 'string' }, description: '加入收藏夹' }
      }
    }
  }
];

function popcount32(x) {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}
function hexDist(d1, d2) {
  if (!d1 || !d2 || d1.length < 16 || d2.length < 16) return 99;
  const a1 = parseInt(d1.slice(0, 8), 16), a2 = parseInt(d1.slice(8), 16);
  const b1 = parseInt(d2.slice(0, 8), 16), b2 = parseInt(d2.slice(8), 16);
  return popcount32(a1 ^ b1) + popcount32(a2 ^ b2);
}

function createMcpHandler({ registry, getRuntime, notifyUpdated, getPermissions }) {
  function resolveVault(ref) {
    const list = registry.list();
    if (!ref) return registry.get(registry.state.lastId) || list[0];
    const low = String(ref).toLowerCase();
    return list.find(v => v.id === ref || v.profile.id === low || v.name.toLowerCase() === low || v.name.includes(ref))
      || registry.get(registry.state.lastId);
  }

  function enrich(rt, r, saved, vis) {
    const meta = saved[r.id] || {};
    const v = vis[r.id] || {};
    const tags = meta.tags || [];
    const pk = (rt.vault.profile.primaryFacet?.key || '分类') + ':';
    const categories = tags.filter(t => t.startsWith(pk)).map(t => t.slice(pk.length));
    const absPath = path.join(rt.vault.root, r.id);
    const previewPath = r.image ? absPath : (rt.store.hasPreview(r.hash) ? rt.store.previewFile(r.hash) : null);
    let code = '';
    if (rt.vault.profile.systemCode) {
      const m = r.name.match(new RegExp(rt.vault.profile.systemCode.pattern));
      if (m) code = m[1];
    }
    return {
      id: r.id, name: r.name, folder: r.character, ext: r.ext, size: r.size, mtime: r.mtime,
      absPath, previewPath, categories, code, tags,
      note: meta.note || '', sourceUrl: meta.sourceUrl || '', rating: Number.isInteger(meta.rating) ? meta.rating : (meta.favorite ? 5 : 0),
      boards: meta.boards || [],
      width: v.w || null, height: v.h || null, colors: v.c || [], palette: v.p || [], lineArt: v.l ?? null, dhash: v.d || null
    };
  }

  function callTool(name, args = {}) {
    if (name === 'list_vaults') {
      return registry.list().map(v => {
        let count = 0;
        try { count = getRuntime(v.id).records.length; } catch {}
        return { id: v.id, name: v.name, root: v.root, profile: v.profile.id, allowDelete: !!v.profile.allowDelete, count };
      });
    }

    const v = resolveVault(args.vault);
    if (!v) throw new Error('未找到可用素材库');
    const rt = getRuntime(v.id);
    const saved = rt.store.readTags();
    const vis = rt.store.readVisualIndex();

    if (name === 'search_assets') {
      const q = (args.query || '').trim().toLowerCase();
      const limit = Math.min(200, Math.max(1, Number(args.limit) || 30));
      const offset = Math.max(0, Number(args.offset) || 0);
      const list = [];
      for (const r of rt.records) {
        const item = enrich(rt, r, saved, vis);
        if (args.category && !item.categories.some(c => c.includes(args.category))) continue;
        if (args.folder && item.folder !== args.folder) continue;
        if (args.code && item.code.toUpperCase() !== String(args.code).toUpperCase()) continue;
        if (args.color && !item.colors.includes(args.color)) continue;
        if (args.format && item.ext !== String(args.format).toLowerCase()) continue;
        if (args.unlabeled && item.categories.length > 0) continue;
        if (args.min_rating && item.rating < args.min_rating) continue;
        if (q) {
          const hay = [item.name, item.id, item.folder, item.note, ...item.tags, ...item.boards].join(' ').toLowerCase();
          if (!q.split(/\s+/).every(t => hay.includes(t))) continue;
        }
        list.push(item);
      }
      return {
        vault: { id: v.id, name: v.name, root: v.root },
        total: list.length, offset, limit,
        items: list.slice(offset, offset + limit).map(({ dhash, ...rest }) => rest)
      };
    }

    if (name === 'get_asset') {
      const r = rt.records.find(x => x.id === args.id);
      if (!r) throw new Error(`素材不存在：${args.id}`);
      const item = enrich(rt, r, saved, vis);
      return { vault: { id: v.id, name: v.name }, asset: item };
    }

    if (name === 'list_facets') {
      const folders = {}, categories = {}, codes = {}, formats = {}, colors = {};
      const bump = (m, k) => { if (k) m[k] = (m[k] || 0) + 1; };
      for (const r of rt.records) {
        const it = enrich(rt, r, saved, vis);
        bump(folders, it.folder); bump(codes, it.code); bump(formats, it.ext);
        it.categories.forEach(c => bump(categories, c));
        it.colors.forEach(c => bump(colors, c));
      }
      const top = obj => Object.entries(obj).sort((a, b) => b[1] - a[1]);
      return {
        vault: { id: v.id, name: v.name, total: rt.records.length, profile: v.profile.id },
        folders: top(folders), categories: top(categories), codes: top(codes), formats: top(formats), colors: top(colors)
      };
    }

    if (name === 'find_similar') {
      const base = rt.records.find(x => x.id === args.id);
      if (!base) throw new Error(`素材不存在：${args.id}`);
      const bd = vis[base.id]?.d;
      if (!bd) return { vault: v.name, id: base.id, similar: [], message: '该素材暂无视觉哈希' };
      const limit = Math.min(50, Math.max(1, Number(args.limit) || 12));
      const hits = [];
      for (const r of rt.records) {
        if (r.id === base.id) continue;
        const d = hexDist(bd, vis[r.id]?.d);
        if (d <= 16) hits.push({ distance: d, ...enrich(rt, r, saved, vis) });
      }
      hits.sort((a, b) => a.distance - b.distance);
      return { vault: v.name, id: base.id, similar: hits.slice(0, limit).map(({ dhash, ...rest }) => rest) };
    }

    if (name === 'update_tags') {
      const perms = getPermissions ? getPermissions() : { allowWrite: true };
      if (!perms.allowWrite) {
        throw new Error('MCP 当前为「仅只读」模式，已拦截写入操作。如需允许 Agent 修改标签，请在 Photo Studio 左下角 MCP 设置中开启「允许修改标签」。');
      }
      const known = new Set(rt.records.map(r => r.id));
      const ids = (args.ids || []).filter(id => known.has(id));
      if (!ids.length) throw new Error('未匹配到有效素材 ID');
      const add = (args.add_tags || []).map(t => String(t).trim()).filter(Boolean);
      const rem = new Set((args.remove_tags || []).map(t => String(t).trim()).filter(Boolean));
      const addBoards = (args.add_boards || []).map(t => String(t).trim()).filter(Boolean);
      const now = new Date().toISOString();
      for (const id of ids) {
        const cur = { ...saved[id], updatedAt: now };
        if (add.length || rem.size) cur.tags = [...new Set([...(cur.tags || []).filter(t => !rem.has(t)), ...add])];
        if (addBoards.length) cur.boards = [...new Set([...(cur.boards || []), ...addBoards])];
        if (typeof args.note === 'string') cur.note = args.note;
        if (Number.isInteger(args.rating) && args.rating >= 0 && args.rating <= 5) {
          cur.rating = args.rating; cur.favorite = args.rating >= 4;
        }
        saved[id] = cur;
      }
      rt.store.writeTags(saved);
      notifyUpdated?.(v.id);
      return { ok: true, vault: v.name, updated: ids.length };
    }

    throw new Error(`未知工具：${name}`);
  }

  function handleRpc(msg) {
    const { id, method, params } = msg || {};
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0', id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'photo-studio', version: '1.3.0' }
        }
      };
    }
    if (method === 'notifications/initialized' || method === 'ping') {
      return id !== undefined ? { jsonrpc: '2.0', id, result: {} } : null;
    }
    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
    }
    if (method === 'tools/call') {
      try {
        const out = callTool(params?.name, params?.arguments || {});
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] } };
      } catch (err) {
        return { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: err.message }] } };
      }
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
  }

  return { handleRpc, callTool, TOOLS };
}

function startMcpHttpServer(opts) {
  let perms = { allowWrite: opts.allowWrite !== false };
  const { handleRpc } = createMcpHandler({ ...opts, getPermissions: () => perms });
  let activePort = null;

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin || '';
    if (origin.startsWith('http://127.0.0.1') || origin.startsWith('chrome-extension://') || origin.startsWith('edge-extension://')) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    if (req.method === 'GET' && (req.url === '/health' || req.url === '/')) {
      return res.end(JSON.stringify({ ok: true, name: 'photo-studio-mcp', version: '2.1.0', allowWrite: perms.allowWrite, endpoint: `http://127.0.0.1:${activePort}/mcp`, tools: TOOLS.map(t => t.name) }));
    }
    // 浏览器插件接口：获取素材库列表
    if (req.method === 'GET' && req.url === '/v1/vaults') {
      return res.end(JSON.stringify(opts.registry.list().map(v => ({ id: v.id, name: v.name, profile: v.profile.id }))));
    }
    // 浏览器插件接口：获取指定素材库的文件夹列表（用于边缘拖放面板）
    if (req.method === 'GET' && req.url.startsWith('/v1/folders')) {
      try {
        const u = new URL(req.url, 'http://127.0.0.1');
        const ref = u.searchParams.get('vault') || '';
        const list = opts.registry.list();
        const v = list.find(x => x.id === ref || x.name === ref) || opts.registry.get(opts.registry.state.lastId) || list[0];
        if (!v) return res.end(JSON.stringify({ vault: '', folders: [] }));
        const rt = opts.getRuntime(v.id);
        const counts = new Map();
        for (const r of rt.records) {
          const f = r.character || '';
          if (f && f !== '未分组') counts.set(f, (counts.get(f) || 0) + 1);
        }
        const folders = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24).map(([name, count]) => ({ name, count }));
        return res.end(JSON.stringify({ vault: v.id, vaultName: v.name, folders }));
      } catch (err) {
        res.writeHead(400);
        return res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    }
    // 浏览器插件接口：一键采集单图/截图（支持 imageUrl 或 dataUrl，保留来源网址与帖子正文）
    if (req.method === 'POST' && (req.url === '/v1/collect' || req.url === '/v1/collect/batch')) {
      let body = '';
      for await (const chunk of req) { body += chunk; if (body.length > 25_000_000) { res.writeHead(413); return res.end('{"error":"too large"}'); } }
      try {
        const payload = JSON.parse(body);
        const items = req.url === '/v1/collect/batch' ? (payload.items || []) : [payload];
        if (!items.length) throw new Error('缺少采集内容');
        const list = opts.registry.list();
        const vRef = payload.vault || items[0]?.vault;
        const v = list.find(x => x.id === vRef || x.name === vRef) || opts.registry.get(opts.registry.state.lastId) || list[0];
        if (!v) throw new Error('未找到可用素材库');
        const rt = opts.getRuntime(v.id);
        const saved = rt.store.readTags();
        const results = [];
        for (const data of items) {
          let buf = null, ext = '.jpg';
          if (data.dataUrl && String(data.dataUrl).startsWith('data:image/')) {
            const m = String(data.dataUrl).match(/^data:image\/(\w+);base64,(.+)$/s);
            if (!m) continue;
            ext = m[1] === 'png' ? '.png' : m[1] === 'webp' ? '.webp' : '.jpg';
            buf = Buffer.from(m[2], 'base64');
          } else if (data.imageUrl) {
            const imgRes = await fetch(data.imageUrl, { headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': data.sourceUrl || data.imageUrl } });
            if (!imgRes.ok) continue;
            buf = Buffer.from(await imgRes.arrayBuffer());
            const ct = (imgRes.headers.get('content-type') || '').toLowerCase();
            ext = ct.includes('png') ? '.png' : ct.includes('webp') ? '.webp' : ct.includes('gif') ? '.gif' : '.jpg';
          } else continue;
          const prefix = data.prefix || (data.dataUrl ? '截图' : 'collect');
          const tmpFile = path.join(require('node:os').tmpdir(), `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}${ext}`);
          fs.writeFileSync(tmpFile, buf);
          const imported = rt.store.importFiles([tmpFile], (data.folder || payload.folder || '').trim());
          try { fs.unlinkSync(tmpFile); } catch {}
          if (!imported.length) continue;
          const rel = imported[0];
          const noteText = data.note || (data.title ? `来源：${data.title}` : '');
          saved[rel] = {
            ...(saved[rel] || {}),
            sourceUrl: data.sourceUrl || payload.sourceUrl || '',
            note: saved[rel]?.note || noteText,
            updatedAt: new Date().toISOString()
          };
          results.push({ id: rel, name: path.basename(rel) });
        }
        if (!results.length) throw new Error('未能保存任何图片（可能下载失败或格式不支持）');
        rt.store.writeTags(saved);
        opts.rescanAndNotify?.(v.id);
        if (req.url === '/v1/collect/batch') {
          return res.end(JSON.stringify({ ok: true, vault: v.name, count: results.length, items: results }));
        }
        return res.end(JSON.stringify({ ok: true, vault: v.name, id: results[0].id, name: results[0].name }));
      } catch (err) {
        res.writeHead(400);
        return res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    }
    if (req.method === 'POST' && (req.url === '/mcp' || req.url === '/')) {
      let body = '';
      for await (const chunk of req) { body += chunk; if (body.length > 2000000) { res.writeHead(413); return res.end('{"error":"too large"}'); } }
      try {
        const msg = JSON.parse(body);
        const reply = handleRpc(msg);
        if (!reply) { res.writeHead(204); return res.end(); }
        return res.end(JSON.stringify(reply));
      } catch (err) {
        res.writeHead(400);
        return res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: err.message } }));
      }
    }
    res.writeHead(404); res.end('{"error":"not found"}');
  });

  server.on('error', () => { activePort = null; });
  server.listen(MCP_PORT, '127.0.0.1', () => { activePort = MCP_PORT; });

  return {
    getStatus: () => ({ running: activePort !== null, port: activePort || MCP_PORT, url: `http://127.0.0.1:${activePort || MCP_PORT}/mcp`, allowWrite: perms.allowWrite }),
    setPermissions: p => { if (typeof p?.allowWrite === 'boolean') perms.allowWrite = p.allowWrite; return perms; },
    close: () => { try { server.close(); } catch {} }
  };
}

module.exports = { createMcpHandler, startMcpHttpServer, MCP_PORT, TOOLS };
