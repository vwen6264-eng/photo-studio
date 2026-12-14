'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');

const IMG_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function discoverCodex() {
  const root = path.join(process.env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'bin');
  if (fs.existsSync(root)) {
    const f = fs.readdirSync(root).map(x => path.join(root, x, 'codex.exe')).filter(fs.existsSync).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
    if (f) return f;
  }
  throw new Error('未找到 Codex CLI，请在设置中选择 codex.exe');
}
function discoverAgy() {
  const p = path.join(process.env.LOCALAPPDATA || '', 'agy', 'bin', 'agy.exe');
  if (fs.existsSync(p)) return p;
  throw new Error('未找到 Antigravity CLI (agy.exe)，请在设置中指定路径');
}

class StdioRpc extends EventEmitter {
  constructor(cwd, binary, args, { jsonrpc = false, label = 'CLI', launch = spawn } = {}) {
    super();
    this.pending = new Map();
    this.nextId = 0;
    this.buffer = '';
    this.jsonrpc = jsonrpc;
    this.proc = launch(binary, args, { cwd, windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', s => this.consume(s));
    this.proc.stderr.on('data', () => {});
    this.proc.on('error', () => this.fail(new Error(`${label} 启动失败，请检查 CLI 路径`)));
    this.proc.on('exit', () => this.fail(new Error(`${label} 连接已断开，未自动重发消息`)));
  }
  consume(chunk) {
    this.buffer += chunk;
    if (this.buffer.length > 8 * 1024 * 1024) return this.close();
    for (let i; (i = this.buffer.indexOf('\n')) >= 0;) {
      const line = this.buffer.slice(0, i); this.buffer = this.buffer.slice(i + 1);
      if (!line.trim()) continue;
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id !== undefined && !msg.method) {
        const p = this.pending.get(msg.id);
        if (!p) continue;
        clearTimeout(p.timer); this.pending.delete(msg.id);
        msg.error ? p.reject(new Error(String(msg.error.message || '请求失败').slice(0, 1000))) : p.resolve(msg.result);
      } else this.emit(msg.id !== undefined ? 'request' : 'notification', msg);
    }
  }
  send(msg) {
    if (!this.proc?.stdin?.writable) throw new Error('执行器未连接');
    this.proc.stdin.write(JSON.stringify(this.jsonrpc ? { jsonrpc: '2.0', ...msg } : msg) + '\n');
  }
  request(method, params = {}, timeout = 45000) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('请求超时，未自动重试')); }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try { this.send({ id, method, params }); } catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e); }
    });
  }
  respond(id, result) { this.send({ id, result }); }
  fail(e) {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(e); }
    this.pending.clear();
    this.emit('disconnected', e);
  }
  close() { try { this.proc?.stdin?.end(); this.proc?.kill(); } catch {} }
}

class CodexRpc extends StdioRpc {
  constructor(cwd, binary = discoverCodex(), launch = spawn) {
    super(cwd, binary, ['app-server', '--listen', 'stdio://'], { jsonrpc: false, label: 'Codex', launch });
  }
}
class AcpRpc extends StdioRpc {
  constructor(cwd, binary = discoverAgy(), launch = spawn) {
    super(cwd, binary, ['acp'], { jsonrpc: true, label: 'Antigravity', launch });
  }
}

class AgentStorage {
  constructor(userDataDir, safeStorage) {
    this.dir = path.join(userDataDir, 'photo-studio-agent');
    fs.mkdirSync(this.dir, { recursive: true });
    this.safe = safeStorage?.isEncryptionAvailable?.() ? safeStorage : null;
    this.file = path.join(this.dir, this.safe ? 'sessions.enc' : 'sessions.json');
    this.data = { schema: 1, nextBackend: 'antigravity', model: '', effort: '', mode: 'workspaceWrite', acpPreferredMode: '', codexPath: '', agyPath: '', sessions: [], current: '' };
    if (fs.existsSync(this.file)) {
      try {
        const raw = fs.readFileSync(this.file);
        this.data = { ...this.data, ...JSON.parse(this.safe ? this.safe.decryptString(raw) : raw.toString('utf8')) };
      } catch {}
    }
    for (const s of this.data.sessions) {
      const last = s.messages?.at(-1);
      if (last?.role === 'assistant' && !last.text) last.text = '上次连接未正常结束；未自动重复执行。';
    }
  }
  save() {
    const json = JSON.stringify(this.data), tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, this.safe ? this.safe.encryptString(json) : json);
    fs.renameSync(tmp, this.file);
  }
}

function codexPolicy(mode, cwd) {
  if (!['readOnly', 'workspaceWrite', 'dangerFullAccess'].includes(mode)) mode = 'workspaceWrite';
  return {
    approvalPolicy: mode === 'dangerFullAccess' ? 'never' : 'untrusted',
    sandbox: mode === 'dangerFullAccess' ? 'danger-full-access' : mode === 'readOnly' ? 'read-only' : 'workspace-write',
    sandboxPolicy: mode === 'dangerFullAccess' ? { type: 'dangerFullAccess' } : mode === 'readOnly' ? { type: 'readOnly' } : { type: 'workspaceWrite', writableRoots: [cwd], networkAccess: true }
  };
}

function buildEditInstructions(outputDir, backend) {
  return [
    `你是接入 Photo Studio 情绪板画布的中文 AI 视觉设计改图助手（执行器：${backend === 'antigravity' ? 'Antigravity CLI' : 'Codex CLI'}，Lovart 画布协作模式）。`,
    `【输出与安全铁律】1. 新生成或修改后的图片必须保存为 PNG/JPG/WebP 到：${outputDir}`,
    '2. 严禁修改、覆盖、重命名或删除用户素材库原文件。',
    '3. 若附带画布批注参考图，请严格按红圈/箭头/文字批注修改局部，保留其余结构与细节，并在回复末尾列出输出图片完整路径。'
  ].join('\n');
}

function scanImagesInDir(dir) {
  const out = new Map();
  if (!dir || !fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (!IMG_EXTS.has(path.extname(name).toLowerCase())) continue;
    try { const st = fs.statSync(full); if (st.isFile() && st.size > 200) out.set(full, st.mtimeMs); } catch {}
  }
  return out;
}

class CanvasAgentManager extends EventEmitter {
  constructor({ userDataDir, safeStorage, getOutputDir, getVaultId, CodexRpcClass = CodexRpc, AcpRpcClass = AcpRpc, storage }) {
    super();
    this.storage = storage || new AgentStorage(userDataDir, safeStorage);
    this.s = this.storage.data;
    this.getOutputDir = getOutputDir || (() => path.join(os.tmpdir(), 'photo-studio-ai-outputs'));
    this.getVaultId = getVaultId || (() => '');
    this.CodexRpc = CodexRpcClass; this.AcpRpc = AcpRpcClass;
    this.rpc = null; this.status = 'idle'; this.connectionError = ''; this.connecting = null;
    this.active = null; this.approvals = []; this.events = []; this.eventSession = '';
    this.items = new Map(); this.models = []; this.loaded = new Set();
    this.acpImageSupported = true; this.acpSettingBusy = false; this.acpLoadingSession = null;
    if (!this.s.sessions.length) this.newSession();
  }
  current() { return this.s.sessions.find(x => x.id === this.s.current) || this.s.sessions[0]; }
  backend() { return this.current()?.backend || this.s.nextBackend || 'antigravity'; }
  save() { this.storage.save(); this.emit('change'); }
  reasoningOptions(model = this.s.model || this.current()?.resolvedModel) {
    if (this.backend() === 'antigravity') return (this.current()?.acpOptions?.find(x => x.id === 'thought_level')?.options || []).map(x => x.value);
    return (this.models.find(x => (x.model || x.id) === model)?.supportedReasoningEfforts || []).map(x => x.reasoningEffort);
  }
  view() {
    const cur = this.current(), isAgy = this.backend() === 'antigravity';
    const base = {
      backend: this.backend(), status: this.status, busy: !!this.active,
      settingBusy: !!this.acpSettingBusy || this.acpLoadingSession === cur?.id,
      connectionError: this.connectionError || '', connectionWarning: cur?.acpWarning || '',
      session: cur, sessions: this.s.sessions.map(x => ({ id: x.id, title: x.title, backend: x.backend || 'antigravity' })),
      approvals: this.approvals, events: this.eventSession === cur?.id ? this.events.slice(-60) : [],
      codexPath: this.s.codexPath || '', agyPath: this.s.agyPath || ''
    };
    if (isAgy) {
      const get = id => (cur?.acpOptions || []).find(x => x.id === id);
      return {
        ...base,
        models: (get('model')?.options || []).map(x => ({ id: x.value, displayName: x.name || x.value })),
        model: get('model')?.currentValue || '',
        reasoningOptions: (get('thought_level')?.options || []).map(x => x.value),
        effort: get('thought_level')?.currentValue || '',
        modeOptions: [
          ...(get('mode')?.options || []).map(x => ({ value: x.value, label: x.name || x.value })),
          { value: 'full-access', label: '完全访问（自动批准）' }
        ],
        mode: this.s.acpFullAccess ? 'full-access' : (get('mode')?.currentValue || '')
      };
    }
    return {
      ...base,
      models: this.models.map(x => ({ id: x.model || x.id, displayName: x.displayName || x.model || x.id })),
      model: this.s.model || '', reasoningOptions: this.reasoningOptions(), effort: this.s.effort || '',
      modeOptions: [{ value: 'workspaceWrite', label: '需确认写入' }, { value: 'dangerFullAccess', label: '自动接受编辑与命令' }, { value: 'readOnly', label: '仅只读建议' }],
      mode: this.s.mode || 'workspaceWrite'
    };
  }
  _guardBusy() { if (this.active || this.acpSettingBusy || this.acpLoadingSession) throw new Error('执行或配置更新中，请稍候'); }
  _syncAgyThread(s) {
    if ((s.backend || 'antigravity') === 'antigravity' && this.status === 'ready') {
      this.ensureThread(s).catch(e => { if (this.current() === s) { this.disconnect(); this.status = 'error'; this.connectionError = e.message; this.emit('change'); } });
    }
  }
  newSession() {
    this._guardBusy();
    const s = { id: crypto.randomUUID(), backend: this.s.nextBackend || 'antigravity', threadId: null, title: '新改图对话', messages: [], acpOptions: [], acpStarted: false };
    this.s.sessions.push(s); this.s.current = s.id; this.save();
    this._syncAgyThread(s);
    return s;
  }
  selectSession(id) {
    this._guardBusy();
    const next = this.s.sessions.find(x => x.id === id);
    if (!next) throw new Error('对话不存在');
    if ((next.backend || 'antigravity') !== this.backend()) this.disconnect();
    this.s.current = id; this.s.nextBackend = next.backend || 'antigravity'; this.save();
    this._syncAgyThread(next);
  }
  removeSession(id) {
    if (this.active?.session.id === id) throw new Error('当前对话还在执行，请先停止');
    this.s.sessions = this.s.sessions.filter(x => x.id !== id);
    if (this.s.current === id) { const n = this.s.sessions.at(-1); return n ? this.selectSession(n.id) : this.newSession(); }
    this.save();
  }
  async configure(key, value, options = {}) {
    if (this.active || this.acpSettingBusy) throw new Error('执行或配置更新中，请稍候');
    if (key === 'backend') {
      if (!['antigravity', 'codex'].includes(value)) throw new Error('执行器无效');
      if (value !== this.backend()) { this.disconnect(); this.s.nextBackend = value; this.models = []; this.newSession(); }
      return;
    }
    if (key === 'codexPath' || key === 'agyPath') {
      const v = String(value || '').trim();
      if (v && (!path.isAbsolute(v) || !fs.existsSync(v))) throw new Error('CLI 路径无效');
      this.disconnect(); this.s[key] = v; this.save(); return;
    }
    if (this.backend() === 'antigravity' && key === 'mode') {
      if (value === 'full-access') {
        this.s.acpFullAccess = true;
        this.save();
        this.emit('change');
        return;
      }
      this.s.acpFullAccess = false;
      this.save();
    }
    if (this.backend() === 'antigravity' && ['model', 'mode', 'effort'].includes(key)) return this.setAcpOption(key, value, options);
    if (key === 'model') { this.s.model = String(value || ''); if (this.s.effort && !this.reasoningOptions().includes(this.s.effort)) this.s.effort = ''; }
    else if (key === 'effort') this.s.effort = String(value || '');
    else if (key === 'mode') {
      if (value === 'full-access') {
        this.s.acpFullAccess = true;
        this.save();
        return this.emit('change');
      }
      this.s.acpFullAccess = false;
      if (value === 'dangerFullAccess' && this.s.mode !== value && !options.confirmed) throw new Error('开启自动接受编辑与命令前需要确认');
      this.s.mode = value;
    } else throw new Error('配置项无效');
    this.save();
  }
  async connect() {
    if (this.rpc && this.status === 'ready') return;
    if (this.connecting) return this.connecting;
    this.connecting = this.open().finally(() => { this.connecting = null; });
    return this.connecting;
  }
  async open() {
    this.status = 'connecting'; this.connectionError = ''; this.emit('change');
    const outDir = this.getOutputDir(); fs.mkdirSync(outDir, { recursive: true });
    const isAgy = this.backend() === 'antigravity';
    const rpc = isAgy ? new this.AcpRpc(outDir, this.s.agyPath || undefined) : new this.CodexRpc(outDir, this.s.codexPath || undefined);
    this.rpc = rpc;
    rpc.on('notification', m => this.notification(m));
    rpc.on('request', m => this.serverRequest(m));
    rpc.on('disconnected', e => {
      if (this.rpc !== rpc) return;
      this.status = 'disconnected'; this.loaded.clear(); this.finish('连接中断：' + e.message); this.emit('change');
    });
    try {
      if (isAgy) {
        const init = await rpc.request('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'photo-studio', version: '2.3.6' } });
        this.acpImageSupported = !!init?.agentCapabilities?.promptCapabilities?.image;
        await this.loadAcpSession(this.current());
      } else {
        await rpc.request('initialize', { clientInfo: { name: 'photo_studio', title: 'Photo Studio 改图助手', version: '2.3.6' } });
        rpc.send({ method: 'initialized', params: {} });
        const m = await rpc.request('model/list', {});
        this.models = (m.data || []).filter(x => !x.hidden);
        if (this.s.model && !this.models.some(x => (x.model || x.id) === this.s.model)) { this.s.model = ''; this.s.effort = ''; this.save(); }
      }
      if (this.rpc !== rpc) throw new Error('连接已变化');
      this.status = 'ready'; this.emit('change');
    } catch (e) {
      rpc.close(); if (this.rpc === rpc) this.rpc = null;
      this.status = 'error'; this.connectionError = e.message; this.emit('change'); throw e;
    }
  }
  async loadAcpSession(session) {
    if (session.threadId && this.loaded.has(session.threadId)) return session.threadId;
    const rpc = this.rpc, outDir = this.getOutputDir(); fs.mkdirSync(outDir, { recursive: true });
    this.acpLoadingSession = session.id; this.emit('change');
    try {
      const r = await rpc.request(session.threadId ? 'session/resume' : 'session/new', { cwd: outDir, mcpServers: [], ...(session.threadId ? { sessionId: session.threadId } : {}) });
      if (this.rpc !== rpc) throw new Error('连接已变化');
      session.threadId = r.sessionId || session.threadId;
      if (!session.threadId) throw new Error('Antigravity 未返回会话 ID');
      let actual = Array.isArray(r.configOptions) ? r.configOptions : [];
      if (this.s.acpPreferredMode) {
        const curM = actual.find(x => x.id === 'mode');
        if (curM && curM.currentValue !== this.s.acpPreferredMode && curM.options?.some(x => x.value === this.s.acpPreferredMode)) {
          try { const u = await rpc.request('session/set_config_option', { sessionId: session.threadId, configId: 'mode', value: this.s.acpPreferredMode }); if (Array.isArray(u.configOptions)) actual = u.configOptions; } catch {}
        }
      }
      session.acpOptions = actual; this.loaded.add(session.threadId); this.save();
      return session.threadId;
    } finally { if (this.acpLoadingSession === session.id) this.acpLoadingSession = null; this.emit('change'); }
  }
  async setAcpOption(key, value, options = {}) {
    if (this.active || this.acpSettingBusy) throw new Error('执行或设置更新中，请稍候');
    const session = this.current(), id = { model: 'model', mode: 'mode', effort: 'thought_level' }[key];
    this.acpSettingBusy = true; this.emit('change');
    try {
      const sid = await this.ensureThread(session);
      if (!(session.acpOptions || []).find(x => x.id === id)?.options?.some(x => x.value === value)) throw new Error('当前会话不支持此选项');
      if (key === 'mode' && !['default', 'plan'].includes(value) && !options.confirmed) throw new Error('开启自动批准前须先确认');
      const r = await this.rpc.request('session/set_config_option', { sessionId: sid, configId: id, value });
      if (!Array.isArray(r.configOptions)) throw new Error('执行器未确认配置');
      session.acpOptions = r.configOptions;
      if (key === 'mode') this.s.acpPreferredMode = value;
      this.save();
    } finally { this.acpSettingBusy = false; this.emit('change'); }
  }
  async ensureThread(session) {
    await this.connect();
    if (this.backend() === 'antigravity') return this.loadAcpSession(session);
    if (session.threadId && this.loaded.has(session.threadId)) return session.threadId;
    const outDir = this.getOutputDir(); fs.mkdirSync(outDir, { recursive: true });
    const pol = codexPolicy(this.s.mode, outDir);
    const args = { cwd: outDir, approvalPolicy: pol.approvalPolicy, sandbox: pol.sandbox, developerInstructions: buildEditInstructions(outDir, 'codex'), ...(this.s.model ? { model: this.s.model } : {}) };
    const r = await this.rpc.request(session.threadId ? 'thread/resume' : 'thread/start', session.threadId ? { ...args, threadId: session.threadId, excludeTurns: true } : args);
    session.threadId = r.thread.id; session.resolvedModel = r.model || this.s.model || '';
    this.loaded.add(session.threadId); this.save();
    return session.threadId;
  }
  stageAttachments(layers = [], annotatedDataUrl = '') {
    const dir = path.join(this.storage.dir, 'staged'); fs.mkdirSync(dir, { recursive: true });
    const staged = [];
    const writeDataUrl = (du, prefix) => {
      const f = path.join(dir, `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.png`);
      fs.writeFileSync(f, Buffer.from(String(du).replace(/^data:image\/\w+;base64,/, ''), 'base64'));
      return f;
    };
    for (const l of layers) {
      if (l.absPath && fs.existsSync(l.absPath)) staged.push({ label: l.label || '@L1', name: l.name || path.basename(l.absPath), path: l.absPath, kind: 'image' });
      else if (l.dataUrl && String(l.dataUrl).startsWith('data:image/')) staged.push({ label: l.label || '@L1', name: l.name || '画布图层.png', path: writeDataUrl(l.dataUrl, 'layer'), kind: 'image' });
    }
    if (annotatedDataUrl && String(annotatedDataUrl).startsWith('data:image/')) {
      staged.push({ label: '@画布批注图', name: '画布批注参考图.png', path: writeDataUrl(annotatedDataUrl, 'annotated'), kind: 'image', isAnnotated: true });
    }
    return staged;
  }
  detectNewImages(outputDir, beforeSnap, replyText = '') {
    const found = [], seen = new Set();
    for (const [full, mtime] of scanImagesInDir(outputDir).entries()) {
      const prev = beforeSnap.get(full);
      if (prev === undefined || mtime > prev + 10) { seen.add(full); found.push(full); }
    }
    for (const m of String(replyText || '').match(/[A-Za-z]:[\\/][^\s"'`<>|*?]+\.(?:png|jpg|jpeg|webp)/gi) || []) {
      const norm = path.normalize(m);
      if (!seen.has(norm) && fs.existsSync(norm)) {
        let finalPath = norm;
        if (path.dirname(norm).toLowerCase() !== path.resolve(outputDir).toLowerCase()) {
          const dst = path.join(outputDir, `ai_${Date.now()}_${path.basename(norm)}`);
          try { fs.copyFileSync(norm, dst); finalPath = dst; } catch {}
        }
        seen.add(finalPath); found.push(finalPath);
      }
    }
    const vid = this.getVaultId();
    return found.map(full => ({ localPath: full, name: path.basename(full), url: vid ? `app://${vid}/ai-output/${encodeURIComponent(path.basename(full))}` : pathToFileURL(full).href }));
  }
  async send({ text = '', layers = [], annotatedDataUrl = '' } = {}) {
    const promptText = String(text || '').trim();
    if (!promptText && !layers.length && !annotatedDataUrl) throw new Error('请输入改图需求或选中画布图层');
    if (this.active || this.acpSettingBusy) throw new Error('正在处理上一轮请求，请先等待或停止');
    const outDir = this.getOutputDir(); fs.mkdirSync(outDir, { recursive: true });
    const beforeSnap = scanImagesInDir(outDir), staged = this.stageAttachments(layers, annotatedDataUrl);
    const session = this.current(), reply = { role: 'assistant', text: '', images: [], at: new Date().toISOString() };
    session.messages.push({ role: 'user', text: promptText, attachments: staged.map(a => ({ label: a.label, name: a.name, path: a.path, isAnnotated: !!a.isAnnotated })), at: new Date().toISOString() }, reply);
    if (session.title === '新改图对话') session.title = (promptText || staged[0]?.name || '改图对话').slice(0, 24);
    this.active = { session, reply, outDir, beforeSnap, turnId: null, threadId: session.threadId, fullAccess: this.backend() === 'codex' && this.s.mode === 'dangerFullAccess' };
    this.events = []; this.eventSession = session.id; this.items.clear(); this.save();
    const layerCtx = (staged.length ? '【画布附图】\n' + staged.map((a, i) => `- 附图${i + 1}(${a.label}): ${a.path}${a.isAnnotated ? '（含批注）' : ''}`).join('\n') + '\n' : '') + `【唯一输出目录】${outDir}\n\n`;
    try {
      const sid = await this.ensureThread(session);
      if (!this.active) return null;
      this.active.threadId = sid;
      if (this.active.cancelRequested) { this.finish('已取消。'); return null; }
      if (this.backend() === 'antigravity') {
        const fullPrompt = (session.acpStarted ? '' : buildEditInstructions(outDir, 'antigravity') + '\n\n') + layerCtx + (promptText || '请根据附图和批注修改图片。');
        const blocks = [{ type: 'text', text: fullPrompt }, ...staged.map(a => {
          const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }[path.extname(a.path).toLowerCase()] || 'image/png';
          return (this.acpImageSupported && fs.statSync(a.path).size <= 15 * 1024 * 1024)
            ? { type: 'image', mimeType: mime, data: fs.readFileSync(a.path).toString('base64') }
            : { type: 'resource_link', uri: pathToFileURL(a.path).href, name: a.name };
        })];
        session.acpStarted = true; this.save();
        const r = await this.rpc.request('session/prompt', { sessionId: sid, prompt: blocks }, 600000);
        if (this.active?.session === session) this.finish(r?.stopReason === 'cancelled' ? '已停止。' : '');
        return true;
      }
      const pol = codexPolicy(this.s.mode, outDir);
      const params = { threadId: sid, input: [{ type: 'text', text: layerCtx + (promptText || '请根据附图和批注修改图片。') }, ...staged.map(a => ({ type: 'localImage', path: a.path }))], cwd: outDir, approvalPolicy: pol.approvalPolicy, sandboxPolicy: pol.sandboxPolicy };
      if (this.s.model) params.model = this.s.model;
      if (this.s.effort && this.reasoningOptions().includes(this.s.effort)) params.effort = this.s.effort;
      const r = await this.rpc.request('turn/start', params);
      if (this.active) { this.active.turnId = r.turn.id; if (this.active.cancelRequested) await this.stop(); }
      this.emit('change');
      return r.turn.id;
    } catch (e) { if (this.active?.session === session) this.finish('执行未完成：' + e.message); throw e; }
  }
  notification(m) {
    const a = this.active, p = m.params || {};
    if (this.backend() === 'antigravity') {
      const u = p.update || {};
      if (!a || m.method !== 'session/update' || p.sessionId !== a.threadId) return;
      if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') a.reply.text += u.content.text || '';
      else if (['tool_call', 'tool_call_update'].includes(u.sessionUpdate)) {
        let ev = this.events.find(x => x.id === u.toolCallId);
        if (!ev) { ev = { id: u.toolCallId, type: 'tool', text: '', status: '进行中' }; this.events.push(ev); }
        ev.text = u.title || ev.text; ev.status = u.status || ev.status;
      }
      return this.emit('change');
    }
    if (m.method === 'serverRequest/resolved') { this.approvals = this.approvals.filter(x => x.id !== p.requestId); return this.emit('change'); }
    if (!a || (p.threadId && p.threadId !== a.threadId)) return;
    if (m.method === 'turn/started') a.turnId = p.turn?.id || a.turnId;
    if (m.method === 'item/agentMessage/delta') { a.reply.text += p.delta || ''; return this.emit('change'); }
    if (m.method === 'item/completed' && p.item?.type === 'agentMessage' && !a.reply.text) a.reply.text = p.item.text || '';
    if (['item/started', 'item/completed'].includes(m.method) && p.item) this.items.set(p.item.id, p.item);
    if (m.method === 'item/started' && p.item && !['userMessage', 'agentMessage'].includes(p.item.type)) {
      this.events.push({ id: p.item.id, type: p.item.type, text: p.item.command || p.item.query || p.item.type, status: '进行中' });
      this.events = this.events.slice(-60); this.emit('change');
    }
    if (m.method === 'item/completed' && p.item) {
      const ev = this.events.find(x => x.id === p.item.id);
      if (ev) ev.status = p.item.status === 'failed' ? '失败' : p.item.status === 'declined' ? '已拒绝' : '完成';
      this.emit('change');
    }
    if (m.method === 'turn/completed') this.finish(p.turn?.status === 'completed' ? '' : p.turn?.status === 'interrupted' ? '已停止。' : p.turn?.error?.message || '执行未完成');
  }
  serverRequest(m) {
    const p = m.params || {};
    if (this.backend() === 'antigravity') {
      if (m.method === 'session/request_permission' && this.active && p.sessionId === this.active.threadId) {
        const mode = (this.active.session.acpOptions || []).find(x => x.id === 'mode')?.currentValue;
        const allow = (p.options || []).find(x => x.kind === 'allow_once');
        if (!this.active.cancelRequested && (mode === 'accept-edits' || this.s.acpFullAccess) && allow) {
          this.rpc.respond(m.id, { outcome: { outcome: 'selected', optionId: allow.optionId } });
          this.events.push({ type: 'permission', text: this.s.acpFullAccess ? '完全访问模式：已自动允许操作' : '自动接受编辑模式：已允许操作', status: '完成' });
          return this.emit('change');
        }
        this.approvals.push({ id: m.id, method: 'acp/permission', params: p });
        return this.emit('change');
      }
      return this.rpc.send({ id: m.id, error: { code: -32601, message: 'Unsupported client request' } });
    }
    if (!this.active || (p.threadId && p.threadId !== this.active.threadId)) return this.rpc.send({ id: m.id, error: { code: -32000, message: 'No active conversation' } });
    if (['item/commandExecution/requestApproval', 'item/fileChange/requestApproval', 'item/permissions/requestApproval'].includes(m.method)) {
      if (this.active.fullAccess) {
        this.rpc.respond(m.id, m.method === 'item/permissions/requestApproval' ? { permissions: { fileSystem: p.permissions?.fileSystem || null, network: p.permissions?.network || null }, scope: 'turn' } : { decision: 'accept' });
        this.events.push({ type: 'permission', text: '自动接受模式：已允许执行', status: '完成' });
        return this.emit('change');
      }
      this.approvals.push({ id: m.id, method: m.method, params: p });
      return this.emit('change');
    }
    this.rpc.send({ id: m.id, error: { code: -32601, message: 'Unsupported request' } });
  }
  answer(id, result) {
    const idx = this.approvals.findIndex(x => x.id === id);
    if (idx < 0) throw new Error('该确认已过期');
    const req = this.approvals[idx];
    if (req.method === 'acp/permission') {
      const kind = result.decision === 'accept' ? 'allow_once' : result.decision === 'decline' ? 'reject_once' : null;
      const opt = (req.params.options || []).find(x => x.kind === kind);
      this.rpc.respond(id, opt ? { outcome: { outcome: 'selected', optionId: opt.optionId } } : { outcome: { outcome: 'cancelled' } });
    } else this.rpc.respond(id, result);
    this.approvals.splice(idx, 1); this.emit('change');
  }
  finish(message = '') {
    if (!this.active) return;
    const a = this.active, newImgs = this.detectNewImages(a.outDir, a.beforeSnap, a.reply.text);
    if (newImgs.length) { a.reply.images = newImgs; this.emit('generated', newImgs); }
    if (message) a.reply.text += (a.reply.text ? '\n\n' : '') + message;
    if (!a.reply.text && !newImgs.length) a.reply.text = '本轮已结束。';
    this.active = null; this.approvals = []; this.save();
  }
  async stop() {
    if (!this.active) return;
    for (const a of [...this.approvals]) try { this.answer(a.id, { decision: 'cancel' }); } catch {}
    this.active.cancelRequested = true;
    if (this.backend() === 'antigravity') { if (this.active.threadId && this.rpc) this.rpc.send({ method: 'session/cancel', params: { sessionId: this.active.threadId } }); }
    else if (this.active.turnId && this.rpc) await this.rpc.request('turn/interrupt', { threadId: this.active.threadId, turnId: this.active.turnId }).catch(() => {});
    this.emit('change');
  }
  disconnect() {
    const rpc = this.rpc; this.rpc = null; this.loaded.clear(); rpc?.close();
    this.finish('连接已断开。'); this.status = 'disconnected'; this.emit('change');
  }
  dispose() { this.disconnect(); this.removeAllListeners(); }
}

module.exports = { CanvasAgentManager, CodexRpc, AcpRpc, discoverCodex, discoverAgy };

if (require.main === module && process.argv.includes('--self-test')) {
  const assert = require('node:assert/strict');
  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-agent-test-'));
  const storage = { dir: tmpOut, data: { schema: 1, nextBackend: 'antigravity', model: '', effort: '', mode: 'workspaceWrite', acpPreferredMode: '', codexPath: '', agyPath: '', sessions: [], current: '' }, save() {} };
  const mgr = new CanvasAgentManager({ userDataDir: tmpOut, getOutputDir: () => tmpOut, getVaultId: () => 'v1', storage });
  assert.equal(mgr.backend(), 'antigravity');
  const agySid = mgr.current().id; mgr.configure('backend', 'codex'); assert.equal(mgr.backend(), 'codex'); mgr.selectSession(agySid); assert.equal(mgr.backend(), 'antigravity');
  const res = [], gen = []; mgr.on('generated', imgs => gen.push(...imgs));
  mgr.rpc = { respond: (id, val) => res.push({ id, val }), send() {}, close() {} };
  mgr.active = { session: mgr.current(), reply: { role: 'assistant', text: '', images: [] }, outDir: tmpOut, beforeSnap: scanImagesInDir(tmpOut), threadId: 't1' };
  mgr.serverRequest({ id: 7, method: 'session/request_permission', params: { sessionId: 't1', options: [{ optionId: 'yes', kind: 'allow_once' }] } });
  mgr.answer(7, { decision: 'accept' }); assert.equal(res[0].val.outcome.optionId, 'yes');
  fs.writeFileSync(path.join(tmpOut, 'edit_result.png'), Buffer.alloc(512, 1));
  mgr.finish(); assert.equal(gen.length, 1); assert.equal(gen[0].url, 'app://v1/ai-output/edit_result.png');
  fs.rmSync(tmpOut, { recursive: true, force: true });
  console.log('PASS CanvasAgentManager --self-test');
}
