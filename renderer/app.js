'use strict';
/* Photo Studio · Sooty 风格桌面多素材库引擎（支持迪士尼 IP / 鞋型分类 / 任意本地文件夹） */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const LS = {get(k, d){try{const v = localStorage.getItem('ps.' + k);return v == null ? d : JSON.parse(v);}catch{return d;}}, set(k, v){localStorage.setItem('ps.' + k, JSON.stringify(v));}};
const COLORS = {粉:'#F28DB2',红:'#E5484D',橙:'#F5A33B',黄:'#F7D046',绿:'#4CB782',蓝:'#4A8FE7',紫:'#9B6BDF',棕:'#9A6B45',黑:'#2B2B2B',灰:'#B9BDC7'};
const COLOR_ALIAS = {粉:['粉','粉色','粉红','pink'],红:['红','红色','red'],橙:['橙','橙色','橘色','orange'],黄:['黄','黄色','yellow'],绿:['绿','绿色','green'],蓝:['蓝','蓝色','blue'],紫:['紫','紫色','purple'],棕:['棕','棕色','咖啡色','brown'],黑:['黑','黑色','black'],灰:['灰','灰色','gray','grey']};
const LOOKS = {line:['线稿',['线稿','黑白线稿','line']],color:['彩色',['彩色','上色']],dup:['疑似重复',['重复','查重','疑似重复']]};
const RATIOS = {landscape:'横图',portrait:'竖图',square:'方图'};
const STATUS = {review:'待标注 / 待确认',norole:'无角色图案',ok:'已标注'};
const FOLDER_TINTS = [
  ['#dfe8f0','rgba(232,240,248,.92)','#5889b4'],
  ['#e5e1f2','rgba(237,234,248,.92)','#7c80d4'],
  ['#e0ece2','rgba(232,244,234,.92)','#6f915c'],
  ['#f2e6da','rgba(248,239,230,.92)','#bb793f'],
  ['#f0e2eb','rgba(247,236,243,.92)','#ad70c7']
];

let vault = null, profile = null, vaultsList = [];
let assets = [], byId = new Map(), catalog = {}, aliases = {roles:{}, series:{}}, vis = {}, ocrMap = {};
let primaryAlias = new Map(), seriesAlias = new Map(), primaryThumb = new Map(), dupSet = null, _codeCounts = null;
let shown = [], selected = new Set(), current = null, focusIdx = -1, lastClick = -1, edit = null, editOrig = '';
let recent = [], quickRecent = [], undoStack = [];
let activePop = null, lbOpen = false, lbScale = 1, lbX = 0, lbY = 0, lbBgIdx = 0, aiMode = false;
let randSeed = null, imgSearchHits = null, imgSearchLabel = '', imgSearchCtx = null, clipHits = null;
const COLOR_DOTS = [
  ['红','#E5484D'],['橙','#F08A38'],['黄','#F2D04B'],['绿','#4DAE68'],['青','#39AFC2'],['蓝','#4788E5'],
  ['紫','#8F5CE0'],['粉','#E36FA4'],['棕','#8A5A36'],['白','#F5F5F5'],['灰','#9EA3AE'],['黑','#1C1D20']
];
const COLOR_SPECTRUM = [
  ['#F8C9C7','#FAD7BE','#FCE9B6','#CBEFBE','#B2EFE4','#BCE2FA','#C9D4FA','#DCD0FA','#F2C7F2','#FAC8DC','#F4D4C8','#E6E8EC'],
  ['#F28B82','#F6A566','#F6D55C','#7BD36B','#4CD4B0','#57C0F5','#6FA0F5','#A982F5','#E07BE8','#F47AB4','#C78B62','#B8BCC6'],
  ['#E5484D','#E67A2E','#D9AE26','#43A047','#26A69A','#2D9CDB','#3B78E7','#8250DF','#C63AD6','#E03A8C','#9E5B30','#6E7380'],
  ['#9E2A2B','#9C4A1A','#8F6D14','#28612C','#186660','#1C5F8C','#23478F','#522E99','#7E1E8A','#8F1D58','#5C3317','#1D1E22']
];
const COLOR_NEUTRALS = ['#F8F8F8','#B8BCC4','#686D78','#18191C'];

const ui = {
  open: LS.get('groups', {smart:1, folders:1, primary:1, codes:1, dims:1, tags:0}),
  more: {}, gq: {},
  view: LS.get('view', 'justified'),
  sort: LS.get('sort', 'relevance'),
  rowH: LS.get('rowH', 190),
  cardSize: LS.get('cardSize', 196),
  bgMode: LS.get('bgMode', 'none'),
  imgRadius: LS.get('imgRadius', 8),
  gridGap: LS.get('gridGap', 10),
  sqCover: LS.get('sqCover', false),
  pocketsOpen: LS.get('pocketsOpen', true),
  fstrip: LS.get('fstrip', true)
};

const emptyF = () => ({
  series:new Set(), exSeries:new Set(),
  primary:new Set(), exPrimary:new Set(),
  codes:new Set(), exCodes:new Set(),
  colors:new Set(), hexColor:'', colorMin:15,
  formats:new Set(),
  dims:{}, // { 品牌: Set(...), 材质: Set(...) }
  tags:new Set(), exTags:new Set(),
  boards:new Set(),
  status:'', look:'', ratio:'', minRating:0, unrated:false,
  fav:false, recent:false, prefix:'', sim:''
});
let F = emptyF();
const cloneF = S => {
  const o = {};
  for(const [k, v] of Object.entries(S)){
    if(k === 'dims'){o.dims = {};for(const [dk, dv] of Object.entries(v)) o.dims[dk] = new Set(dv);}
    else o[k] = v instanceof Set ? new Set(v) : v;
  }
  return o;
};

/* ---------- 工具 ---------- */
function toast(msg){const t = $('toast');t.textContent = msg;t.classList.add('show');clearTimeout(toast.t);toast.t = setTimeout(() => t.classList.remove('show'), 2400);}
const apiBase = () => `app://${vault.id}`;
const assetURL = a => `${apiBase()}/asset?id=${encodeURIComponent(a.id)}`;
const previewURL = a => a.image ? assetURL(a) : `${apiBase()}/previews/${a.hash}.jpg`;
const mb = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const fmtDate = ms => ms ? new Date(ms).toLocaleDateString('zh-CN') : '—';
const pc = x => {x -= x >>> 1 & 0x55555555;x = (x & 0x33333333) + (x >>> 2 & 0x33333333);return ((x + (x >>> 4) & 0xF0F0F0F) * 0x1010101) >>> 24;};
const dist = (a, b) => a.h1 == null || b.h1 == null ? 99 : pc(a.h1 ^ b.h1) + pc(a.h2 ^ b.h2);
const collator = new Intl.Collator('zh-CN', {numeric:true});
const starsStr = n => n > 0 ? '★'.repeat(n) : '';
function hexToRgb(h){const m = /^#?([0-9a-f]{6})$/i.exec(h || '');if(!m) return null;const v = parseInt(m[1], 16);return [(v >> 16) & 255, (v >> 8) & 255, v & 255];}
function colorDist(a, b){const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];return Math.sqrt(dr * dr * .3 + dg * dg * .59 + db * db * .11);}
async function postJSON(path, data){const r = await fetch(apiBase() + path, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)});if(!r.ok) throw Error(await r.text());return r.json();}
function tintOf(name){let h = 0;for(let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;return FOLDER_TINTS[h % FOLDER_TINTS.length];}
const pKey = () => profile?.primaryFacet?.key || '分类';
const pPrefix = () => pKey() + ':';
function keysForPrimary(v){
  const list = aliases.roles?.[v] || aliases.categories?.[v] || aliases[v];
  const base = [v.toLowerCase(), v.replace(/^\d+/, '').toLowerCase()];
  return Array.isArray(list) ? [...new Set([...base, ...list.map(x => String(x).toLowerCase())])] : base;
}
function keysForSeries(s){
  const list = aliases.series?.[s];
  return Array.isArray(list) ? [...new Set([s.toLowerCase(), ...list.map(x => String(x).toLowerCase())])] : [s.toLowerCase()];
}
const matchKeys = (ks, q) => ks.some(k => k.includes(q));

/* ---------- 多素材库管理（Obsidian 式切换） ---------- */
async function initApp(){
  applyPrefs();
  vaultsList = await window.studio.listVaults();
  const active = await window.studio.getActiveVault();
  if(!active){
    $('vaultName').textContent = '请选择本地文件夹…';
    $('empty').hidden = false;
    $('empty').innerHTML = `<h3>欢迎使用 Photo Studio</h3><p class="muted">选择一个本地素材文件夹作为素材库打开（如迪士尼素材、鞋型分类或任意图片目录）</p><div class="tries"><button class="primary" id="firstPick">＋ 打开本地文件夹</button></div>`;
    $('firstPick').onclick = openFolderVault;
    return;
  }
  await loadVault(active.id);
}

async function loadVault(vaultId, preserveState = false){
  const v = await window.studio.switchVault(vaultId);
  if(!v) return;
  vault = v;profile = v.profile;
  document.title = `${vault.name} — Photo Studio`;
  $('vaultBadge').textContent = profile.badge || 'LIB';
  $('vaultName').textContent = vault.name;
  recent = LS.get(`recent.${vault.id}`, []);
  quickRecent = LS.get(`qrecent.${vault.id}`, []);
  if(!preserveState){
    F = emptyF();$('search').value = '';$('clearQ').hidden = true;
    selected.clear();current = null;focusIdx = -1;edit = null;undoStack = [];
    closeLightbox();$('inspBody').hidden = true;$('inspNav').hidden = true;$('inspEmpty').hidden = false;
  }
  applyProfileUI();
  await fetchVaultData(preserveState);
  vaultsList = await window.studio.listVaults();
}

function applyProfileUI(){
  $('codePopBtn').hidden = !profile.systemCode;
  $('ratingPopBtn').hidden = !profile.rating;
  $('stars').hidden = !profile.rating;
  $('bRate').hidden = !profile.rating;
  $('delBtn').hidden = !profile.allowDelete;
  $('bDel').hidden = !profile.allowDelete;
  $('quickBlock').hidden = !profile.quickTagMode;
  $('primaryEditorLabel').textContent = profile.primaryFacet?.label || '分类';
  $('batchPrimaryLabel').textContent = profile.primaryFacet?.label || '主分类';
  $('sourceEditorLabel').textContent = `${profile.sourceLabel || '文件夹'} / 收藏夹`;
  $('search').placeholder = profile.id === 'shoes'
    ? '搜鞋型 / 编号(14) / 拼音(banxie) / 材质 / 品牌…'
    : profile.id === 'disney'
      ? '搜角色 / 英文(lotso) / 拼音(cmx) / 编号(BG) / rating:>=4…'
      : '搜文件名 / 标签 / 文件夹 / 颜色 / -排除…';
}

async function fetchVaultData(keepScroll){
  try{
    const data = await fetch(`${apiBase()}/api/bootstrap`).then(r => {if(!r.ok) throw Error('读取素材库失败');return r.json();});
    vault = data.vault;profile = data.vault.profile;
    catalog = data.catalog || {};aliases = data.aliases || {};vis = data.visual || {};ocrMap = data.ocr || {};
    dupSet = null;_codeCounts = null;
    assets = data.assets || [];assets.forEach(derive);byId = new Map(assets.map(a => [a.id, a]));
    buildIndexes();
    if(current) current = byId.get(current.id) || null;
    update(keepScroll);
    if(current) inspect(current, true);
  }catch(e){toast(e.message);}
}

function derive(a){
  const pk = pPrefix(), dims = profile.dimensions || [];
  a.tags = a.tags || [];a.boards = a.boards || [];
  a.rating = Number.isInteger(a.rating) ? a.rating : (a.favorite ? 5 : 0);
  a.primaries = a.tags.filter(t => t.startsWith(pk)).map(t => t.slice(pk.length));
  a.dimMap = {};
  for(const d of dims) a.dimMap[d] = a.tags.filter(t => t.startsWith(d + ':')).map(t => t.slice(d.length + 1));
  const knownPrefixes = new Set([pKey(), ...dims, '识别状态']);
  a.custom = a.tags.filter(t => {const idx = t.indexOf(':');return idx < 0 || !knownPrefixes.has(t.slice(0, idx));});
  a.status = a.primaries.length ? 'ok' : a.tags.includes('识别状态:无角色') ? 'norole' : 'review';

  // 系统编号（仅当 profile 配置了 systemCode 时解析，只读）
  if(profile.systemCode){
    const m = a.name.match(new RegExp(profile.systemCode.pattern));
    a.code = m ? m[1] : '';a.codeNum = m ? m[1] + m[2] : '';
    const pm = profile.systemCode.prefixPattern ? a.name.match(new RegExp(profile.systemCode.prefixPattern)) : null;
    a.prefix = pm ? pm[1] : '';
  }else{a.code = '';a.codeNum = '';a.prefix = '';}

  const v = vis[a.id];
  a.w = v?.w || 400;a.h = v?.h || 400;
  a.ar = Math.max(.55, Math.min(2.15, a.w / a.h));
  a.ratio = a.w > a.h * 1.15 ? 'landscape' : a.h > a.w * 1.15 ? 'portrait' : 'square';
  a.palette = (v?.p || []).map(([hx, pct]) => ({hex:hx.toUpperCase(), pct, rgb:hexToRgb(hx)}));
  a.colors = v?.c || [];a.line = v ? v.l : null;
  if(v?.d && v.d !== '0000000000000000'){a.h1 = parseInt(v.d.slice(0, 8), 16);a.h2 = parseInt(v.d.slice(8), 16);}else a.h1 = a.h2 = null;
  a.ocr = ocrMap[a.id] || '';
  a.hasPrev = !!(a.image || a.preview);
  a.hay = [a.name, a.id, a.character, a.note, a.ocr, a.sourceUrl, a.code, ...a.tags, ...a.boards, ...a.primaries.flatMap(keysForPrimary), ...keysForSeries(a.character), ...a.colors.map(c => c + '色'), a.line ? '线稿' : ''].join(' ').toLowerCase();
}

function buildIndexes(){
  primaryAlias = new Map();seriesAlias = new Map();
  const fixed = profile.primaryFacet?.values || [];
  const allP = new Set([...fixed, ...Object.keys(aliases.roles || {}), ...assets.flatMap(a => a.primaries)]);
  for(const p of allP) for(const k of keysForPrimary(p)) if(!primaryAlias.has(k)) primaryAlias.set(k, p);
  for(const [s, keys] of Object.entries(aliases.series || {})) for(const k of keys) if(!seriesAlias.has(k)) seriesAlias.set(k.toLowerCase(), s);
  primaryThumb = new Map();
  const cands = assets.filter(a => a.hasPrev && a.primaries.length === 1).sort((x, y) => (y.code === 'CA') - (x.code === 'CA') || (x.line === true) - (y.line === true) || collator.compare(x.name, y.name));
  for(const a of cands) if(!primaryThumb.has(a.primaries[0])) primaryThumb.set(a.primaries[0], a);
  $('characterOptions').innerHTML = [...new Set(assets.map(a => a.character))].map(c => `<option value="${esc(c)}">`).join('');
}
function codeCounts(){
  if(!_codeCounts){_codeCounts = new Map();for(const a of assets) if(a.code) _codeCounts.set(a.code, (_codeCounts.get(a.code) || 0) + 1);}
  return _codeCounts;
}
function ensureDups(){
  if(dupSet) return;dupSet = new Set();
  const h = assets.filter(a => a.h1 != null);
  for(let i = 0; i < h.length; i++) for(let j = i + 1; j < h.length; j++) if(pc(h[i].h1 ^ h[j].h1) + pc(h[i].h2 ^ h[j].h2) <= 3){dupSet.add(h[i].id);dupSet.add(h[j].id);}
}

/* ---------- Obsidian 风格库切换菜单 ---------- */
async function renderVaultMenu(){
  vaultsList = await window.studio.listVaults();
  const menu = $('vaultMenu');menu.replaceChildren();
  menu.innerHTML = `<div class="vm-head"><span>切换素材库（Obsidian 模式）</span><span>${vaultsList.length} 个</span></div>`;
  for(const v of vaultsList){
    const el = document.createElement('div');el.className = 'vm-item' + (vault && v.id === vault.id ? ' on' : '');
    el.innerHTML = `<span class="v-badge">${esc(v.profile.badge || 'LIB')}</span><div class="vm-info"><strong>${esc(v.name)}</strong><small title="${esc(v.root)}">${esc(v.root)}</small></div>
<div class="vm-acts"><button class="ibtn xs" data-act="win" title="在新窗口打开">↗</button>${vaultsList.length > 1 ? '<button class="ibtn xs danger" data-act="rm" title="从列表移除（不删文件）">✕</button>' : ''}</div>`;
    el.onclick = async e => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if(act === 'win'){e.stopPropagation();menu.hidden = true;await window.studio.openNewWindow(v.id);return;}
      if(act === 'rm'){e.stopPropagation();await window.studio.removeVault(v.id);renderVaultMenu();return;}
      menu.hidden = true;if(v.id !== vault?.id) await loadVault(v.id);
    };
    menu.append(el);
  }
  const div = document.createElement('div');div.className = 'vm-div';menu.append(div);
  const openBtn = document.createElement('button');openBtn.className = 'vm-open';openBtn.textContent = '＋ 打开本地文件夹作为素材库…';
  openBtn.onclick = () => {menu.hidden = true;openFolderVault();};
  menu.append(openBtn);
}
async function openFolderVault(){
  const v = await window.studio.openFolderVault();
  if(v) await loadVault(v.id);
}
$('vaultSwitchBtn').onclick = async e => {
  e.stopPropagation();
  const menu = $('vaultMenu');
  if(!menu.hidden){menu.hidden = true;return;}
  await renderVaultMenu();menu.hidden = false;
};
document.addEventListener('click', e => {
  if(!$('vaultMenu').hidden && !e.target.closest('.vault-bar')) $('vaultMenu').hidden = true;
});

/* 库设置弹窗 */
$('vaultSettingsBtn').onclick = () => {
  if(!vault) return;
  $('vsPath').textContent = vault.root;
  $('vsName').value = vault.name;
  $('vsProfile').value = vault.profileId || profile.id;
  $('vsAllowDelete').checked = !!profile.allowDelete;
  $('vaultSettingsDialog').showModal();
};
$('vsClose').onclick = () => $('vaultSettingsDialog').close();
$('vsSave').onclick = async () => {
  await window.studio.updateVault(vault.id, {
    name: $('vsName').value.trim(),
    profileId: $('vsProfile').value,
    allowDelete: $('vsAllowDelete').checked
  });
  $('vaultSettingsDialog').close();
  await loadVault(vault.id);
  toast('素材库设置已更新');
};

/* ---------- 搜索与筛选（支持同维度 OR + 跨维度 AND） ---------- */
const rawTerms = () => $('search').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
function parseQueryToken(t){
  let m;
  if((m = /^(?:rating|star):([><=]{0,2})(\d)$/.exec(t))) return {kind:'rating', op:m[1] || '>=', val:+m[2]};
  if((m = /^size:([><])(\d+(?:\.\d+)?)(kb|mb)$/.exec(t))) return {kind:'size', op:m[1], bytes:+m[2] * (m[3] === 'mb' ? 1048576 : 1024)};
  if((m = /^ratio:(landscape|portrait|square)$/.exec(t))) return {kind:'ratio', val:m[1]};
  if((m = /^color:(#[0-9a-f]{6})$/.exec(t))) return {kind:'hex', val:m[1], rgb:hexToRgb(m[1])};
  if((m = /^code:([a-z]{2,3})$/.exec(t))) return {kind:'code', val:m[1].toUpperCase()};
  if(t.startsWith('-') && t.length > 1) return {kind:'neg', val:t.slice(1)};
  return {kind:'text', val:t};
}
function entityOf(t){
  if(primaryAlias.has(t)) return {type:'primary', value:primaryAlias.get(t)};
  if(seriesAlias.has(t) && assets.some(a => a.character === seriesAlias.get(t))) return {type:'series', value:seriesAlias.get(t)};
  if(profile.systemCode){
    const up = t.toUpperCase();if(codeCounts().has(up)) return {type:'codes', value:up};
    if(/^\d{5,}$/.test(t) && assets.some(a => a.prefix === t)) return {type:'prefix', value:t};
  }
  for(const [c, ks] of Object.entries(COLOR_ALIAS)) if(ks.includes(t)) return {type:'colors', value:c};
  for(const [k, [, ks]] of Object.entries(LOOKS)) if(ks.includes(t)) return {type:'look', value:k};
  if(assets.some(a => a.ext === t)) return {type:'formats', value:t};
  return null;
}
function addFilter(type, value){if(F[type] instanceof Set) F[type].add(value);else F[type] = value;}
function convertTerms(){
  const rest = [];
  for(const raw of $('search').value.trim().split(/\s+/).filter(Boolean)){
    const t = raw.toLowerCase(), p = parseQueryToken(t);
    if(p.kind === 'rating'){F.minRating = p.val;continue;}
    if(p.kind === 'ratio'){F.ratio = p.val;continue;}
    if(p.kind === 'hex'){F.hexColor = p.val.toUpperCase();continue;}
    if(p.kind === 'code'){F.codes.add(p.val);continue;}
    const e = t.startsWith('-') ? null : entityOf(t);
    e ? addFilter(e.type, e.value) : rest.push(raw);
  }
  pushHistory($('search').value.trim());
  $('search').value = rest.join(' ');$('clearQ').hidden = !$('search').value;
}
function matchHex(a, targetRgb, minPct){
  if(!targetRgb || !a.palette.length) return false;
  let share = 0;for(const sw of a.palette) if(sw.rgb && colorDist(sw.rgb, targetRgb) <= 52) share += sw.pct;
  return share >= minPct;
}
/* AI 一句话描述画面语义理解与打分（本地毫秒级解析：角色/鞋型 + 颜色氛围 + 构图/线稿/材质/场景） */
function aiScore(a, sentence){
  const q = sentence.trim().toLowerCase();if(!q) return 1;
  let s = 0, req = 0;
  // 1. 角色 / 鞋型 / 系列 / 别名识别
  for(const [k, v] of primaryAlias){
    if(k.length >= 2 && q.includes(k)){req++;if(a.primaries.includes(v)) s += 10;}
  }
  for(const [k, v] of seriesAlias){
    if(k.length >= 2 && q.includes(k)){req++;if(a.character === v) s += 6;}
  }
  // 2. 颜色与色调氛围
  const colorHints = [
    [/粉|粉红|蜜桃|少女|pink/, '粉'], [/红|大红|酒红|朱红|red/, '红'], [/橙|橘|暖橙|orange/, '橙'],
    [/黄|鹅黄|金黄|柠檬|yellow/, '黄'], [/绿|草绿|薄荷|青绿|green/, '绿'], [/蓝|天蓝|海蓝|藏蓝|青|blue/, '蓝'],
    [/紫|薰衣草|香芋|purple/, '紫'], [/棕|咖|大地|复古棕|brown/, '棕'], [/黑|暗黑|深黑|black/, '黑'], [/灰|银灰|水泥|gray/, '灰']
  ];
  for(const [re, fam] of colorHints){
    if(re.test(q)){req++;if(a.colors.includes(fam)) s += 6;}
  }
  if(/暖色|温暖|暖调|warm/.test(q)){req++;if(a.colors.some(c => ['红','橙','黄','粉','棕'].includes(c))) s += 5;}
  if(/冷色|清爽|冷调|cool/.test(q)){req++;if(a.colors.some(c => ['蓝','绿','紫','灰'].includes(c))) s += 5;}
  if(/深色|暗色|暗调|dark/.test(q)){req++;if(a.palette.some(p => p.rgb && (p.rgb[0] + p.rgb[1] + p.rgb[2]) < 240)) s += 5;}
  if(/浅色|明亮|淡雅|马卡龙|糖果|pastel|light/.test(q)){req++;if(a.palette.some(p => p.rgb && (p.rgb[0] + p.rgb[1] + p.rgb[2]) > 540)) s += 5;}
  // 3. 画面风格 / 构图 / 数量 / 材质
  if(/线稿|简笔画|黑白线|素描|outline|line/.test(q)){req++;if(a.line === true) s += 8;}
  if(/彩图|彩色|上色|color/.test(q)){req++;if(a.line === false) s += 4;}
  if(/横图|横版|宽图|landscape/.test(q)){req++;if(a.ratio === 'landscape') s += 5;}
  if(/竖图|竖版|长图|portrait/.test(q)){req++;if(a.ratio === 'portrait') s += 5;}
  if(/方图|正方形|square/.test(q)){req++;if(a.ratio === 'square') s += 5;}
  if(/多人|合照|同框|群像/.test(q)){req++;if(a.primaries.length >= 2) s += 6;}
  if(/单人|单角色|独自/.test(q)){req++;if(a.primaries.length === 1) s += 5;}
  if(/背景|场景|海报/.test(q)){req++;if(a.code === 'BG') s += 6;}
  if(/图标|头像|徽章|贴纸/.test(q)){req++;if(a.code === 'IC' || a.code === 'SB') s += 6;}
  if(/图案|满印|纹样|平铺/.test(q)){req++;if(a.code === 'PN' || a.tags.some(t => /图案|纹样/.test(t))) s += 6;}
  // 4. 关键词直接命中文件名 / 标签 / 备注
  const words = q.replace(/[，。！？、的了一个张只双件款]+/g, ' ').split(/\s+/).filter(w => w.length >= 2);
  for(const w of words){if(a.hay.includes(w)) s += 5;}
  if(req === 0) return a.hay.includes(q) ? 8 : s;
  return s;
}
function match(a, skip, S = F, T = rawTerms()){
  const isOR = profile.filterLogic === 'sameDimOR_crossDimAND';
  if(skip !== 'series'){
    if(S.series.size && !S.series.has(a.character)) return false;
    if(S.exSeries.size && S.exSeries.has(a.character)) return false;
  }
  if(skip !== 'primary'){
    if(S.primary.size){
      if(isOR){if(!a.primaries.some(r => S.primary.has(r))) return false;}
      else{for(const r of S.primary) if(!a.primaries.includes(r)) return false;}
    }
    if(S.exPrimary.size){for(const r of S.exPrimary) if(a.primaries.includes(r)) return false;}
  }
  if(skip !== 'codes'){
    if(S.codes.size && !S.codes.has(a.code)) return false;
    if(S.exCodes.size && S.exCodes.has(a.code)) return false;
  }
  if(skip !== 'colors'){
    if(S.colors.size && !a.colors.some(c => S.colors.has(c))) return false;
    if(S.hexColor && !matchHex(a, hexToRgb(S.hexColor), S.colorMin)) return false;
  }
  if(skip !== 'formats' && S.formats.size && !S.formats.has(a.ext)) return false;
  for(const [d, set] of Object.entries(S.dims)){
    if(skip === 'dim:' + d || !set.size) continue;
    const vals = a.dimMap[d] || [];
    if(!vals.some(v => set.has(v))) return false;
  }
  if(skip !== 'tags'){
    if(S.tags.size){for(const t of S.tags) if(!a.custom.includes(t)) return false;}
    if(S.exTags.size){for(const t of S.exTags) if(a.custom.includes(t)) return false;}
  }
  if(skip !== 'boards' && S.boards.size && !a.boards.some(b => S.boards.has(b))) return false;
  if(skip !== 'status' && S.status && a.status !== S.status) return false;
  if(skip !== 'ratio' && S.ratio && a.ratio !== S.ratio) return false;
  if(skip !== 'rating'){
    if(S.unrated && a.rating > 0) return false;
    if(S.minRating > 0 && a.rating < S.minRating) return false;
  }
  if(skip !== 'look' && S.look){
    if(S.look === 'line' && a.line !== true) return false;
    if(S.look === 'color' && a.line !== false) return false;
    if(S.look === 'dup'){ensureDups();if(!dupSet.has(a.id)) return false;}
  }
  if(skip !== 'fav' && S.fav && !(a.favorite || a.rating >= 4)) return false;
  if(skip !== 'recent' && S.recent && !recent.includes(a.id)) return false;
  if(skip !== 'prefix' && S.prefix && a.prefix !== S.prefix) return false;
  if(skip !== 'sim' && S.sim){const b = byId.get(S.sim);if(!b || a === b || dist(a, b) > 14) return false;}
  if(imgSearchHits && !imgSearchHits.has(a.id)) return false;
  if(aiMode && T.length){
    if(clipHits && clipHits.has(a.id)) return true;
    return aiScore(a, $('search').value) > 0;
  }
  for(const raw of T){
    const p = parseQueryToken(raw);
    if(p.kind === 'rating'){if(p.op === '>=' && a.rating < p.val) return false;if(p.op === '>' && a.rating <= p.val) return false;if(p.op === '<=' && a.rating > p.val) return false;if(p.op === '=' && a.rating !== p.val) return false;}
    else if(p.kind === 'size'){if(p.op === '>' ? a.size <= p.bytes : a.size >= p.bytes) return false;}
    else if(p.kind === 'ratio'){if(a.ratio !== p.val) return false;}
    else if(p.kind === 'hex'){if(!matchHex(a, p.rgb, S.colorMin)) return false;}
    else if(p.kind === 'code'){if(a.code !== p.val) return false;}
    else if(p.kind === 'neg'){if(a.hay.includes(p.val)) return false;}
    else if(!a.hay.includes(p.val)) return false;
  }
  return true;
}
function facet(group, key){
  const m = new Map();for(const a of assets) if(match(a, group)) for(const v of key(a)) m.set(v, (m.get(v) || 0) + 1);return m;
}
const sorted = (m, keep = []) => [...new Set([...keep, ...m.keys()])].map(v => [v, m.get(v) || 0]).sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]));

function compute(){
  const T = rawTerms();
  shown = assets.filter(a => match(a, null, F, T));
  const simA = F.sim && byId.get(F.sim), byName = (x, y) => collator.compare(x.name, y.name);
  if(simA) shown.sort((x, y) => dist(x, simA) - dist(y, simA));
  else if(imgSearchHits) shown.sort((x, y) => (imgSearchHits.get(y.id) || 0) - (imgSearchHits.get(x.id) || 0));
  else if(randSeed){shown.sort((x, y) => (randSeed.get(x.id) || 0) - (randSeed.get(y.id) || 0));}
  else if(aiMode && T.length){
    const q = $('search').value, sc = new Map(shown.map(a => [a, (clipHits?.get(a.id) || 0) * 35 + aiScore(a, q)]));
    shown.sort((x, y) => sc.get(y) - sc.get(x) || byName(x, y));
  }
  else if(ui.sort === 'size') shown.sort((x, y) => y.size - x.size);
  else if(ui.sort === 'mtime') shown.sort((x, y) => (y.mtime || 0) - (x.mtime || 0));
  else if(ui.sort === 'rating') shown.sort((x, y) => y.rating - x.rating || byName(x, y));
  else if(ui.sort === 'code') shown.sort((x, y) => (!x.code) - (!y.code) || x.code.localeCompare(y.code) || collator.compare(x.codeNum, y.codeNum) || byName(x, y));
  else if(ui.sort === 'recent'){const ix = id => {const i = recent.indexOf(id);return i < 0 ? 1e9 : i;};shown.sort((x, y) => ix(x.id) - ix(y.id) || byName(x, y));}
  else if(ui.sort === 'name') shown.sort(byName);
  else{
    const sc = new Map(shown.map(a => {
      let s = (a.hasPrev ? .5 : 0) + a.rating * .12;
      const n = a.name.toLowerCase();
      for(const t of T){if(t.startsWith('-')) continue;if(n.includes(t)) s += 3;if(a.primaries.some(r => keysForPrimary(r).includes(t))) s += 4;}
      return [a, s];
    }));
    shown.sort((x, y) => sc.get(y) - sc.get(x) || byName(x, y));
  }
}

/* ---------- 胶囊与范围 ---------- */
function pillList(S = F){
  const P = [];
  const addSet = (k, label, neg = false) => S[k].forEach(v => P.push({label:label(v), neg, drop:X => X[k].delete(v)}));
  addSet('series', v => v);addSet('exSeries', v => '排除 ' + v, true);
  addSet('primary', v => v);addSet('exPrimary', v => '排除 ' + v, true);
  addSet('codes', v => '编号 ' + v);addSet('exCodes', v => '排除 ' + v, true);
  addSet('colors', v => v + '色');
  if(S.hexColor) P.push({label:`${S.hexColor} ≥${S.colorMin}%`, drop:X => X.hexColor = ''});
  addSet('formats', v => v.toUpperCase());
  for(const [d, set] of Object.entries(S.dims)) set.forEach(v => P.push({label:`${d}:${v}`, drop:X => X.dims[d]?.delete(v)}));
  addSet('tags', v => v);addSet('exTags', v => '排除 ' + v, true);
  addSet('boards', v => '📁 ' + v);
  if(S.status) P.push({label:STATUS[S.status], drop:X => X.status = ''});
  if(S.look) P.push({label:LOOKS[S.look][0], drop:X => X.look = ''});
  if(S.ratio) P.push({label:RATIOS[S.ratio], drop:X => X.ratio = ''});
  if(S.minRating > 0) P.push({label:`★ ≥ ${S.minRating}`, drop:X => X.minRating = 0});
  if(S.unrated) P.push({label:'未评分', drop:X => X.unrated = false});
  if(S.fav) P.push({label:'星标 / 高分', drop:X => X.fav = false});
  if(S.recent) P.push({label:'最近查看', drop:X => X.recent = false});
  if(S.prefix) P.push({label:'前缀 ' + S.prefix, drop:X => X.prefix = ''});
  if(S.sim){const b = byId.get(S.sim);P.push({label:'相似于 ' + (b ? b.name : ''), drop:X => X.sim = ''});}
  if(imgSearchHits) P.push({label:'以图搜图: ' + imgSearchLabel, drop:() => {imgSearchHits = null;imgSearchLabel = '';}});
  if(randSeed) P.push({label:'随机灵感', drop:() => {randSeed = null;}});
  return P;
}
function scopeTitle(){
  if(F.sim) return '相似素材';
  if(F.series.size === 1 && !F.primary.size) return [...F.series][0];
  if(F.primary.size === 1 && !F.series.size) return [...F.primary][0];
  if(F.boards.size === 1) return [...F.boards][0];
  if(F.status) return STATUS[F.status];
  if(F.fav) return '星标 / 高分';
  if(F.recent) return '最近查看';
  if(F.look === 'dup') return '疑似重复';
  return '全部';
}
function renderPills(){
  const P = pillList(), T = rawTerms(), wrap = $('pillsWrap'), box = $('pills');
  box.replaceChildren();
  for(const p of P){const b = document.createElement('button');b.className = 'pill-tag' + (p.neg ? ' neg' : '');b.innerHTML = `${esc(p.label)}<i>✕</i>`;b.onclick = () => {p.drop(F);update();};box.append(b);}
  for(const t of T){const b = document.createElement('button');b.className = 'pill-tag' + (t.startsWith('-') ? ' neg' : '');b.innerHTML = `${esc(t.replace(/^-/, ''))}<i>✕</i>`;b.onclick = () => {$('search').value = T.filter(x => x !== t).join(' ');$('clearQ').hidden = !$('search').value;update();};box.append(b);}
  if(P.length + T.length > 1){const c = document.createElement('button');c.className = 'pill-tag clear';c.textContent = '清空全部';c.onclick = clearAll;box.append(c);}
  wrap.hidden = !(P.length + T.length);
  $('scopeName').textContent = scopeTitle();
  $('count').textContent = shown.length.toLocaleString();
  document.querySelector('[data-pop="color"]').classList.toggle('on', !!(F.colors.size || F.hexColor));
  document.querySelector('[data-pop="primary"]').classList.toggle('on', !!(F.primary.size || F.exPrimary.size));
  $('codePopBtn').classList.toggle('on', !!(F.codes.size || F.exCodes.size || F.prefix));
  $('ratingPopBtn').classList.toggle('on', !!(F.minRating || F.unrated));
  document.querySelector('[data-pop="format"]').classList.toggle('on', !!(F.formats.size || F.ratio || F.look));
}
function clearAll(){F = emptyF();imgSearchHits = null;imgSearchLabel = '';imgSearchCtx = null;$('imgSearchChip').hidden = true;clipHits = null;randSeed = null;$('search').value = '';$('clearQ').hidden = true;closePop();update();}

/* ---------- 左侧导航栏 ---------- */
function toggleSet(incKey, exKey, val, exclude){
  const inc = F[incKey], ex = F[exKey];
  if(exclude){inc.delete(val);ex.has(val) ? ex.delete(val) : ex.add(val);toast(ex.has(val) ? `已排除「${val}」` : `取消排除「${val}」`);}
  else{ex.delete(val);inc.has(val) ? inc.delete(val) : inc.add(val);}
  update();
}
function sec(key, title, fill){
  const d = document.createElement('details');d.className = 'ssec';d.open = !!ui.open[key];
  d.innerHTML = `<summary>${title}</summary><div class="sbody"></div>`;
  d.ontoggle = () => {ui.open[key] = d.open ? 1 : 0;LS.set('groups', ui.open);};
  const body = d.querySelector('.sbody');const paint = () => {body.replaceChildren();fill(body, paint);};paint();return d;
}
function avatarHTML(r){
  const a = primaryThumb.get(r);
  return a ? `<span class="av"><img loading="lazy" src="${esc(previewURL(a))}" alt=""></span>` : `<span class="av">${esc(r.replace(/^\d+/, '').slice(0, 1))}</span>`;
}
function renderSidebar(){
  const side = $('sideBody'), top = side.scrollTop;side.replaceChildren();
  const nav = document.createElement('div');nav.className = 'snav';
  const core = [
    ['全部', assets.length, '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>', () => !pillList().length && !rawTerms().length, clearAll],
    [profile.id === 'shoes' ? '未标注鞋型' : '待确认', assets.filter(a => a.status === 'review').length, '<circle cx="12" cy="12" r="9"/><path d="M12 8v4m0 4h.01"/>', () => F.status === 'review', () => {F = emptyF();F.status = 'review';update();}],
    ['最近查看', recent.filter(id => byId.has(id)).length, '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', () => F.recent, () => {F = emptyF();F.recent = true;ui.sort = 'recent';update();}],
    ['星标 / 高分', assets.filter(a => a.favorite || a.rating >= 4).length, '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.9z"/>', () => F.fav, () => {F = emptyF();randSeed = null;F.fav = true;update();}],
    ['随机灵感', assets.length, '<path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>', () => !!randSeed, () => {F = emptyF();randSeed = new Map(assets.map(a => [a.id, Math.random()]));update();toast('已随机打乱灵感顺序');}],
    ['疑似重复', dupSet ? dupSet.size : '…', '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 012-2h10"/>', () => F.look === 'dup', () => {F = emptyF();randSeed = null;F.look = 'dup';update();}]
  ];
  if(profile.id === 'disney') core.push(['无角色图案', assets.filter(a => a.status === 'norole').length, '<path d="M4 6h16M4 12h10M4 18h7"/>', () => F.status === 'norole', () => {F = emptyF();F.status = 'norole';update();}]);
  for(const [label, n, svg, on, act] of core){
    const b = document.createElement('button');b.className = 'srow' + (on() ? ' on' : '');
    b.innerHTML = `<span class="sico-row"><svg viewBox="0 0 24 24">${svg}</svg></span><span>${label}</span><b>${typeof n === 'number' ? n.toLocaleString() : n}</b>`;
    b.onclick = act;nav.append(b);
  }
  side.append(nav);

  // 智能收藏夹
  side.append(sec('smart', '智能收藏夹', g => {
    const bm = facet('boards', a => a.boards);
    for(const [v, n] of sorted(bm, [...F.boards])){
      const b = document.createElement('button');b.className = 'srow' + (F.boards.has(v) ? ' on' : '');
      b.innerHTML = `<span class="sico-row">📁</span><span>${esc(v)}</span><b>${n}</b>`;
      b.onclick = () => {F.boards.has(v) ? F.boards.delete(v) : F.boards.add(v);update();};g.append(b);
    }
    const sk = `saved.${vault.id}`, saved = LS.get(sk, []);
    for(const [i, s] of saved.entries()){
      const b = document.createElement('button');b.className = 'srow';
      b.innerHTML = `<span class="sico-row">✦</span><span>${esc(s.name)}</span><span class="sdel" title="删除">✕</span>`;
      b.onclick = e => {if(e.target.classList.contains('sdel')){saved.splice(i, 1);LS.set(sk, saved);renderSidebar();return;}applySaved(s.state);};
      g.append(b);
    }
    const add = document.createElement('button');add.className = 'smore';add.textContent = '＋ 保存当前筛选';
    add.onclick = () => {
      if(!pillList().length && !rawTerms().length) return toast('请先设置搜索或筛选条件');
      const name = prompt('智能收藏夹名称：', pillList().map(p => p.label).concat(rawTerms()).join(' · '));
      if(!name) return;saved.push({name:name.trim(), state:serializeState()});LS.set(sk, saved);renderSidebar();toast('已保存智能收藏夹');
    };
    g.append(add);
  }));

  // 来源文件夹（支持拖入导入到该文件夹 + 右键排除）
  side.append(sec('folders', profile.sourceLabel || '文件夹', g => {
    const entries = sorted(facet('series', a => [a.character]), [...F.series, ...F.exSeries]);
    const list = ui.more.folders ? entries : entries.slice(0, 12);
    for(const [v, n] of list){
      const [, , dot] = tintOf(v);
      const rawFolder = assets.find(a => a.character === v)?.source || v;
      const b = document.createElement('button');
      b.className = 'srow' + (F.series.has(v) ? ' on' : '') + (F.exSeries.has(v) ? ' excl' : '');
      b.title = `${v}（右键排除 · 可拖入文件到此目录）`;
      b.innerHTML = `<span class="sdot" style="background:${dot}"></span><span>${esc(v)}</span><b>${n}</b>`;
      b.onclick = () => toggleSet('series', 'exSeries', v, false);
      b.oncontextmenu = e => {e.preventDefault();toggleSet('series', 'exSeries', v, true);};
      // 拖入导入到此文件夹
      b.ondragover = e => {if(e.dataTransfer.types.includes('Files')){e.preventDefault();b.classList.add('dragover');}};
      b.ondragleave = () => b.classList.remove('dragover');
      b.ondrop = async e => {e.preventDefault();e.stopPropagation();b.classList.remove('dragover');await handleDropImport(e.dataTransfer.files, rawFolder === '根目录' ? '' : rawFolder);};
      g.append(b);
    }
    if(entries.length > 12){
      const m = document.createElement('button');m.className = 'smore';
      m.textContent = ui.more.folders ? '收起' : `展开全部 ${entries.length} 项`;
      m.onclick = () => {ui.more.folders = !ui.more.folders;renderSidebar();};g.append(m);
    }
  }));

  // 主分类（迪士尼=角色，鞋型=32个固定顺序小分类）
  side.append(sec('primary', profile.primaryFacet?.label || '分类', (g, paint) => {
    const inp = document.createElement('input');inp.className = 'ssearch';inp.placeholder = `搜${profile.primaryFacet?.label || '分类'}…`;inp.value = ui.gq.primary || '';
    inp.oninput = () => {ui.gq.primary = inp.value;paint();const n = g.querySelector('.ssearch');n.focus();n.setSelectionRange(n.value.length, n.value.length);};
    g.append(inp);
    const q = (ui.gq.primary || '').trim().toLowerCase(), m = facet('primary', a => a.primaries);
    let names;
    if(profile.primaryFacet?.fixedOrder && profile.primaryFacet.values){
      // 严格保持鞋型 32 个小分类原样顺序
      names = [...profile.primaryFacet.values, ...[...m.keys()].filter(k => !profile.primaryFacet.values.includes(k))];
    }else{
      names = [...new Set([...F.primary, ...F.exPrimary, ...m.keys()])].sort((a, b) => (F.primary.has(b) - F.primary.has(a)) || ((m.get(b) || 0) - (m.get(a) || 0)) || collator.compare(a, b));
    }
    if(q) names = names.filter(r => matchKeys(keysForPrimary(r), q));
    const lim = profile.primaryFacet?.fixedOrder ? 32 : (q ? 30 : 12);
    const show = ui.more.primary ? names : names.slice(0, lim);
    const box = document.createElement('div');box.className = 'stags';
    for(const r of show){
      const n = m.get(r) || 0, b = document.createElement('button');
      b.className = 'stag' + (F.primary.has(r) ? ' on' : '') + (F.exPrimary.has(r) ? ' excl' : '');
      b.title = `${r} · ${n}（右键排除）`;
      b.innerHTML = `${avatarHTML(r)}<span>${esc(r.replace(/（.*$/, ''))}</span><b>${n}</b>`;
      b.onclick = () => toggleSet('primary', 'exPrimary', r, false);
      b.oncontextmenu = e => {e.preventDefault();toggleSet('primary', 'exPrimary', r, true);};
      box.append(b);
    }
    g.append(box);
    if(names.length > lim){
      const mb = document.createElement('button');mb.className = 'smore';
      mb.textContent = ui.more.primary ? '收起' : `展开全部 ${names.length} 项`;
      mb.onclick = () => {ui.more.primary = !ui.more.primary;renderSidebar();};g.append(mb);
    }
  }));

  // 迪士尼系统编号（原样保留）
  if(profile.systemCode){
    side.append(sec('codes', profile.systemCode.label || '系统编号', g => {
      const entries = sorted(facet('codes', a => a.code ? [a.code] : []), [...F.codes, ...F.exCodes]);
      const box = document.createElement('div');box.className = 'stags';
      for(const [c, n] of entries){
        const b = document.createElement('button');
        b.className = 'stag mono' + (F.codes.has(c) ? ' on' : '') + (F.exCodes.has(c) ? ' excl' : '');
        b.title = `系统编号 ${c}（原样保留 · 右键排除）`;
        b.innerHTML = `<span>${esc(c)}</span><b>${n}</b>`;
        b.onclick = () => toggleSet('codes', 'exCodes', c, false);
        b.oncontextmenu = e => {e.preventDefault();toggleSet('codes', 'exCodes', c, true);};
        box.append(b);
      }
      g.append(box);
    }));
  }

  // 多维度标签（鞋型：品牌/风格/材质/工艺/季节/区域；迪士尼：内容）
  for(const d of (profile.dimensions || [])){
    const dm = facet('dim:' + d, a => a.dimMap[d] || []), cur = F.dims[d] || new Set();
    if(!dm.size && !cur.size) continue;
    side.append(sec('dim_' + d, d, g => {
      const box = document.createElement('div');box.className = 'stags';
      for(const [v, n] of sorted(dm, [...cur]).slice(0, 16)){
        const b = document.createElement('button');b.className = 'stag' + (cur.has(v) ? ' on' : '');
        b.innerHTML = `<span class="sdot" style="background:var(--w-accent)"></span><span>${esc(v)}</span><b>${n}</b>`;
        b.onclick = () => {if(!F.dims[d]) F.dims[d] = new Set();F.dims[d].has(v) ? F.dims[d].delete(v) : F.dims[d].add(v);update();};
        box.append(b);
      }
      g.append(box);
    }));
  }

  // 自定义标签
  const tm = facet('tags', a => a.custom);
  if(tm.size || F.tags.size){
    side.append(sec('tags', '其他标签', g => {
      const box = document.createElement('div');box.className = 'stags';
      for(const [t, n] of sorted(tm, [...F.tags, ...F.exTags]).slice(0, 16)){
        const b = document.createElement('button');
        b.className = 'stag' + (F.tags.has(t) ? ' on' : '') + (F.exTags.has(t) ? ' excl' : '');
        b.innerHTML = `<span class="sdot" style="background:var(--w-side-faint)"></span><span>${esc(t)}</span><b>${n}</b>`;
        b.onclick = () => toggleSet('tags', 'exTags', t, false);
        b.oncontextmenu = e => {e.preventDefault();toggleSet('tags', 'exTags', t, true);};
        box.append(b);
      }
      g.append(box);
    }));
  }
  side.scrollTop = top;
}

/* ---------- 文件夹口袋卡片 ---------- */
function renderPockets(){
  const wrap = $('pocketsWrap'), box = $('pockets');
  const inAll = !pillList().length && !rawTerms().length;
  const inOneSeries = F.series.size === 1 && !F.primary.size && !rawTerms().length;
  if(!inAll && !inOneSeries){wrap.hidden = true;return;}
  let items = [];
  if(inAll){
    $('pocketsTitle').textContent = (profile.sourceLabel || '文件夹') + '口袋';
    const bySer = new Map();
    for(const a of assets){let arr = bySer.get(a.character);if(!arr) bySer.set(a.character, arr = []);arr.push(a);}
    items = [...bySer].sort((a, b) => b[1].length - a[1].length).slice(0, 8).map(([name, list]) => ({
      name, count:list.length, thumbs:list.filter(a => a.hasPrev).slice(0, 3), on:() => {F.series.add(name);update();}
    }));
  }else{
    const ser = [...F.series][0];
    $('pocketsTitle').textContent = `${ser} · ${profile.primaryFacet?.label || '分类'}`;
    const byP = new Map();
    for(const a of shown) for(const r of a.primaries){let arr = byP.get(r);if(!arr) byP.set(r, arr = []);arr.push(a);}
    items = [...byP].filter(([, l]) => l.length >= 2).sort((a, b) => b[1].length - a[1].length).slice(0, 8).map(([name, list]) => ({
      name, count:list.length, thumbs:list.filter(a => a.hasPrev).slice(0, 3), on:() => {F.primary.add(name);update();}
    }));
  }
  if(!items.length){wrap.hidden = true;return;}
  wrap.hidden = false;
  box.classList.toggle('collapsed', !ui.pocketsOpen);
  $('pocketsToggle').textContent = ui.pocketsOpen ? '收起' : `展开 (${items.length})`;
  box.replaceChildren();
  for(const it of items){
    const [back, front] = tintOf(it.name);
    const el = document.createElement('div');el.className = 'pocket';
    el.style.setProperty('--pk-back', back);el.style.setProperty('--pk-front', front);
    const sheets = [0, 1, 2].map(k => it.thumbs[k] ? `<div class="pk-sheet s${k + 1}"><img loading="lazy" src="${esc(previewURL(it.thumbs[k]))}" alt=""></div>` : '').join('');
    el.innerHTML = `<div class="pk-body"><div class="pk-sheets">${sheets}</div><div class="pk-front"><span class="pk-cnt">${it.count.toLocaleString()}</span></div></div><span class="pk-name" title="${esc(it.name)}">${esc(it.name)}</span>`;
    el.onclick = it.on;box.append(el);
  }
}
$('pocketsToggle').onclick = () => {ui.pocketsOpen = !ui.pocketsOpen;LS.set('pocketsOpen', ui.pocketsOpen);renderPockets();requestAnimationFrame(layoutGrid);};

/* ---------- 虚拟滚动引擎（等高瀑布流 / 等宽瀑布流 / 规整方格 / 标准卡片 / 列表） ---------- */
const V = {cols:1, rowH:0, cardH:0, first:-1, last:-1, rows:[], witems:[]};
function layoutGrid(){
  const sc = $('scroller'), W = Math.max(240, sc.clientWidth - 36), g = $('grid');g.style.transform = '';
  if(ui.view === 'justified'){
    const gap = ui.gridGap, target = ui.rowH, rows = [];
    let row = [], sum = 0, y = 0;
    for(let i = 0; i < shown.length; i++){
      const ar = shown[i].ar;row.push({i, ar});sum += ar;
      const avail = W - gap * (row.length - 1);
      if(sum * target >= avail){
        const h = Math.max(100, Math.min(target * 1.45, avail / sum));let x = 0;
        const placed = row.map((it, k) => {const w = k === row.length - 1 ? Math.max(40, W - x) : Math.round(h * it.ar);const o = {i:it.i, x, y, w, h:Math.round(h)};x += w + gap;return o;});
        rows.push({y, h:Math.round(h), items:placed});y += Math.round(h) + gap;row = [];sum = 0;
      }
    }
    if(row.length){
      const h = Math.round(target);let x = 0;
      const placed = row.map(it => {const w = Math.min(W - x, Math.round(h * it.ar));const o = {i:it.i, x, y, w, h};x += w + gap;return o;});
      rows.push({y, h, items:placed});y += h + gap;
    }
    V.rows = rows;V.witems = [];V.cols = rows[0]?.items.length || 4;
    $('spacer').style.height = Math.max(0, y) + 'px';
    g.className = 'grid';g.style.gridTemplateColumns = '';g.style.gridAutoRows = '';g.style.gap = '';
  }else if(ui.view === 'waterfall'){
    const gap = ui.gridGap, cols = Math.max(2, Math.floor((W + gap) / (ui.cardSize + gap)));
    const cw = (W - (cols - 1) * gap) / cols;
    const colY = new Array(cols).fill(0), items = [];
    for(let i = 0; i < shown.length; i++){
      let c = 0;for(let k = 1; k < cols; k++) if(colY[k] < colY[c]) c = k;
      const h = Math.max(84, Math.min(cw * 2.2, Math.round(cw / shown[i].ar)));
      items.push({i, x:Math.round(c * (cw + gap)), y:colY[c], w:Math.round(cw), h});
      colY[c] += h + gap;
    }
    V.witems = items;V.rows = [];V.cols = cols;
    $('spacer').style.height = Math.max(0, ...colY) + 'px';
    g.className = 'grid';g.style.gridTemplateColumns = '';g.style.gridAutoRows = '';g.style.gap = '';
  }else if(ui.view === 'square'){
    const gap = ui.gridGap;V.cols = Math.max(2, Math.floor((W + gap) / (ui.cardSize + gap)));
    const cw = Math.round((W - (V.cols - 1) * gap) / V.cols);V.cardH = cw;V.rowH = cw + gap;
    $('spacer').style.height = Math.max(0, Math.ceil(shown.length / V.cols) * V.rowH) + 'px';
    g.className = 'grid squarev';g.style.gridTemplateColumns = `repeat(${V.cols},minmax(0,1fr))`;g.style.gridAutoRows = cw + 'px';g.style.gap = gap + 'px';
  }else if(ui.view === 'list'){
    V.cols = 1;V.cardH = 56;V.rowH = 60;
    $('spacer').style.height = Math.max(0, shown.length * V.rowH) + 'px';
    g.className = 'grid listv';g.style.gridTemplateColumns = '1fr';g.style.gridAutoRows = '56px';g.style.gap = '4px';
  }else{
    const gap = ui.gridGap;V.cols = Math.max(1, Math.floor((W + gap) / (ui.cardSize + gap)));
    const cw = (W - (V.cols - 1) * gap) / V.cols;V.cardH = Math.round(cw * .9 + 66);V.rowH = V.cardH + gap;
    $('spacer').style.height = Math.max(0, Math.ceil(shown.length / V.cols) * V.rowH) + 'px';
    g.className = 'grid cards';g.style.gridTemplateColumns = `repeat(${V.cols},minmax(0,1fr))`;g.style.gridAutoRows = V.cardH + 'px';g.style.gap = gap + 'px';
  }
  V.first = -1;paint(true);
}
function paint(force){
  const sc = $('scroller'), st = sc.scrollTop - $('spacer').offsetTop, vh = sc.clientHeight, g = $('grid');
  if(ui.view === 'justified'){
    const topB = st - 450, botB = st + vh + 450;
    let lo = 0, hi = V.rows.length - 1, first = V.rows.length;
    while(lo <= hi){const mid = (lo + hi) >> 1;if(V.rows[mid].y + V.rows[mid].h >= topB){first = mid;hi = mid - 1;}else lo = mid + 1;}
    let last = first;while(last < V.rows.length && V.rows[last].y <= botB) last++;
    if(!force && first === V.first && last === V.last) return;
    V.first = first;V.last = last;
    let html = '';for(let r = first; r < last; r++) for(const it of V.rows[r].items) html += jitemHTML(shown[it.i], it);
    g.innerHTML = html;return;
  }
  if(ui.view === 'waterfall'){
    const topB = st - 500, botB = st + vh + 500;
    const key = `${Math.floor(st / 160)}`;
    if(!force && V.first === key) return;
    V.first = key;
    let html = '';
    for(const it of V.witems) if(it.y + it.h >= topB && it.y <= botB) html += jitemHTML(shown[it.i], it);
    g.innerHTML = html;return;
  }
  const first = Math.max(0, Math.floor(st / V.rowH) - 2), last = Math.ceil((st + vh) / V.rowH) + 2;
  if(!force && first === V.first && last === V.last) return;
  V.first = first;V.last = last;
  g.style.transform = `translateY(${first * V.rowH}px)`;
  const from = first * V.cols, to = Math.min(shown.length, last * V.cols);
  let html = '';
  for(let i = from; i < to; i++){
    html += ui.view === 'list' ? lrowHTML(shown[i], i) : ui.view === 'square' ? sqitemHTML(shown[i], i) : cardHTML(shown[i], i);
  }
  g.innerHTML = html;
}
function sqitemHTML(a, i){
  const cls = ['sqitem', selected.has(a.id) && 'sel', i === focusIdx && 'focus'].filter(Boolean).join(' ');
  const dot = a.status === 'review' ? '<span class="jdot review" title="未标注 / 待确认"></span>' : (profile.rating && a.rating >= 4) ? '<span class="jdot star"></span>' : '';
  return `<div class="${cls}" draggable="true" data-i="${i}"><button class="jcheck" data-act="sel" aria-label="选择">✓</button>${dot}${thumbHTML(a)}
<div class="jcap"><div class="jcap-top">${a.code ? `<span class="jcode">${esc(a.code)}</span>` : ''}<span>${esc(a.name)}</span></div>
<div class="jcap-sub tnum"><span>${esc(a.primaries.slice(0, 2).join(' · ') || a.character)}</span><span class="jcap-stars">${(profile.rating && starsStr(a.rating)) || mb(a.size)}</span></div></div></div>`;
}
function thumbHTML(a, ph = true){
  const ext = (a.ext || '').toLowerCase();
  if (a.hasPrev) return `<img loading="lazy" decoding="async" src="${esc(previewURL(a))}" alt="${esc(a.name)}" draggable="false">`;
  if (ph && ['html', 'htm', 'pptx', 'pdf'].includes(ext)) {
    const badgeColor = ext === 'pptx' ? '#d9534f' : ext === 'pdf' ? '#e5484d' : '#2563eb';
    return `<img loading="lazy" decoding="async" src="${esc(previewURL(a))}" alt="${esc(a.name)}" draggable="false" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'"><span class="ph doc-ph" style="display:none;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:12px;text-align:center;"><b style="background:${badgeColor};color:#fff;padding:3px 10px;border-radius:6px;font-size:12px;letter-spacing:.5px;">${esc(ext.toUpperCase())}</b><small style="font-size:11px;line-height:1.35;max-width:90%;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;">${esc(a.name)}</small></span>`;
  }
  return ph ? `<span class="ph"><b>${esc(a.ext.toUpperCase())}</b><small>无预览</small></span>` : `<b>${esc(a.ext.toUpperCase())}</b>`;
}
function jitemHTML(a, it){
  const cls = ['jitem', selected.has(a.id) && 'sel', it.i === focusIdx && 'focus'].filter(Boolean).join(' ');
  const dot = a.status === 'review' ? '<span class="jdot review" title="未标注 / 待确认"></span>' : (profile.rating && a.rating >= 4) ? '<span class="jdot star"></span>' : '';
  return `<div class="${cls}" draggable="true" data-i="${it.i}" style="left:${it.x}px;top:${it.y}px;width:${it.w}px;height:${it.h}px">
<button class="jcheck" data-act="sel" aria-label="选择">✓</button>${dot}${thumbHTML(a)}
<div class="jcap"><div class="jcap-top">${a.code ? `<span class="jcode">${esc(a.code)}</span>` : ''}<span>${esc(a.name)}</span></div>
<div class="jcap-sub tnum"><span>${esc(a.primaries.slice(0, 2).join(' · ') || a.character)}</span><span class="jcap-stars">${(profile.rating && starsStr(a.rating)) || mb(a.size)}</span></div></div></div>`;
}
function cardHTML(a, i){
  const cls = ['card', selected.has(a.id) && 'sel', i === focusIdx && 'focus'].filter(Boolean).join(' ');
  const rHTML = a.primaries.length ? a.primaries.slice(0, 2).map(r => `<span>${esc(r)}</span>`).join('') : a.status === 'norole' ? '<span>无角色</span>' : '<span class="warn">待标注</span>';
  return `<article class="${cls}" draggable="true" data-i="${i}"><button class="jcheck" data-act="sel" aria-label="选择">✓</button><div class="thumb">${thumbHTML(a)}</div>
<div class="info"><div class="fname">${a.code ? `<span class="badge">${esc(a.code)}</span>` : ''}<span title="${esc(a.name)}">${esc(a.name)}</span></div>
<div class="sub"><div class="roles">${rHTML}</div><span class="tnum">${(profile.rating && a.rating) ? starsStr(a.rating) : mb(a.size)}</span></div></div></article>`;
}
function lrowHTML(a, i){
  const cls = ['lrow', selected.has(a.id) && 'sel', i === focusIdx && 'focus'].filter(Boolean).join(' ');
  return `<div class="${cls}" draggable="true" data-i="${i}"><button class="jcheck" data-act="sel" aria-label="选择">✓</button><div class="lt">${thumbHTML(a, false)}</div>
<div class="fname">${a.code ? `<span class="badge">${esc(a.code)}</span>` : ''}<span title="${esc(a.name)}">${esc(a.name)}</span></div>
<span class="c">${esc(a.primaries.join('、') || '未标注')}</span>
<span class="c">${esc(a.character)}</span><span class="c tnum">${esc(a.ext.toUpperCase())}</span><span class="c tnum">${mb(a.size)}</span>
<span class="lstar">${profile.rating ? starsStr(a.rating) : ''}</span></div>`;
}
function scrollToIdx(i){
  const sc = $('scroller'), off = $('spacer').offsetTop;let top = 0, h = V.cardH;
  if(ui.view === 'justified'){const r = V.rows.find(row => row.items.some(it => it.i === i));if(!r) return;top = r.y + off;h = r.h;}
  else if(ui.view === 'waterfall'){const it = V.witems[i];if(!it) return;top = it.y + off;h = it.h;}
  else top = Math.floor(i / V.cols) * V.rowH + off;
  if(top < sc.scrollTop + 60) sc.scrollTop = Math.max(0, top - 66);
  else if(top + h > sc.scrollTop + sc.clientHeight - 20) sc.scrollTop = top + h - sc.clientHeight + 24;
}
function syncItemStates(){
  for(const el of $('grid').children){
    const i = +el.dataset.i, a = shown[i];if(!a) continue;
    el.classList.toggle('focus', i === focusIdx);el.classList.toggle('sel', selected.has(a.id));
  }
}

/* ---------- 总更新 ---------- */
function update(keepScroll){
  document.body.classList.toggle('filter-review', F.status === 'review');
  compute();renderPills();renderSidebar();renderPockets();
  if(!keepScroll) $('scroller').scrollTop = 0;
  focusIdx = shown.length ? Math.min(Math.max(focusIdx, 0), shown.length - 1) : -1;
  renderEmpty();layoutGrid();renderBatch();
}
function renderEmpty(){
  const box = $('empty');box.hidden = !!shown.length;if(shown.length) return;
  const T = rawTerms(), tries = [];
  for(const p of pillList()){const S = cloneF(F);p.drop(S);const n = assets.filter(a => match(a, null, S, T)).length;if(n) tries.push([`去掉「${p.label}」`, n, () => {p.drop(F);update();}]);}
  for(const t of T){const n = assets.filter(a => match(a, null, F, T.filter(x => x !== t))).length;if(n) tries.push([`去掉「${t}」`, n, () => {$('search').value = T.filter(x => x !== t).join(' ');update();}]);}
  box.innerHTML = `<h3>没有匹配的素材</h3><p class="muted">可切换左侧素材库，或调整搜索词与筛选条件</p><div class="tries"></div>`;
  for(const [l, n, f] of tries.slice(0, 5)){const b = document.createElement('button');b.textContent = `${l} (${n})`;b.onclick = f;box.querySelector('.tries').append(b);}
}

/* ---------- 画布交互（单击检查 / 双击灯箱 / 拖出到 AI·PS） ---------- */
$('grid').addEventListener('click', e => {
  const el = e.target.closest('[data-i]');if(!el) return;
  const i = +el.dataset.i, a = shown[i], act = e.target.closest('[data-act]')?.dataset.act;
  if(act === 'sel' || e.ctrlKey || e.metaKey){toggleSel(a.id);lastClick = i;return;}
  if(e.shiftKey && lastClick >= 0){const [s, t] = [Math.min(lastClick, i), Math.max(lastClick, i)];for(let k = s; k <= t; k++) selected.add(shown[k].id);renderBatch();syncItemStates();return;}
  lastClick = i;focusIdx = i;inspect(a);syncItemStates();
});
$('grid').addEventListener('dblclick', e => {
  const el = e.target.closest('[data-i]');if(!el) return;
  const i = +el.dataset.i, a = shown[i];focusIdx = i;inspect(a);openLightbox(a);
});
$('grid').addEventListener('dragstart', e => {
  const el = e.target.closest('[data-i]');if(!el || !vault) return;
  e.preventDefault();
  const a = shown[+el.dataset.i];
  const ids = selected.has(a.id) ? [...selected] : [a.id];
  window.studio.startDrag(vault.id, ids);
});
function toggleSel(id){selected.has(id) ? selected.delete(id) : selected.add(id);renderBatch();syncItemStates();}
function renderBatch(){
  for(const id of selected) if(!byId.has(id)) selected.delete(id);
  $('batchbar').hidden = !selected.size;document.body.classList.toggle('selecting', selected.size > 0);
  $('selCount').textContent = `已选 ${selected.size} 份`;
}
$('scroller').addEventListener('scroll', () => requestAnimationFrame(() => paint()), {passive:true});
new ResizeObserver(() => layoutGrid()).observe($('scroller'));

/* 空白处拉框多选（Marquee Select） */
let mq = null;
$('scroller').addEventListener('mousedown', e => {
  if(e.button !== 0 || e.target.closest('[data-i],.pocket,button,input')) return;
  const sc = $('scroller'), rect = sc.getBoundingClientRect();
  mq = {x0:e.clientX - rect.left + sc.scrollLeft, y0:e.clientY - rect.top + sc.scrollTop, add:e.ctrlKey || e.metaKey, moved:false};
  if(!mq.add) selected.clear();
});
window.addEventListener('mousemove', e => {
  if(!mq) return;
  const sc = $('scroller'), rect = sc.getBoundingClientRect();
  const x1 = e.clientX - rect.left + sc.scrollLeft, y1 = e.clientY - rect.top + sc.scrollTop;
  const l = Math.min(mq.x0, x1), t = Math.min(mq.y0, y1), w = Math.abs(x1 - mq.x0), h = Math.abs(y1 - mq.y0);
  if(w < 6 && h < 6) return;
  mq.moved = true;
  const box = $('marquee');box.hidden = false;
  box.style.left = l + 'px';box.style.top = t + 'px';box.style.width = w + 'px';box.style.height = h + 'px';
  const bx1 = l - rect.left + rect.left, by1 = t, bx2 = l + w, by2 = t + h;
  const scRect = sc.getBoundingClientRect();
  for(const el of $('grid').children){
    const r = el.getBoundingClientRect();
    const elL = r.left - scRect.left + sc.scrollLeft, elT = r.top - scRect.top + sc.scrollTop;
    const hit = elL < bx2 && elL + r.width > bx1 && elT < by2 && elT + r.height > by1;
    const id = shown[+el.dataset.i]?.id;if(!id) continue;
    if(hit) selected.add(id);else if(!mq.add) selected.delete(id);
  }
  renderBatch();syncItemStates();
});
window.addEventListener('mouseup', () => {if(mq){$('marquee').hidden = true;mq = null;}});

/* 拖入导入（复制文件到当前库 / 当前选中的文件夹） */
let dragDepth = 0;
$('main').addEventListener('dragenter', e => {
  if(!e.dataTransfer.types.includes('Files')) return;
  if(mbOpen && !window.MoodboardAnnotate?.isMinimized?.()) return;
  if(e.target.closest?.('#mbMiniDock')) return;
  dragDepth++;$('dropOverlay').hidden = false;
  const target = F.series.size === 1 ? [...F.series][0] : vault?.name;
  $('dropHint').textContent = `将复制导入到「${target}」（不移动或覆盖原文件）`;
});
$('main').addEventListener('dragover', e => {if(e.dataTransfer.types.includes('Files')) e.preventDefault();});
$('main').addEventListener('dragleave', () => {if(--dragDepth <= 0){dragDepth = 0;$('dropOverlay').hidden = true;}});
$('main').addEventListener('drop', async e => {
  if(!e.dataTransfer.types.includes('Files')) return;
  if(mbOpen && !window.MoodboardAnnotate?.isMinimized?.()) return;
  if(e.target.closest?.('#mbMiniDock')) return;
  e.preventDefault();dragDepth = 0;$('dropOverlay').hidden = true;
  let folder = '';
  if(F.series.size === 1){const s = [...F.series][0];folder = assets.find(a => a.character === s)?.source || s;if(folder === '根目录') folder = '';}
  await handleDropImport(e.dataTransfer.files, folder);
});
async function handleDropImport(fileList, targetFolder){
  if(!vault) return;
  const paths = [...fileList].map(f => window.studio.getPathForFile(f)).filter(Boolean);
  if(!paths.length) return;
  const destLabel = targetFolder || vault.name;
  if(!confirm(`将 ${paths.length} 个文件复制导入到「${destLabel}」？\n\n仅复制不移动原文件${profile.importNaming === 'shoe_date_seq' && targetFolder ? '，新文件按 分类_日期_序号 命名' : ''}。`)) return;
  try{
    const r = await window.studio.importFiles(vault.id, paths, targetFolder);
    toast(`已复制导入 ${r.count} 份素材`);
    await fetchVaultData(true);
  }catch(e){toast('导入失败：' + e.message);}
}

/* ---------- 右侧检查器 + 鞋型快捷标注 + 建议标签 ---------- */
function snapshotEdit(){return JSON.stringify(edit);}
function isDirty(){return current && edit && snapshotEdit() !== editOrig;}
function confirmLeave(){return !isDirty() || confirm('标注尚未保存，确定放弃修改？');}
function snapRecord(a){return {character:a.character, tags:[...a.tags], boards:[...a.boards], note:a.note || '', rating:a.rating, favorite:!!a.favorite};}
function pushUndo(ids){const items = {};for(const id of ids){const a = byId.get(id);if(a) items[id] = snapRecord(a);}undoStack.push(items);if(undoStack.length > 25) undoStack.shift();}
async function undo(){
  if(!undoStack.length) return toast('没有可撤销的操作');
  try{await postJSON('/api/tags/restore', {items:undoStack.pop()});await fetchVaultData(true);toast('已撤销上一次标注修改');}catch(e){toast('撤销失败：' + e.message);}
}

function inspect(a, force){
  if(!a) return;if(!force && current && current !== a && !confirmLeave()) return;
  current = a;
  recent = [a.id, ...recent.filter(x => x !== a.id)].slice(0, 120);LS.set(`recent.${vault.id}`, recent);
  const pk = pPrefix();
  edit = {character:a.character, primaries:[...a.primaries], other:a.tags.filter(t => !t.startsWith(pk)), boards:[...a.boards], note:a.note || '', sourceUrl:a.sourceUrl || ''};
  editOrig = snapshotEdit();
  $('sourceUrlSec').hidden = !a.sourceUrl;
  $('sourceUrlEdit').value = a.sourceUrl || '';
  $('inspEmpty').hidden = true;$('inspBody').hidden = false;$('inspNav').hidden = false;
  const i = shown.indexOf(a);$('pos').textContent = i >= 0 ? `${i + 1} / ${shown.length}` : '';
  $('viewer').innerHTML = a.hasPrev ? `<img src="${esc(previewURL(a))}" alt="${esc(a.name)}">` : `<span class="ph"><b>${esc(a.ext.toUpperCase())}</b><small>无预览</small></span>`;

  const prow = $('paletteRow'), sw = $('swatches'), sinfo = $('swatchInfo');
  if(a.palette.length){
    prow.hidden = false;sw.replaceChildren();
    const showInfo = p => {sinfo.innerHTML = `${esc(p.hex)}<b>${p.pct}%</b>`;};showInfo(a.palette[0]);
    for(const p of a.palette){
      const b = document.createElement('button');b.type = 'button';b.className = 'sw-dot' + (F.hexColor === p.hex ? ' on' : '');
      b.style.background = p.hex;b.title = `按 ${p.hex}（占比 ${p.pct}%）筛选`;
      b.onmouseenter = () => showInfo(p);b.onclick = () => {F.hexColor = F.hexColor === p.hex ? '' : p.hex;update();};
      sw.append(b);
    }
  }else prow.hidden = true;

  $('filename').textContent = a.name;
  $('quickMeta').textContent = `${a.ext.toUpperCase()} · ${a.w} × ${a.h} · ${mb(a.size)}`;
  const cl = [];
  if(a.code) cl.push(`<button data-f="codes" data-v="${esc(a.code)}">编号 ${esc(a.codeNum)}</button>`);
  if(a.prefix) cl.push(`<button data-f="prefix" data-v="${esc(a.prefix)}">同前缀 ${esc(a.prefix)} (${assets.filter(x => x.prefix === a.prefix).length})</button>`);
  cl.push(`<button data-f="series" data-v="${esc(a.character)}">${esc(a.character)}</button>`);
  if(a.line) cl.push('<button data-f="look" data-v="line">线稿</button>');
  $('codeline').innerHTML = cl.join('');

  if(profile.rating) renderStars(a.rating);
  $('characterEdit').value = edit.character;$('noteEdit').value = edit.note;$('roleSearch').value = '';
  $('recognitionInfo').textContent = a.recognition ? a.recognition.status : '';
  $('tagSuggestions').hidden = true;
  if(profile.quickTagMode) renderQuickTags(a);
  renderPrimaryEditor();renderTagEditor();renderBoardEditor();renderInfoTable(a);renderSimilar();markDirty();
  if(lbOpen) renderLightbox(a);
}

/* 鞋型快捷标注（1–8 即时切换并保存，N 跳到下一张未标注） */
function getQuickCandidates(a){
  const list = [];
  const push = t => {if(t && !list.includes(t)) list.push(t);};
  // 顺序：当前筛选条件 → 最近使用 → 本图已有标签
  F.primary.forEach(v => push(pPrefix() + v));
  for(const [d, set] of Object.entries(F.dims)) set.forEach(v => push(`${d}:${v}`));
  for(const t of quickRecent) push(t);
  for(const t of a.tags) if(!t.startsWith('识别状态:')) push(t);
  for(const v of (profile.primaryFacet?.values || [])) if(list.length < 8) push(pPrefix() + v);
  return list.slice(0, 8);
}
function renderQuickTags(a){
  const box = $('quickChips');box.replaceChildren();
  const cands = getQuickCandidates(a);
  cands.forEach((tag, idx) => {
    const on = a.tags.includes(tag);
    const b = document.createElement('button');b.type = 'button';b.className = 'qchip' + (on ? ' on' : '');
    b.innerHTML = `<kbd>${idx + 1}</kbd>${esc(tag.replace(/^款式:/, ''))}`;
    b.onclick = () => toggleQuickTag(a, tag);
    box.append(b);
  });
}
async function toggleQuickTag(a, tag){
  if(!a) return;pushUndo([a.id]);
  const has = a.tags.includes(tag);
  const nextTags = has ? a.tags.filter(t => t !== tag) : [...a.tags, tag];
  quickRecent = [tag, ...quickRecent.filter(x => x !== tag)].slice(0, 12);LS.set(`qrecent.${vault.id}`, quickRecent);
  try{
    await postJSON('/api/tags', {ids:[a.id], tags:nextTags});
    a.tags = nextTags;derive(a);
    buildIndexes();update(true);inspect(a, true);
    toast(has ? `已移除 ${tag}` : `已标注 ${tag}`);
  }catch(e){toast('保存失败：' + e.message);}
}
function jumpNextUnlabeled(){
  const start = current ? shown.indexOf(current) + 1 : 0;
  for(let k = 0; k < shown.length; k++){
    const idx = (start + k) % shown.length;
    if(!shown[idx].primaries.length){focusIdx = idx;scrollToIdx(idx);inspect(shown[idx]);syncItemStates();return;}
  }
  toast('当前列表中所有素材均已标注');
}
$('nextUnlabeledBtn').onclick = jumpNextUnlabeled;

function renderStars(n){
  const box = $('stars');box.replaceChildren();
  for(let k = 1; k <= 5; k++){
    const b = document.createElement('button');b.type = 'button';b.className = k <= n ? 'on' : '';
    b.textContent = k <= n ? '★' : '☆';b.title = `${k} 星（快捷键 ${k}）`;
    b.onclick = () => setRating(current, k === current.rating ? 0 : k);
    box.append(b);
  }
}
async function setRating(a, rating){
  if(!a || !profile.rating) return;pushUndo([a.id]);
  try{
    await postJSON('/api/tags/batch', {ids:[a.id], rating, favorite:rating >= 4});
    a.rating = rating;a.favorite = rating >= 4;derive(a);
    if(current === a) renderStars(a.rating);
    update(true);toast(rating ? `已评 ${rating} 星` : '已清除评分');
  }catch(e){toast('评分失败：' + e.message);}
}
function renderInfoTable(a){
  const rows = [
    ['格式', a.ext.toUpperCase()],
    ['尺寸', a.hasPrev ? `${a.w} × ${a.h} (${RATIOS[a.ratio]})` : '—'],
    ['大小', mb(a.size)],
    ['修改日期', fmtDate(a.mtime)],
    ...(a.codeNum ? [['系统编号', a.codeNum]] : []),
    ['路径', vault.root + '\\' + a.id.replaceAll('/', '\\')]
  ];
  $('infoTable').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
}
function step(d){
  if(!shown.length) return;
  const idx = current ? shown.indexOf(current) : focusIdx;
  const next = Math.max(0, Math.min(shown.length - 1, idx + d));
  if(next === idx && current) return;
  focusIdx = next;scrollToIdx(next);inspect(shown[next]);syncItemStates();
}
function primaryNamesFor(series){
  if(profile.primaryFacet?.fixedOrder && profile.primaryFacet.values) return profile.primaryFacet.values;
  return [...new Set([...(catalog[series] || []), ...assets.filter(a => a.character === series).flatMap(a => a.primaries), ...Object.values(catalog).flat(), ...assets.flatMap(a => a.primaries)])];
}
function primaryPicker(box, chosen, series, q, onToggle){
  q = q.trim().toLowerCase();
  let names = [...new Set([...chosen, ...primaryNamesFor(series)])];
  if(q) names = names.filter(r => matchKeys(keysForPrimary(r), q));
  box.replaceChildren();
  for(const r of names.slice(0, q ? 50 : 36)){
    const b = document.createElement('button');b.type = 'button';b.className = 'chip' + (chosen.includes(r) ? ' on' : '');
    b.textContent = r;b.onclick = () => onToggle(r);box.append(b);
  }
}
function renderPrimaryEditor(){
  primaryPicker($('roleEditor'), edit.primaries, $('characterEdit').value, $('roleSearch').value, r => {
    edit.primaries = edit.primaries.includes(r) ? edit.primaries.filter(x => x !== r) : [...edit.primaries, r];
    renderPrimaryEditor();renderTagEditor();markDirty();
  });
}
function renderTagEditor(){
  const box = $('tagEditor'), inp = $('tagInput');[...box.querySelectorAll('.tchip')].forEach(c => c.remove());
  for(const r of edit.primaries){
    const c = document.createElement('span');c.className = 'tchip';
    c.innerHTML = `<span class="sdot"></span>${esc(r)}<i title="移除">✕</i>`;
    c.querySelector('i').onclick = () => {edit.primaries = edit.primaries.filter(x => x !== r);renderPrimaryEditor();renderTagEditor();markDirty();};
    box.insertBefore(c, inp);
  }
  for(const t of edit.other){
    const c = document.createElement('span');c.className = 'tchip';
    c.innerHTML = `${esc(t)}<i title="移除">✕</i>`;
    c.querySelector('i').onclick = () => {edit.other = edit.other.filter(x => x !== t);renderTagEditor();markDirty();};
    box.insertBefore(c, inp);
  }
}
function addTagsFromInput(){
  const v = $('tagInput').value.split(/[,，\n]/).map(s => s.trim()).filter(Boolean), pk = pPrefix();
  if(!v.length) return;
  for(const t of v){
    if(t.startsWith(pk)){const r = t.slice(pk.length);if(!edit.primaries.includes(r)) edit.primaries.push(r);}
    else if(primaryAlias.has(t.toLowerCase())){const r = primaryAlias.get(t.toLowerCase());if(!edit.primaries.includes(r)) edit.primaries.push(r);}
    else if(!edit.other.includes(t)) edit.other.push(t);
  }
  $('tagInput').value = '';renderPrimaryEditor();renderTagEditor();markDirty();
}
function allBoards(){return [...new Set(assets.flatMap(a => a.boards))].sort(collator.compare);}
function renderBoardEditor(){
  const box = $('boardEditor');box.replaceChildren();
  for(const b of [...new Set([...allBoards(), ...edit.boards])]){
    const c = document.createElement('button');c.type = 'button';c.className = 'chip' + (edit.boards.includes(b) ? ' on' : '');
    c.textContent = '📁 ' + b;c.onclick = () => {edit.boards = edit.boards.includes(b) ? edit.boards.filter(x => x !== b) : [...edit.boards, b];renderBoardEditor();markDirty();};
    box.append(c);
  }
  const add = document.createElement('button');add.type = 'button';add.className = 'chip add';add.textContent = '＋ 收藏夹';
  add.onclick = () => {const n = (prompt('新建收藏夹：') || '').trim();if(n && !edit.boards.includes(n)){edit.boards.push(n);renderBoardEditor();markDirty();}};
  box.append(add);
}

/* ✦ 建议标签（只建议，不自动写入） */
let pendingSugs = [];
function suggestTags(){
  if(!current) return;
  const a = current, scores = new Map();
  const bump = (t, w) => {if(t.startsWith('识别状态:')) return;scores.set(t, (scores.get(t) || 0) + w);};
  if(a.h1 != null){
    const near = assets.filter(x => x !== a && x.h1 != null && x.tags.length).map(x => [x, dist(a, x)]).filter(([, d]) => d <= 18).sort((x, y) => x[1] - y[1]).slice(0, 8);
    for(const [x, d] of near) for(const t of x.tags) bump(t, (20 - d) / 6);
  }
  if(a.prefix){
    for(const x of assets.filter(x => x !== a && x.prefix === a.prefix).slice(0, 12)) for(const t of x.tags) bump(t, .8);
  }
  const existing = new Set([...edit.primaries.map(r => pPrefix() + r), ...edit.other]);
  pendingSugs = [...scores].filter(([t]) => !existing.has(t)).sort((x, y) => y[1] - x[1]).slice(0, 6).map(([t]) => t);
  if(!pendingSugs.length) return toast('暂未找到相似已标素材的候选标签');
  renderTagSuggestions();
}
function renderTagSuggestions(){
  const box = $('tagSuggestions'), pk = pPrefix();
  if(!pendingSugs.length){box.hidden = true;return;}
  box.hidden = false;
  box.innerHTML = `<div class="sug-chips">${pendingSugs.map((t, i) => `<button type="button" class="sug-chip" data-si="${i}">＋ ${esc(t.startsWith(pk) ? t.slice(pk.length) : t)}</button>`).join('')}</div>
<div class="sug-acts"><button type="button" id="sugAll">✓ 全部添加</button><button type="button" id="sugDrop">✕ 全部忽略</button></div>`;
  box.querySelectorAll('[data-si]').forEach(b => b.onclick = () => acceptSug(pendingSugs[+b.dataset.si]));
  $('sugAll').onclick = () => {[...pendingSugs].forEach(acceptSug);};
  $('sugDrop').onclick = () => {pendingSugs = [];renderTagSuggestions();};
}
function acceptSug(t){
  const pk = pPrefix();
  if(t.startsWith(pk)){const r = t.slice(pk.length);if(!edit.primaries.includes(r)) edit.primaries.push(r);}
  else if(!edit.other.includes(t)) edit.other.push(t);
  pendingSugs = pendingSugs.filter(x => x !== t);
  renderPrimaryEditor();renderTagEditor();renderTagSuggestions();markDirty();
}
$('suggestTagsBtn').onclick = suggestTags;

function renderSimilar(){
  const a = current, box = $('similar'), allBtn = $('simAllBtn');
  if(a.h1 == null){box.innerHTML = '<small class="muted">索引计算中或暂无预览</small>';allBtn.hidden = true;return;}
  const list = assets.filter(x => x !== a && x.h1 != null).map(x => [x, dist(a, x)]).filter(([, d]) => d <= 16).sort((x, y) => x[1] - y[1]).slice(0, 8);
  allBtn.hidden = !list.length;allBtn.onclick = () => {F.sim = a.id;update();toast('已按画面相似度排列');};
  box.innerHTML = list.length ? list.map(([x, d]) => `<div class="mini" data-id="${esc(x.id)}" title="${esc(x.name)}${d <= 3 ? '（疑似重复）' : ''}"><img loading="lazy" src="${esc(previewURL(x))}" alt="">${d <= 3 ? '<small>重复?</small>' : ''}</div>`).join('') : '<small class="muted">未找到相似素材</small>';
}
$('similar').onclick = e => {const m = e.target.closest('[data-id]');if(m) inspect(byId.get(m.dataset.id));};
$('codeline').onclick = e => {const b = e.target.closest('[data-f]');if(!b) return;const {f, v} = b.dataset;if(f === 'prefix') F.prefix = v;else if(f === 'look') F.look = v;else F[f].add(v);update();};
function markDirty(){if(!edit) return;edit.character = $('characterEdit').value.trim();edit.note = $('noteEdit').value;edit.sourceUrl = $('sourceUrlEdit').value.trim();$('savebar').hidden = !isDirty();}
$('sourceUrlEdit').addEventListener('input', markDirty);
$('openSourceUrl').onclick = () => {const u = $('sourceUrlEdit').value.trim();if(u) window.studio.openExternal?.(u);};
$('characterEdit').addEventListener('input', () => {markDirty();renderPrimaryEditor();});
$('noteEdit').addEventListener('input', markDirty);
$('roleSearch').addEventListener('input', renderPrimaryEditor);
$('roleSearch').addEventListener('keydown', e => {if(e.key === 'Enter'){e.preventDefault();$('roleEditor').querySelector('.chip')?.click();$('roleSearch').value = '';renderPrimaryEditor();}});
$('tagInput').addEventListener('keydown', e => {
  if(e.key === 'Enter' || e.key === ',' || e.key === '，'){e.preventDefault();addTagsFromInput();}
  else if(e.key === 'Backspace' && !e.target.value && edit.other.length){edit.other.pop();renderTagEditor();markDirty();}
});
$('tagInput').addEventListener('blur', addTagsFromInput);
$('discardBtn').onclick = () => current && inspect(current, true);
$('editor').onsubmit = async e => {e.preventDefault();await saveCurrent();};
async function saveCurrent(){
  if(!current) return;addTagsFromInput();markDirty();
  const a = current, tags = [...edit.primaries.map(r => pPrefix() + r), ...edit.other];
  pushUndo([a.id]);
  try{
    await postJSON('/api/tags', {ids:[a.id], character:edit.character || a.source, tags, boards:edit.boards, note:edit.note, sourceUrl:edit.sourceUrl});
    Object.assign(a, {character:edit.character || a.source, tags, boards:[...edit.boards], note:edit.note, sourceUrl:edit.sourceUrl});derive(a);
    _codeCounts = null;buildIndexes();editOrig = snapshotEdit();markDirty();update(true);inspect(a, true);toast('已保存（Ctrl+Z 可撤销）');
  }catch(err){toast('保存失败：' + err.message);}
}

/* ---------- 原生文件操作（含 Ctrl+C 复制图片 & 📌 置顶参考浮窗） ---------- */
async function copyPath(a){try{await navigator.clipboard.writeText(vault.root + '\\' + a.id.replaceAll('/', '\\'));toast('原始路径已复制');}catch{toast('复制失败');}}
async function copyImage(a){try{await window.studio.copyImage(vault.id, a.id);toast('已复制图片到剪贴板，可直接粘贴到微信 / PPT / PS');}catch(e){toast('复制图片失败：' + e.message);}}
async function pinAsset(a){if(!a || !a.hasPrev) return toast('该素材暂无可置顶的图片预览');try{await window.studio.pinWindow({url:previewURL(a), title:a.name});}catch(e){toast('打开浮窗失败：' + e.message);}}
async function reveal(a){try{const m = await window.studio.reveal(vault.id, a.id);toast(m);}catch(e){toast('定位失败：' + e.message);}}
async function openDefault(a){try{await window.studio.openPath(vault.id, a.id);}catch(e){toast('打开失败：' + e.message);}}
async function deleteAssets(ids){
  if(!ids.length || !profile.allowDelete) return;
  const msg = ids.length === 1 ? `确定删除「${byId.get(ids[0])?.name || ids[0]}」？\n\n原文件夹中的对应文件也会同步移入回收站。` : `确定删除已选的 ${ids.length} 份素材？\n\n原文件夹中的对应文件也会同步移入回收站。`;
  if(!confirm(msg)) return;
  try{
    const r = await window.studio.trash(vault.id, ids);
    ids.forEach(id => selected.delete(id));
    if(current && ids.includes(current.id)){closeLightbox();current = null;edit = null;$('inspBody').hidden = true;$('inspNav').hidden = true;$('inspEmpty').hidden = false;}
    await fetchVaultData(true);toast(`已删除 ${r.count} 份素材（已移入回收站）`);
  }catch(e){toast('删除失败：' + e.message);}
}
$('prev').onclick = () => step(-1);$('next').onclick = () => step(1);
$('copy').onclick = () => current && copyPath(current);
$('copyImgBtn').onclick = () => current && copyImage(current);
$('pinBtn').onclick = () => current && pinAsset(current);
$('lbPin').onclick = () => current && pinAsset(current);
$('reveal').onclick = () => current && reveal(current);
$('openRaw').onclick = () => current && openDefault(current);
$('delBtn').onclick = () => current && deleteAssets([current.id]);
$('viewer').onclick = () => current && openLightbox(current);

/* ---------- 多图并排对比（Compare Mode，快捷键 V） ---------- */
let cmpOpen = false, cmpScale = 1, cmpX = 0, cmpY = 0, cmpBgIdx = 0;
function openCompare(){
  const list = [...selected].map(id => byId.get(id)).filter(Boolean).slice(0, 6);
  if(list.length < 2) return toast('请先勾选 2–6 份素材再并排对比');
  cmpOpen = true;cmpScale = 1;cmpX = 0;cmpY = 0;
  $('compare').hidden = false;
  $('cmpTitle').textContent = `并排对比（${list.length} 份 · 滚轮同步缩放）`;
  $('cmpZoomReset').textContent = '100%';
  const g = $('cmpGrid');
  g.style.gridTemplateColumns = `repeat(${list.length <= 3 ? list.length : Math.ceil(list.length / 2)}, minmax(0, 1fr))`;
  g.className = 'cmp-grid ' + LB_BGS[cmpBgIdx];
  g.innerHTML = list.map(a => `<div class="cmp-pane">${a.hasPrev ? `<img src="${esc(previewURL(a))}" alt="${esc(a.name)}" draggable="false">` : `<span class="ph"><b>${esc(a.ext.toUpperCase())}</b></span>`}<div class="cmp-label"><span>${esc(a.name)}</span><span class="tnum">${a.w}×${a.h} · ${mb(a.size)}</span></div></div>`).join('');
}
function closeCompare(){cmpOpen = false;$('compare').hidden = true;}
function applyCmpTransform(){
  $('cmpGrid').querySelectorAll('img').forEach(img => img.style.transform = `translate(${cmpX}px,${cmpY}px) scale(${cmpScale})`);
  $('cmpZoomReset').textContent = Math.round(cmpScale * 100) + '%';
}
$('cmpGrid').addEventListener('wheel', e => {e.preventDefault();cmpScale = Math.max(.3, Math.min(8, cmpScale * (e.deltaY < 0 ? 1.14 : .88)));applyCmpTransform();}, {passive:false});
let cdrag = null;
$('cmpGrid').addEventListener('mousedown', e => {if(e.target.tagName === 'IMG') cdrag = {x:e.clientX - cmpX, y:e.clientY - cmpY};});
window.addEventListener('mousemove', e => {if(!cdrag) return;cmpX = e.clientX - cdrag.x;cmpY = e.clientY - cdrag.y;applyCmpTransform();});
window.addEventListener('mouseup', () => {cdrag = null;});
$('cmpClose').onclick = closeCompare;
$('cmpZoomReset').onclick = () => {cmpScale = 1;cmpX = 0;cmpY = 0;applyCmpTransform();};
$('cmpBg').onclick = () => {cmpBgIdx = (cmpBgIdx + 1) % 3;$('cmpGrid').className = 'cmp-grid ' + LB_BGS[cmpBgIdx];};
$('bCompare').onclick = openCompare;

/* ---------- 内嵌居中灯箱 ---------- */
const LB_BGS = ['', 'bg-white', 'bg-dark'];
function openLightbox(a){if(!a) return;lbOpen = true;document.body.classList.add('lb-open');$('lightbox').hidden = false;renderLightbox(a);}
function closeLightbox(){lbOpen = false;document.body.classList.remove('lb-open');$('lightbox').hidden = true;}
function renderLightbox(a){
  lbScale = 1;lbX = 0;lbY = 0;
  $('lbName').textContent = a.name;
  const i = shown.indexOf(a);$('lbPos').textContent = i >= 0 ? `${i + 1} / ${shown.length}` : '';
  $('lbMeta').textContent = `${a.w} × ${a.h} · ${a.ext.toUpperCase()} · ${mb(a.size)}`;
  $('lbZoomReset').textContent = '100%';
  const ext = (a.ext || '').toLowerCase();
  const pdf = ['pdf', 'ai'].includes(ext);
  const isHtml = ['html', 'htm'].includes(ext);
  const isPptx = ext === 'pptx';
  $('lbPages').hidden = !(pdf && a.hasPrev);
  const editBtn = $('lbEditDoc');
  const convA = $('lbConvertA');
  const convB = $('lbConvertB');
  if (isHtml) {
    editBtn.hidden = false; editBtn.textContent = '编辑 HTML';
    convA.hidden = false; convA.textContent = '转 PDF'; convA.dataset.fmt = 'pdf';
    convB.hidden = false; convB.textContent = '转 PPTX'; convB.dataset.fmt = 'pptx';
  } else if (ext === 'pdf') {
    editBtn.hidden = false; editBtn.textContent = '批注/编辑 PDF';
    convA.hidden = false; convA.textContent = '转 PPTX'; convA.dataset.fmt = 'pptx';
    convB.hidden = false; convB.textContent = '转 HTML'; convB.dataset.fmt = 'html';
  } else if (isPptx) {
    editBtn.hidden = true;
    convA.hidden = false; convA.textContent = '转 PDF'; convA.dataset.fmt = 'pdf';
    convB.hidden = false; convB.textContent = '转 HTML'; convB.dataset.fmt = 'html';
  } else {
    editBtn.hidden = convA.hidden = convB.hidden = true;
  }
  const st = $('lbStage');st.className = 'lb-stage ' + LB_BGS[lbBgIdx];
  st.innerHTML = isHtml
    ? `<iframe title="HTML 预览" src="${esc(assetURL(a))}" style="width:100%;height:100%;border:0;background:#fff;"></iframe>`
    : a.hasPrev
      ? `<img id="lbImg" src="${esc(previewURL(a))}" alt="${esc(a.name)}" draggable="false">`
      : pdf
        ? `<iframe title="源文件" src="${esc(assetURL(a))}"></iframe>`
        : `<div class="ph" style="display:flex;flex-direction:column;align-items:center;gap:10px;"><b>${esc(a.ext.toUpperCase())}</b><small>支持点击下方或右上角用默认软件打开</small><button id="lbStageOpen" class="chip-btn" style="padding:6px 14px;cursor:pointer;">用默认软件打开</button></div>`;
  const stOpen = $('lbStageOpen');
  if (stOpen) stOpen.onclick = () => window.studio?.openPath(vault.id, a.id);
}
function applyLbTransform(){const img = $('lbImg');if(!img) return;img.style.transform = `translate(${lbX}px,${lbY}px) scale(${lbScale})`;$('lbZoomReset').textContent = Math.round(lbScale * 100) + '%';}
$('lbStage').addEventListener('wheel', e => {if(!$('lbImg')) return;e.preventDefault();lbScale = Math.max(.25, Math.min(8, lbScale * (e.deltaY < 0 ? 1.15 : .87)));applyLbTransform();}, {passive:false});
let drag = null;
$('lbStage').addEventListener('mousedown', e => {if(e.target.id === 'lbImg'){drag = {x:e.clientX - lbX, y:e.clientY - lbY};e.target.classList.add('drag');}});
window.addEventListener('mousemove', e => {if(!drag) return;lbX = e.clientX - drag.x;lbY = e.clientY - drag.y;applyLbTransform();});
window.addEventListener('mouseup', () => {if(drag){$('lbImg')?.classList.remove('drag');drag = null;}});
$('lbPrev').onclick = () => step(-1);$('lbNext').onclick = () => step(1);
$('lbClose').onclick = closeLightbox;$('lbBack').onclick = closeLightbox;$('lbOpenApp').onclick = () => current && window.studio?.openPath(vault.id, current.id);$('lbReveal').onclick = () => current && reveal(current);
$('lbZoomReset').onclick = () => {lbScale = 1;lbX = 0;lbY = 0;applyLbTransform();};
$('lbBg').onclick = () => {lbBgIdx = (lbBgIdx + 1) % 3;$('lbStage').className = 'lb-stage ' + LB_BGS[lbBgIdx];};
$('lbPages').onclick = () => {if(current) $('lbStage').innerHTML = `<iframe title="全部页" src="${esc(assetURL(current))}"></iframe>`;};
$('lbEditDoc').onclick = async () => {
  if (!current || !window.studio) return;
  const ext = (current.ext || '').toLowerCase();
  try {
    if (ext === 'html' || ext === 'htm') await window.studio.openHtmlEditor(vault.id, current.id);
    else if (ext === 'pdf') await window.studio.openPdfEditor(vault.id, current.id);
  } catch (err) { toast('打开编辑器失败：' + err.message); }
};
async function runLightboxConvert(btn) {
  if (!current || !window.studio) return;
  const fmt = btn.dataset.fmt;
  if (!fmt) return;
  const oldTxt = btn.textContent;
  btn.disabled = true; btn.textContent = '转换中…';
  try {
    const res = await window.studio.docConvert(vault.id, current.id, fmt);
    toast(`转换完成：${res.name}`);
  } catch (err) {
    toast('转换失败：' + err.message);
  } finally {
    btn.disabled = false; btn.textContent = oldTxt;
  }
}
$('lbConvertA').onclick = e => runLightboxConvert(e.currentTarget);
$('lbConvertB').onclick = e => runLightboxConvert(e.currentTarget);

/* ---------- 悬浮快捷筛选 & 视图弹窗 ---------- */
function closePop(){activePop = null;$('popover').hidden = true;$('popover').classList.remove('color-pop');}
function pushRecentColor(hex){
  const h = hex.toUpperCase();
  LS.set('recentColors', [h, ...LS.get('recentColors', []).filter(x => x !== h)].slice(0, 6));
}
function openPop(kind, refresh = false){
  if(!refresh && activePop === kind) return closePop();
  activePop = kind;const pop = $('popover');pop.hidden = false;pop.classList.toggle('color-pop', kind === 'color');pop.replaceChildren();
  if(kind === 'color'){
    const recents = LS.get('recentColors', ['#1E82B4','#E5484D','#F6C98E','#4788E5','#1C1D20','#1B8A7A']);
    const dotsHTML = COLOR_DOTS.map(([name, hx]) => {
      const isFam = COLORS[name];
      const on = isFam ? F.colors.has(name) : F.hexColor === hx;
      return `<button class="c-dot${on ? ' on' : ''}" data-fam="${isFam ? name : ''}" data-hx="${hx}" style="background:${hx}" title="${name}色"></button>`;
    }).join('');
    let matHTML = '';
    for(let r = 0; r < 4; r++){
      for(let c = 0; c < 12; c++){
        const hx = COLOR_SPECTRUM[r][c];
        matHTML += `<button class="c-cell${F.hexColor === hx ? ' on' : ''}" data-hx="${hx}" style="background:${hx}" title="${hx}"></button>`;
      }
      const nhx = COLOR_NEUTRALS[r];
      matHTML += `<span></span><button class="c-cell${r === 0 ? ' g-white' : ''}${F.hexColor === nhx ? ' on' : ''}" data-hx="${nhx}" style="background:${nhx}" title="${nhx}"></button>`;
    }
    const curHex = F.hexColor || '#3A7BD5';
    pop.innerHTML = `<div class="c-dots">${dotsHTML}</div>
<div class="c-matrix">${matHTML}</div>
<div class="c-foot">
  <div class="c-recent"><span class="rico" title="最近使用">↺</span>${recents.map(hx => `<button class="c-rdot" data-hx="${hx}" style="background:${hx}" title="${hx}"></button>`).join('')}</div>
  <div class="c-hexpill"><label class="c-wheel" title="自定义取色"><input type="color" id="hexPick" value="${esc(curHex)}"></label><input type="text" id="hexIn" value="${esc(F.hexColor)}" placeholder="#3A7BD5" maxlength="7"></div>
</div>
<div class="pop-row" style="margin-top:8px"><span>最小画面占比</span><input id="minPct" type="range" min="5" max="50" step="5" value="${F.colorMin}"><strong id="minPctV" class="tnum">${F.colorMin}%</strong><button class="link-btn" id="pClr">清除</button></div>`;
    const pickHex = hx => {const u = hx.toUpperCase();F.colors.clear();F.hexColor = F.hexColor === u ? '' : u;if(F.hexColor) pushRecentColor(F.hexColor);update();openPop('color', true);};
    pop.querySelectorAll('.c-dot').forEach(b => b.onclick = () => {
      if(b.dataset.fam){F.hexColor = '';const c = b.dataset.fam;F.colors.has(c) ? F.colors.delete(c) : F.colors.add(c);update();openPop('color', true);}
      else pickHex(b.dataset.hx);
    });
    pop.querySelectorAll('.c-cell,.c-rdot').forEach(b => b.onclick = () => pickHex(b.dataset.hx));
    $('hexPick').oninput = e => {F.colors.clear();F.hexColor = e.target.value.toUpperCase();$('hexIn').value = F.hexColor;pushRecentColor(F.hexColor);update();};
    $('hexIn').onkeydown = e => {if(e.key === 'Enter'){const v = $('hexIn').value.trim();if(!v || hexToRgb(v)){F.colors.clear();F.hexColor = v.toUpperCase();if(F.hexColor) pushRecentColor(F.hexColor);update();openPop('color', true);}else toast('请输入 6 位色值，如 #3A7BD5');}};
    $('minPct').oninput = e => {F.colorMin = +e.target.value;$('minPctV').textContent = F.colorMin + '%';if(F.hexColor) update();};
    $('pClr').onclick = () => {F.colors.clear();F.hexColor = '';update();openPop('color', true);};
  }else if(kind === 'primary'){
    pop.innerHTML = `<div class="pop-head"><span>按${profile.primaryFacet?.label || '分类'}筛选</span><small>右键排除</small></div><input id="prQ" class="field minor" placeholder="搜索…"><div id="prList" class="stags mt6" style="max-height:240px;overflow:auto"></div>`;
    const draw = () => {
      const q = $('prQ').value.trim().toLowerCase(), m = facet('primary', a => a.primaries);
      let ns = profile.primaryFacet?.fixedOrder ? [...profile.primaryFacet.values] : [...new Set([...F.primary, ...F.exPrimary, ...m.keys()])].sort((a, b) => (m.get(b) || 0) - (m.get(a) || 0));
      if(q) ns = ns.filter(r => matchKeys(keysForPrimary(r), q));
      const box = $('prList');box.replaceChildren();
      for(const r of ns.slice(0, 40)){
        const b = document.createElement('button');b.className = 'stag' + (F.primary.has(r) ? ' on' : '') + (F.exPrimary.has(r) ? ' excl' : '');
        b.innerHTML = `${avatarHTML(r)}<span>${esc(r.replace(/（.*$/, ''))}</span><b>${m.get(r) || 0}</b>`;
        b.onclick = () => {toggleSet('primary', 'exPrimary', r, false);draw();};
        b.oncontextmenu = e => {e.preventDefault();toggleSet('primary', 'exPrimary', r, true);draw();};
        box.append(b);
      }
    };
    $('prQ').oninput = draw;draw();$('prQ').focus();
  }else if(kind === 'code'){
    const entries = sorted(facet('codes', a => a.code ? [a.code] : []), [...F.codes, ...F.exCodes]);
    pop.innerHTML = `<div class="pop-head"><span>${profile.systemCode?.label || '系统编号'}</span><small>原样保留 · 右键排除</small></div><div class="stags" id="pcList"></div>`;
    for(const [c, n] of entries){
      const b = document.createElement('button');b.className = 'stag mono' + (F.codes.has(c) ? ' on' : '') + (F.exCodes.has(c) ? ' excl' : '');
      b.innerHTML = `<span>${esc(c)}</span><b>${n}</b>`;
      b.onclick = () => {toggleSet('codes', 'exCodes', c, false);openPop('code', true);};
      b.oncontextmenu = e => {e.preventDefault();toggleSet('codes', 'exCodes', c, true);openPop('code', true);};
      $('pcList').append(b);
    }
  }else if(kind === 'rating'){
    pop.innerHTML = `<div class="pop-head"><span>星级评分</span><button class="link-btn" id="rClr">清除</button></div><div class="chips" id="rtList"></div>`;
    for(const [label, fn, on] of [['★ ≥ 5', () => {F.minRating = F.minRating === 5 ? 0 : 5;F.unrated = false;}, F.minRating === 5], ['★ ≥ 4', () => {F.minRating = F.minRating === 4 ? 0 : 4;F.unrated = false;}, F.minRating === 4], ['★ ≥ 3', () => {F.minRating = F.minRating === 3 ? 0 : 3;F.unrated = false;}, F.minRating === 3], ['未评分', () => {F.minRating = 0;F.unrated = !F.unrated;}, F.unrated]]){
      const b = document.createElement('button');b.className = 'chip' + (on ? ' on' : '');b.textContent = label;b.onclick = () => {fn();update();openPop('rating', true);};$('rtList').append(b);
    }
    $('rClr').onclick = () => {F.minRating = 0;F.unrated = false;update();openPop('rating', true);};
  }else if(kind === 'format'){
    pop.innerHTML = `<div class="pop-head"><span>格式 · 构图 · 画面特征</span></div><div class="stags" id="pfFmt"></div><div class="pop-head mt6"><span>构图方向</span></div><div class="chips" id="pfRat"></div><div class="pop-head mt6"><span>画面特征</span></div><div class="chips" id="pfLk"></div>`;
    for(const [e, n] of sorted(facet('formats', a => [a.ext]), [...F.formats])){
      const b = document.createElement('button');b.className = 'stag mono' + (F.formats.has(e) ? ' on' : '');b.innerHTML = `<span>${e.toUpperCase()}</span><b>${n}</b>`;
      b.onclick = () => {F.formats.has(e) ? F.formats.delete(e) : F.formats.add(e);update();openPop('format', true);};$('pfFmt').append(b);
    }
    for(const [k, l] of Object.entries(RATIOS)){const b = document.createElement('button');b.className = 'chip' + (F.ratio === k ? ' on' : '');b.textContent = l;b.onclick = () => {F.ratio = F.ratio === k ? '' : k;update();openPop('format', true);};$('pfRat').append(b);}
    for(const [k, [l]] of Object.entries(LOOKS)){const b = document.createElement('button');b.className = 'chip' + (F.look === k ? ' on' : '');b.textContent = l;b.onclick = () => {F.look = F.look === k ? '' : k;update();openPop('format', true);};$('pfLk').append(b);}
  }else if(kind === 'view'){
    pop.innerHTML = `<div class="pop-head"><span>排列方式</span><small>Alt+1~5</small></div>
<div class="chips" style="margin-bottom:8px">
  <button class="chip${ui.view === 'justified' ? ' on' : ''}" data-v="justified">等高瀑布流</button>
  <button class="chip${ui.view === 'waterfall' ? ' on' : ''}" data-v="waterfall">等宽瀑布流</button>
  <button class="chip${ui.view === 'square' ? ' on' : ''}" data-v="square">规整方格</button>
  <button class="chip${ui.view === 'cards' ? ' on' : ''}" data-v="cards">标准卡片</button>
  <button class="chip${ui.view === 'list' ? ' on' : ''}" data-v="list">列表</button>
</div>
${ui.view === 'square' ? `<div class="pop-row" style="margin-bottom:6px"><span>方格填充</span><div class="seg"><button data-sq="0" class="${!ui.sqCover ? 'on' : ''}">完整</button><button data-sq="1" class="${ui.sqCover ? 'on' : ''}">铺满</button></div></div>` : ''}
<div class="pop-row"><span>排序</span><select id="pvSort" class="field" style="width:auto;padding:4px 8px">
<option value="relevance"${ui.sort === 'relevance' ? ' selected' : ''}>综合排序</option><option value="name"${ui.sort === 'name' ? ' selected' : ''}>文件名</option>${profile.systemCode ? `<option value="code"${ui.sort === 'code' ? ' selected' : ''}>系统编号</option>` : ''}${profile.rating ? `<option value="rating"${ui.sort === 'rating' ? ' selected' : ''}>星级 ↓</option>` : ''}<option value="size"${ui.sort === 'size' ? ' selected' : ''}>大小 ↓</option><option value="mtime"${ui.sort === 'mtime' ? ' selected' : ''}>修改日期 ↓</option></select></div>
<div class="pop-row"><span>缩略图大小</span><input id="pvSize" type="range" min="120" max="280" step="10" value="${ui.view === 'justified' ? ui.rowH : ui.cardSize}"></div>
<div class="pop-row"><span>图片圆角 <b id="pvRadVal" class="tnum">${ui.imgRadius}px</b></span><input id="pvRad" type="range" min="0" max="24" step="2" value="${ui.imgRadius}"></div>
<div class="pop-head mt6"><span>排列间距</span></div>
<div class="seg wide"><button data-g="2" class="${ui.gridGap === 2 ? 'on' : ''}">极紧</button><button data-g="6" class="${ui.gridGap === 6 ? 'on' : ''}">紧凑</button><button data-g="10" class="${ui.gridGap === 10 ? 'on' : ''}">标准</button><button data-g="18" class="${ui.gridGap === 18 ? 'on' : ''}">宽松</button></div>
<div class="pop-head mt6"><span>画布底色</span></div>
<div class="seg wide"><button data-b="none" class="${ui.bgMode === 'none' ? 'on' : ''}">无边框</button><button data-b="check" class="${ui.bgMode === 'check' ? 'on' : ''}">棋盘格</button><button data-b="solid" class="${ui.bgMode === 'solid' ? 'on' : ''}">纯白</button><button data-b="dark" class="${ui.bgMode === 'dark' ? 'on' : ''}">深灰</button></div>`;
    pop.querySelectorAll('[data-v]').forEach(b => b.onclick = () => {setView(b.dataset.v);openPop('view', true);});
    pop.querySelectorAll('[data-sq]').forEach(b => b.onclick = () => {ui.sqCover = b.dataset.sq === '1';LS.set('sqCover', ui.sqCover);applyPrefs();openPop('view', true);});
    $('pvSort').onchange = e => {ui.sort = e.target.value;LS.set('sort', ui.sort);update();};
    $('pvSize').oninput = e => {const v = +e.target.value;if(ui.view === 'justified'){ui.rowH = v;LS.set('rowH', v);}else{ui.cardSize = v;LS.set('cardSize', v);}layoutGrid();};
    $('pvRad').oninput = e => {const v = +e.target.value;ui.imgRadius = v;LS.set('imgRadius', v);$('pvRadVal').textContent = v + 'px';document.documentElement.style.setProperty('--img-radius', v + 'px');};
    pop.querySelectorAll('[data-g]').forEach(b => b.onclick = () => {ui.gridGap = +b.dataset.g;LS.set('gridGap', ui.gridGap);layoutGrid();openPop('view', true);});
    pop.querySelectorAll('[data-b]').forEach(b => b.onclick = () => {ui.bgMode = b.dataset.b;LS.set('bgMode', ui.bgMode);applyPrefs();openPop('view', true);});
  }
}
$('popover').addEventListener('click', e => e.stopPropagation());
$('popover').addEventListener('contextmenu', e => e.stopPropagation());
document.querySelectorAll('[data-pop]').forEach(b => b.onclick = e => {e.stopPropagation();openPop(b.dataset.pop);});
$('viewBtn').onclick = e => {e.stopPropagation();openPop('view');};
$('filterToggle').onclick = () => {ui.fstrip = !ui.fstrip;LS.set('fstrip', ui.fstrip);applyPrefs();};
document.addEventListener('click', e => {if(activePop && !e.target.closest('#popover,.pill.right')) closePop();});

/* ---------- 批量操作 ---------- */
let batchMode = 'add', batchPrimaries = [];
$('selNone').onclick = () => {selected.clear();renderBatch();syncItemStates();};
$('selAll').onclick = () => {shown.forEach(a => selected.add(a.id));renderBatch();syncItemStates();};
$('bDel').onclick = () => deleteAssets([...selected]);
$('bRate').onclick = () => {
  const n = prompt('给已选素材打几星？（0–5）', '5');if(n == null) return;const r = parseInt(n, 10);
  if(!(r >= 0 && r <= 5)) return toast('请输入 0 到 5 的整数');
  batchSave({rating:r, favorite:r >= 4}, r ? `已评 ${r} 星` : '已清除评分');
};
async function batchSave(data, msg){
  const ids = [...selected];pushUndo(ids);
  try{const r = await postJSON('/api/tags/batch', {ids, ...data});toast(`${msg}（${r.count} 份）`);await fetchVaultData(true);}catch(e){toast('批量操作失败：' + e.message);}
}
function renderBatchPrimaries(){
  primaryPicker($('batchRoles'), batchPrimaries, F.series.size === 1 ? [...F.series][0] : '', $('batchRoleSearch').value, r => {batchPrimaries = batchPrimaries.includes(r) ? batchPrimaries.filter(x => x !== r) : [...batchPrimaries, r];renderBatchPrimaries();});
}
$('bTags').onclick = () => {batchPrimaries = [];$('batchTags').value = '';$('batchRoleSearch').value = '';$('batchCount').textContent = `对已选的 ${selected.size} 份素材操作`;renderBatchPrimaries();$('batchDialog').showModal();};
$('batchRoleSearch').addEventListener('input', renderBatchPrimaries);
document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {batchMode = b.dataset.mode;document.querySelectorAll('[data-mode]').forEach(x => x.classList.toggle('on', x === b));});
$('batchClose').onclick = () => $('batchDialog').close();
$('batchSave').onclick = async () => {
  const list = [...batchPrimaries.map(r => pPrefix() + r), ...$('batchTags').value.split(/[,，\n]/).map(s => s.trim()).filter(Boolean)];
  if(!list.length) return toast('请选择分类或填写标签');
  $('batchDialog').close();await batchSave(batchMode === 'add' ? {add:list} : {remove:list}, batchMode === 'add' ? '已添加' : '已移除');
};
let boardPick = new Set();
$('bBoard').onclick = () => {
  boardPick = new Set();$('boardNew').value = '';$('boardCount').textContent = `将已选的 ${selected.size} 份素材加入收藏夹`;
  const box = $('boardChoices');box.replaceChildren();
  for(const b of allBoards()){const c = document.createElement('button');c.type = 'button';c.className = 'chip';c.textContent = '📁 ' + b;c.onclick = () => {boardPick.has(b) ? boardPick.delete(b) : boardPick.add(b);c.classList.toggle('on');};box.append(c);}
  $('boardDialog').showModal();
};
$('boardClose').onclick = () => $('boardDialog').close();
$('boardSave').onclick = async () => {const n = $('boardNew').value.trim();if(n) boardPick.add(n);if(!boardPick.size) return toast('请选择或新建收藏夹');$('boardDialog').close();await batchSave({addBoards:[...boardPick]}, '已加入收藏夹');};

/* ---------- 搜索联想与状态序列化 ---------- */
let sugg = [], suggOn = -1, searchT;
function pushHistory(q){if(!q || !vault) return;const k = `hist.${vault.id}`;LS.set(k, [q, ...LS.get(k, []).filter(x => x !== q)].slice(0, 8));}
function hl(text, q){const i = text.toLowerCase().indexOf(q);return i < 0 || !q ? esc(text) : esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + esc(text.slice(i + q.length));}
function buildSuggest(){
  const raw = $('search').value, tk = raw.endsWith(' ') ? '' : (raw.split(/\s+/).pop() || '').toLowerCase();
  const G = [];sugg = [];const add = (t, items) => {if(items.length) G.push([t, items]);};
  if(!tk){
    add('最近搜索', LS.get(`hist.${vault?.id}`, []).slice(0, 5).map(h => ({type:'history', value:h, html:esc(h), icon:'🕘'})));
  }else if(!tk.startsWith('-') && !tk.includes(':')){
    const ps = [];
    for(const r of new Set([...(profile.primaryFacet?.values || []), ...assets.flatMap(a => a.primaries)])){
      const ks = keysForPrimary(r);let s = ks.includes(tk) ? 3 : ks.some(k => k.startsWith(tk)) ? 2 : ks.some(k => k.includes(tk)) ? 1 : 0;
      if(s) ps.push([s, assets.filter(a => a.primaries.includes(r)).length, r]);
    }
    ps.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
    add(profile.primaryFacet?.label || '分类', ps.slice(0, 6).map(([, n, r]) => ({type:'primary', value:r, html:hl(r, tk), count:n, av:r})));
    if(profile.systemCode){
      const up = tk.toUpperCase(), codes = [...codeCounts()].filter(([c]) => c.startsWith(up));
      add(profile.systemCode.label, codes.slice(0, 4).map(([c, n]) => ({type:'codes', value:c, html:`<span class="badge">${esc(c)}</span>`, count:n})));
    }
    const cols = Object.entries(COLOR_ALIAS).filter(([, ks]) => ks.some(k => k.startsWith(tk)));
    add('颜色', cols.map(([c]) => ({type:'colors', value:c, html:`<span class="sdot" style="display:inline-block;background:${COLORS[c]}"></span> ${c}色`, icon:''})));
    const files = assets.filter(a => a.name.toLowerCase().includes(tk)).slice(0, 4);
    add('文件', files.map(a => ({type:'file', value:a.id, html:hl(a.name, tk), icon:'📄'})));
  }
  const box = $('suggest');if(!G.length){box.hidden = true;return;}
  let html = '', k = 0;
  for(const [title, items] of G){
    html += `<div class="sgroup"><small>${title}</small>`;
    for(const it of items){sugg.push(it);html += `<button class="sitem" data-k="${k++}" role="option">${it.av ? avatarHTML(it.av) : `<span style="width:20px;text-align:center">${it.icon ?? ''}</span>`}<span>${it.html}</span>${it.count != null ? `<em>${it.count}</em>` : ''}</button>`;}
    html += '</div>';
  }
  box.innerHTML = html;box.hidden = false;suggOn = -1;
}
function applySuggest(it){
  const raw = $('search').value, parts = raw.trim().split(/\s+/).filter(Boolean);
  if(it.type !== 'history' && !raw.endsWith(' ')) parts.pop();
  $('search').value = parts.join(' ');$('suggest').hidden = true;
  if(it.type === 'history'){$('search').value = it.value;convertTerms();}
  else if(it.type === 'file'){update();const a = byId.get(it.value);if(a){inspect(a);openLightbox(a);}return;}
  else{pushHistory(it.value);addFilter(it.type, it.value);}
  $('clearQ').hidden = !$('search').value;update();
}
$('suggest').addEventListener('mousedown', e => {const b = e.target.closest('[data-k]');if(b){e.preventDefault();applySuggest(sugg[+b.dataset.k]);}});
$('search').addEventListener('input', () => {$('clearQ').hidden = !$('search').value;buildSuggest();clearTimeout(searchT);searchT = setTimeout(() => update(), 110);});
$('search').addEventListener('focus', buildSuggest);
$('search').addEventListener('blur', () => setTimeout(() => $('suggest').hidden = true, 120));
$('clearQ').onclick = () => {$('search').value = '';$('clearQ').hidden = true;update();};
$('scopeBtn').onclick = clearAll;$('syntaxBtn').onclick = () => $('helpDialog').showModal();
$('aiSearchBtn').onclick = () => {
  aiMode = !aiMode;
  $('aiSearchBtn').classList.toggle('on', aiMode);
  $('search').closest('.pill.left').classList.toggle('ai-on', aiMode);
  $('search').closest('.sbox').classList.toggle('ai-on', aiMode);
  $('syntaxBtn').hidden = aiMode;
  if(aiMode){
    $('search').placeholder = profile?.id === 'shoes'
      ? 'AI 描述画面：如 粉色厚底洞洞鞋、深色复古板鞋、白色玛丽珍…'
      : 'AI 描述画面：如 粉色可爱的草莓熊、黑白线稿米奇、蓝色背景史迪奇…';
    $('search').focus();
    toast('已开启 AI 描述搜索：直接用一句话描述画面');
  }else{
    applyProfileUI();
  }
  if($('search').value.trim()) update();
};
$('search').addEventListener('keydown', e => {
  const open = !$('suggest').hidden;
  if(e.key === 'ArrowDown' && open){e.preventDefault();const it = [...$('suggest').querySelectorAll('.sitem')];if(!it.length) return;suggOn = (suggOn + 1) % it.length;it.forEach((x, i) => x.classList.toggle('on', i === suggOn));}
  else if(e.key === 'ArrowUp' && open){e.preventDefault();const it = [...$('suggest').querySelectorAll('.sitem')];if(!it.length) return;suggOn = (suggOn - 1 + it.length) % it.length;it.forEach((x, i) => x.classList.toggle('on', i === suggOn));}
  else if(e.key === 'Enter'){e.preventDefault();if(aiMode){$('suggest').hidden = true;runAiSearch();}else if(open && suggOn >= 0) applySuggest(sugg[suggOn]);else{convertTerms();$('suggest').hidden = true;update();}}
  else if(e.key === 'Backspace' && !e.target.value){const P = pillList();if(P.length){P[P.length - 1].drop(F);update();}}
  else if(e.key === 'Escape'){if(open) $('suggest').hidden = true;else e.target.blur();}
});

function serializeState(){
  const o = {};
  for(const [k, v] of Object.entries(F)){
    if(k === 'dims'){o.dims = {};for(const [dk, dv] of Object.entries(v)) if(dv.size) o.dims[dk] = [...dv];}
    else if(v instanceof Set) o[k] = [...v];
    else o[k] = v;
  }
  o.q = $('search').value.trim();return o;
}
function applySaved(o){
  F = emptyF();
  for(const [k, v] of Object.entries(o || {})){
    if(k === 'q'){$('search').value = v || '';$('clearQ').hidden = !$('search').value;}
    else if(k === 'dims'){for(const [dk, dv] of Object.entries(v || {})) F.dims[dk] = new Set(dv);}
    else if(F[k] instanceof Set) F[k] = new Set(v || []);
    else if(k in F) F[k] = v;
  }
  update();
}

/* ---------- 偏好 / 快捷键 / 主进程事件 ---------- */
function setView(v){ui.view = v;LS.set('view', v);layoutGrid();}
function applyPrefs(){
  document.documentElement.style.setProperty('--img-radius', ui.imgRadius + 'px');
  const theme = LS.get('theme', 'light');
  document.documentElement.dataset.theme = theme;
  window.studio?.setThemeOverlay?.(theme);
  document.body.classList.toggle('bg-none', ui.bgMode === 'none');
  document.body.classList.toggle('bg-solid', ui.bgMode === 'solid');
  document.body.classList.toggle('bg-dark', ui.bgMode === 'dark');
  document.body.classList.toggle('sq-cover', !!ui.sqCover);
  document.body.classList.toggle('noside', LS.get('noside', false));
  document.body.classList.toggle('noinsp', LS.get('noinsp', false));
  $('fstrip').classList.toggle('open', ui.fstrip);
  $('filterToggle').classList.toggle('on', ui.fstrip);
  $('toggleInsp').classList.toggle('on', !LS.get('noinsp', false));
}
function toggleSidebar(){
  if(matchMedia('(max-width:860px)').matches) document.body.classList.toggle('mside');
  else{LS.set('noside', !LS.get('noside', false));applyPrefs();}
  setTimeout(layoutGrid, 220);
}
function toggleInspector(){
  if(matchMedia('(max-width:860px)').matches) document.body.classList.toggle('minsp');
  else{LS.set('noinsp', !LS.get('noinsp', false));applyPrefs();}
  setTimeout(layoutGrid, 220);
}
$('theme').onclick = () => {LS.set('theme', LS.get('theme', 'light') === 'dark' ? 'light' : 'dark');applyPrefs();};
$('toggleSide').onclick = toggleSidebar;$('openSide').onclick = toggleSidebar;$('toggleInsp').onclick = toggleInspector;
$('refresh').onclick = async () => {await fetchVaultData(true);toast('已重新扫描素材');};
$('help').onclick = () => $('helpDialog').showModal();$('helpClose').onclick = () => $('helpDialog').close();
$('mcpPill').onclick = async () => {
  const [info, st] = await Promise.all([window.studio.getMcpInfo(), window.studio.aiStatus?.() || Promise.resolve({})]);
  $('mcpStatusLine').textContent = info.running ? `● 本机服务运行中（127.0.0.1:${info.port} · MCP + 浏览器采集插件）` : '○ 端口被占用，仍可使用 stdio 脚本离线接入';
  $('mcpAllowWrite').checked = info.allowWrite !== false;
  $('aiModelBadges').innerHTML = [
    st.u2net ? '✓ u2net 去背景' : '○ u2net 未就绪',
    st.ocr ? '✓ PP-OCRv4' : '○ OCR 未就绪',
    (st.clip_vision && st.clip_text) ? '✓ CLIP 语义' : '○ CLIP 未就绪'
  ].join(' · ');
  $('mcpHttpUrl').value = info.url;
  $('mcpConfigJson').value = JSON.stringify({ mcpServers: { 'photo-studio': { command: 'node', args: [info.stdioPath] } } }, null, 2);
  $('mcpDialog').showModal();
};
$('mcpAllowWrite').onchange = async e => {
  await window.studio.setMcpPerms({ allowWrite: e.target.checked });
  toast(e.target.checked ? 'MCP 已开启：允许 Agent 修改标签' : 'MCP 已切换为：仅只读模式');
};
$('openExtBtn').onclick = () => { window.studio.openExtDir?.(); toast('已打开插件目录：在 Edge/Chrome 扩展页开启开发者模式并加载此文件夹'); };
$('runOcrIdx').onclick = async () => {
  if(!vault) return;
  $('aiTaskLog').textContent = '正在用 PP-OCRv4 批量识别画面文字（每批 150 张）…';
  try{
    const r = await window.studio.aiOcrIndex(vault.id, 150);
    $('aiTaskLog').textContent = `OCR 完成：本次新增 ${r.done} 张，累计 ${r.total} 张${r.remaining ? `（剩余 ${r.remaining} 张，可再次点击继续）` : '（全库完成）'}`;
    await fetchVaultData(true);
  }catch(e){$('aiTaskLog').textContent = 'OCR 失败：' + e.message;}
};
$('runClipIdx').onclick = async () => {
  if(!vault) return;
  $('aiTaskLog').textContent = '正在计算本地 CLIP 语义向量（每批 250 张）…';
  try{
    const r = await window.studio.aiClipIndex(vault.id, 250);
    $('aiTaskLog').textContent = `CLIP 完成：本次新增 ${r.done} 张，累计 ${r.total} 张${r.remaining ? `（剩余 ${r.remaining} 张，可再次点击继续）` : '（全库完成）'}`;
  }catch(e){$('aiTaskLog').textContent = 'CLIP 索引失败：' + e.message;}
};
$('mcpClose').onclick = () => $('mcpDialog').close();
$('mcpCopyBtn').onclick = async () => {
  try { await navigator.clipboard.writeText($('mcpConfigJson').value); toast('MCP 配置 JSON 已复制'); } catch { toast('复制失败'); }
};

window.studio.onIndexProgress(({done, total, updated}) => {
  const el = $('indexStatus');
  if(total > 0 && done < total){el.hidden = false;el.textContent = `正在后台建立视觉索引 ${done} / ${total}`;}
  else{
    el.hidden = true;
    if(updated > 0) fetch(`${apiBase()}/api/visual-index`).then(r => r.json()).then(v => {vis = v;assets.forEach(derive);update(true);if(current) inspect(current, true);}).catch(() => {});
  }
});
window.studio.onFilesUpdated(() => {fetchVaultData(true);});
window.studio.onFocusAsset?.(id => {
  const a = byId.get(id);
  if(a){inspect(a);const i = shown.indexOf(a);if(i >= 0){focusIdx = i;scrollToIdx(i);syncItemStates();}}
});
window.studio.onAnnotateAsset?.(async id => {
  await fetchVaultData(true);
  const a = byId.get(id);
  if(a) openMoodboard([a]);
});

document.addEventListener('keydown', e => {
  if(mbOpen && !window.MoodboardAnnotate?.isMinimized?.() && window.MoodboardAnnotate?.handleKeydown(e)) return;
  const tag = e.target.tagName, typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's'){if(current){e.preventDefault();saveCurrent();}return;}
  if((e.ctrlKey || e.metaKey) && e.key === '\\'){e.preventDefault();toggleSidebar();return;}
  if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i'){e.preventDefault();toggleInspector();return;}
  if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j'){e.preventDefault();openQuickJump('jump');return;}
  if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'){e.preventDefault();openQuickJump('cmd');return;}
  if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing){e.preventDefault();undo();return;}
  if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !typing && !window.getSelection()?.toString()){const t = current || shown[focusIdx];if(t){e.preventDefault();copyImage(t);}return;}
  if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && !typing && vault){
    e.preventDefault();
    const folder = F.series.size === 1 ? (assets.find(a => a.character === [...F.series][0])?.source || [...F.series][0]) : '';
    window.studio.pasteToVault?.(vault.id, folder === '根目录' ? '' : folder).then(async r => {
      if(r?.ok){toast(`已粘贴图片到「${r.vaultName}」：${r.name}`);await fetchVaultData(true);}
      else toast('剪贴板中没有图片（可在 PS 中按 Ctrl+C 复制后再粘贴）');
    }).catch(err => toast('粘贴失败：' + err.message));
    return;
  }
  if(e.altKey && ['1', '2', '3', '4', '5'].includes(e.key)){e.preventDefault();setView(['justified', 'waterfall', 'square', 'cards', 'list'][+e.key - 1]);return;}
  if(document.querySelector('dialog[open]')) return;
  if(typing){if(e.key === 'Escape' && tag !== 'INPUT') e.target.blur();return;}
  if(e.key === '/'){e.preventDefault();$('search').focus();return;}
  if(e.key === '?'){e.preventDefault();$('helpDialog').showModal();return;}
  if(e.key === 'Escape'){
    if(mbOpen) return closeMoodboard();
    if(cmpOpen) return closeCompare();
    if(!$('vaultMenu').hidden){$('vaultMenu').hidden = true;return;}
    if(activePop) return closePop();
    if(lbOpen) return closeLightbox();
    if(selected.size){selected.clear();renderBatch();syncItemStates();}
    return;
  }
  if(e.ctrlKey || e.metaKey || e.altKey) return;
  if(e.key.toLowerCase() === 'v' && selected.size >= 2){e.preventDefault();return openCompare();}
  if(e.key.toLowerCase() === 'b' && (selected.size >= 1 || current)){e.preventDefault();return openMoodboard();}
  if(lbOpen && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')){e.preventDefault();return step(e.key === 'ArrowLeft' ? -1 : 1);}
  const mv = {ArrowLeft:-1, ArrowRight:1, ArrowUp:-V.cols, ArrowDown:V.cols}[e.key];
  if(mv){e.preventDefault();focusIdx = Math.max(0, Math.min(shown.length - 1, (focusIdx < 0 ? 0 : focusIdx + mv)));scrollToIdx(focusIdx);inspect(shown[focusIdx]);syncItemStates();return;}
  const target = current || shown[focusIdx];
  if((e.key === ' ' || e.key === 'Enter') && target){e.preventDefault();lbOpen ? closeLightbox() : openLightbox(target);}
  else if(profile?.quickTagMode && /^[1-8]$/.test(e.key) && target){
    const cands = getQuickCandidates(target), t = cands[+e.key - 1];if(t) toggleQuickTag(target, t);
  }
  else if(profile?.quickTagMode && e.key.toLowerCase() === 'n') jumpNextUnlabeled();
  else if(e.key.toLowerCase() === 'm' && target){e.preventDefault();$('tagInput').focus();}
  else if(profile?.rating && /^[0-5]$/.test(e.key) && target) setRating(target, +e.key);
  else if(e.key.toLowerCase() === 'c' && target) copyPath(target);
  else if(e.key.toLowerCase() === 'x' && shown[focusIdx]) toggleSel(shown[focusIdx].id);
});
window.addEventListener('beforeunload', e => {if(isDirty()){e.preventDefault();e.returnValue = '';}});

initApp();


/* ---------- v2.0：外部图片以图搜图 + CLIP 语义搜图 + 无损工具 + 情绪板 + Ctrl+J/K ---------- */
async function runAiSearch(){
  const q = $('search').value.trim();
  clipHits = null;
  if(!q || !vault){update();return;}
  if(window.studio.aiClipSearch){
    try{
      const r = await window.studio.aiClipSearch(vault.id, q);
      if(r?.ok && r.hits?.length) clipHits = new Map(r.hits);
    }catch{}
  }
  update();
}

// 1. v2.1 升级：使用图片搜索（支持外部图/库内图拖入搜索框 + 缩略图胶囊 + 视觉/语义切换）
function clearImgSearch(){
  imgSearchHits = null;imgSearchLabel = '';imgSearchCtx = null;
  $('imgSearchChip').hidden = true;
  update();
}
async function runImageSearch(filePath, label, thumbUrl, mode = 'auto', assetId = ''){
  if((!filePath && !assetId) || !vault) return;
  imgSearchCtx = { filePath, assetId, thumbUrl: thumbUrl || '', label: label || (filePath ? filePath.split(/[\\/]/).pop() : '图片'), mode };
  if(thumbUrl) $('imgSearchThumb').src = thumbUrl;
  $('imgSearchChip').hidden = false;
  $('imgSearchMode').textContent = mode === 'visual' ? '视觉' : '语义';
  toast(mode === 'visual' ? '正在按视觉构图与配色检索相似素材…' : '正在用本地 CLIP 检索同主题与相似素材…');
  try{
    const r = assetId
      ? await window.studio.aiImageSearchAsset(vault.id, assetId, mode)
      : await window.studio.aiImageSearch(vault.id, filePath, mode);
    if(r?.ok && r.hits?.length){
      imgSearchHits = new Map(r.hits);
      imgSearchLabel = imgSearchCtx.label;
      $('imgSearchMode').textContent = r.mode === 'clip' ? '语义' : '视觉';
      update();
      toast(`以图搜图完成（${r.mode === 'clip' ? 'CLIP 语义' : '视觉相似'} · 找到 ${r.hits.length} 份素材）`);
    }else toast('未找到画面相似的素材');
  }catch(e){toast('以图搜图失败：' + e.message);}
}
$('imgSearchClear').onclick = clearImgSearch;
$('imgSearchMode').onclick = () => {
  if(!imgSearchCtx) return;
  const next = imgSearchCtx.mode === 'visual' ? 'auto' : 'visual';
  runImageSearch(imgSearchCtx.filePath, imgSearchCtx.label, imgSearchCtx.thumbUrl, next, imgSearchCtx.assetId);
};
const searchPill = $('search').closest('.pill.left');
searchPill.addEventListener('dragover', e => {
  if(e.dataTransfer.types.includes('Files')){e.preventDefault();e.stopPropagation();searchPill.classList.add('img-drop');}
});
searchPill.addEventListener('dragleave', () => searchPill.classList.remove('img-drop'));
searchPill.addEventListener('drop', async e => {
  if(!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();e.stopPropagation();searchPill.classList.remove('img-drop');
  dragDepth = 0;$('dropOverlay').hidden = true;
  const f = e.dataTransfer.files[0];
  if(f){
    const thumb = URL.createObjectURL(f);
    await runImageSearch(window.studio.getPathForFile(f), f.name, thumb, 'auto');
  }
});
$('imgSearchBtn').onclick = () => $('imgSearchFile').click();
$('imgSearchFile').onchange = async e => {
  const f = e.target.files[0];e.target.value = '';
  if(f){
    const thumb = URL.createObjectURL(f);
    await runImageSearch(window.studio.getPathForFile(f), f.name, thumb, 'auto');
  }
};

// 2. 无损图片小工具（u2net 去背景 / 去白边 / 转 WebP / PP-OCRv4 识字）
$('mediaTools').addEventListener('click', async e => {
  const btn = e.target.closest('[data-tool]');
  if(!btn || !current || !vault) return;
  const tool = btn.dataset.tool;
  btn.disabled = true;
  const origText = btn.textContent;
  btn.textContent = '处理中…';
  try{
    if(tool === 'ocr'){
      const r = await window.studio.aiOcrFile(vault.id, current.id);
      if(r?.text){
        await navigator.clipboard.writeText(r.text).catch(() => {});
        toast(`识别到文字（已复制）：${r.text.slice(0, 60)}`);
      }else toast('未在画面中识别到文字');
    }else{
      const r = await window.studio.aiTool(vault.id, current.id, tool, {format:'webp', quality:85});
      toast(`已无损另存新文件：${r.name}`);
      await fetchVaultData(true);
    }
  }catch(err){toast('处理失败：' + err.message);}
  finally{btn.disabled = false;btn.textContent = origText;}
});

// 3. v2.2：情绪板画布 + CleanShot 截图批注 + Adobe AI 图层层级管理
let mbOpen = false;
function openMoodboard(explicitList){
  const list = explicitList || (selected.size ? [...selected].map(id => byId.get(id)).filter(Boolean).slice(0, 16) : (current ? [current] : []));
  if(!list.length) return toast('请先选中至少 1 份素材');
  mbOpen = true;
  window.MoodboardAnnotate.open(list, {
    previewURL,
    toast,
    getVault: () => vault,
    getAssetById: id => byId.get(id),
    refreshVault: () => fetchVaultData(true),
    onClose: () => { mbOpen = false; }
  });
}
function closeMoodboard(){ mbOpen = false; window.MoodboardAnnotate?.close(); }
$('bMoodboard').onclick = () => openMoodboard();
$('mbClose').onclick = closeMoodboard;

// 4. v2.1：Ctrl+J 拼音快跳 & Ctrl+K 选中素材无损工具箱 + 全局命令面板
let qjMode = 'jump', qjItems = [], qjIdx = 0;
function getToolTargets(){
  if(selected.size) return [...selected].map(id => byId.get(id)).filter(Boolean);
  if(current) return [current];
  if(shown[focusIdx]) return [shown[focusIdx]];
  return [];
}
$('bTools').onclick = () => openQuickJump('cmd');
function openQuickJump(mode){
  qjMode = mode;
  $('qjInput').value = '';
  const targets = getToolTargets();
  $('qjInput').placeholder = mode === 'cmd'
    ? (targets.length ? `在选择上运行一个工具（已选 ${targets.length} 份）或输入命令…` : '输入命令（截图 / 搁板 / 切换库 / 视图 / 主题 / AI 索引）…')
    : '输入中文或拼音快跳到分类、文件夹或收藏夹…';
  renderQuickJump();
  $('quickJumpDialog').showModal();
  $('qjInput').focus();
}
function renderQuickJump(){
  const q = $('qjInput').value.trim().toLowerCase();
  const groups = [];
  if(qjMode === 'cmd'){
    const targets = getToolTargets();
    if(targets.length){
      const tCount = targets.length;
      const imgTools = [
        ['🗜️', '压缩图像 Compress Images', '格式相同，但更小', 'compress 压缩 变小', () => openMediaTool('compress', targets)],
        ['🔄', '转换图片 Convert Images', 'JPEG、WebP、PNG、AVIF', 'convert 转换 格式 webp jpg png avif', () => openMediaTool('convert', targets)],
        ['📐', '调整图片大小 Resize Images', '按长边像素或百分比', 'resize 缩放 尺寸 大小', () => openMediaTool('resize', targets)],
        ['✂️', '裁剪、旋转和翻转 Crop, Rotate and Flip', '按比例或自由裁剪', 'crop rotate flip 裁剪 旋转 翻转', () => openMediaTool('transform', targets)],
        ['🧩', '拼贴 Collage', '并排或网格拼贴', 'collage 拼贴 拼图 并排 网格', () => openMediaTool('collage', targets)],
        ['✨', '以此图搜相似（视觉 / 语义）', '以图搜图', 'similar 相似 以图搜图', () => runImageSearch('', targets[0].name, previewURL(targets[0]), 'auto', targets[0].id)],
        ['🪄', 'AI 去背景 (u2net 标准版)', '另存透明 PNG', 'rembg 抠图 去背景', () => runQuickBatchTool('rembg', targets)],
        ['⬜', '自动去白边 / 透明边', '另存新图', 'trim 去白边 裁边', () => runQuickBatchTool('trim', targets)],
        ['🔤', 'PP-OCRv4 识别画面文字', '提取中英文并复制', 'ocr 识字 文字', async () => {
          try{
            const r = await window.studio.aiOcrFile(vault.id, targets[0].id);
            if(r?.text){await navigator.clipboard.writeText(r.text).catch(() => {});toast(`识别到文字（已复制）：${r.text.slice(0, 60)}`);}
            else toast('未在画面中识别到文字');
          }catch(e){toast('识字失败：' + e.message);}
        }]
      ];
      const matched = imgTools.filter(([, l, s, kw]) => !q || l.toLowerCase().includes(q) || s.includes(q) || kw.includes(q));
      if(matched.length) groups.push([`图片工具 · 已选 ${tCount} 份（全部无损另存，不覆盖原图）`, matched.map(([ico, label, tag, , fn]) => ({ico, label, tag, fn}))]);
    }
    const cmds = [
      ['📸', '区域截图 (Ctrl+A)', '全局截图', 'screenshot 截图', () => window.studio.startCapture?.('area')],
      ['🪟', '显示 / 隐藏顶部吸附搁板', 'Notch Shelf', 'shelf 搁板 顶部', () => window.studio.toggleShelf?.()],
      ['🎨', '切换亮 / 暗模式', '主题', 'theme dark light 主题 暗黑', () => $('theme').click()],
      ['🎲', '随机灵感漫游', '视图', 'random 随机 漫游', () => {F = emptyF();randSeed = new Map(assets.map(a => [a.id, Math.random()]));update();}],
      ['▦', '等高瀑布流 (Alt+1)', '排列', 'justified 瀑布流', () => setView('justified')],
      ['▥', '等宽瀑布流 (Alt+2)', '排列', 'waterfall 瀑布流', () => setView('waterfall')],
      ['⊞', '规整方格 (Alt+3)', '排列', 'square 方格', () => setView('square')],
      ['📂', '打开其他本地文件夹 (Obsidian 多库)', '素材库', 'vault folder 文件夹', openFolderVault],
      ['⚙️', 'AI 引擎 / OCR / CLIP / MCP 设置', '工具', 'mcp ai ocr clip', () => $('mcpPill').click()],
      ['🧩', '打开浏览器采集插件目录', '采集', 'extension 插件', () => window.studio.openExtDir?.()],
      ['🧹', '清空全部筛选', '筛选', 'clear 清空', clearAll]
    ];
    for(const v of vaultsList) cmds.push(['📁', `切换到「${v.name}」`, '素材库', v.name.toLowerCase(), () => loadVault(v.id)]);
    const matchedCmds = cmds.filter(([, l, t, kw]) => !q || l.toLowerCase().includes(q) || t.includes(q) || kw.includes(q));
    if(matchedCmds.length) groups.push(['全局命令', matchedCmds.map(([ico, label, tag, , fn]) => ({ico, label, tag, fn}))]);
  }else{
    const list = [];
    for(const p of primaryNamesFor('')){
      if(!q || matchKeys(keysForPrimary(p), q)) list.push({ico:'🏷️', label:p, tag:profile.primaryFacet?.label || '分类', fn:() => {F = emptyF();F.primary.add(p);update();}});
    }
    for(const s of [...new Set(assets.map(a => a.character))]){
      if(!q || matchKeys(keysForSeries(s), q)) list.push({ico:'📂', label:s, tag:profile.sourceLabel || '文件夹', fn:() => {F = emptyF();F.series.add(s);update();}});
    }
    for(const b of allBoards()){
      if(!q || b.toLowerCase().includes(q)) list.push({ico:'📌', label:b, tag:'收藏夹', fn:() => {F = emptyF();F.boards.add(b);update();}});
    }
    if(list.length) groups.push(['快速跳转', list.slice(0, 14)]);
  }
  qjItems = [];qjIdx = 0;
  const box = $('qjList');box.replaceChildren();
  for(const [gTitle, items] of groups){
    const gh = document.createElement('div');gh.className = 'qj-group';gh.textContent = gTitle;box.append(gh);
    for(const it of items){
      const idx = qjItems.length;
      qjItems.push(it);
      const b = document.createElement('button');b.className = 'qj-item' + (idx === 0 ? ' on' : '');
      b.dataset.idx = idx;
      b.innerHTML = `<span class="qj-ico">${it.ico || '✦'}</span><span>${esc(it.label)}</span><small>${esc(it.tag)}</small>`;
      b.onclick = () => {$('quickJumpDialog').close();it.fn();};
      box.append(b);
    }
  }
}
$('qjInput').oninput = renderQuickJump;
$('qjInput').onkeydown = e => {
  if(e.key === 'ArrowDown'){e.preventDefault();qjIdx = (qjIdx + 1) % Math.max(1, qjItems.length);}
  else if(e.key === 'ArrowUp'){e.preventDefault();qjIdx = (qjIdx - 1 + Math.max(1, qjItems.length)) % Math.max(1, qjItems.length);}
  else if(e.key === 'Enter' && qjItems[qjIdx]){e.preventDefault();$('quickJumpDialog').close();qjItems[qjIdx].fn();return;}
  else if(e.key === 'Escape'){$('quickJumpDialog').close();return;}
  else return;
  $('qjList').querySelectorAll('.qj-item').forEach(el => el.classList.toggle('on', +el.dataset.idx === qjIdx));
  $('qjList').querySelector('.qj-item.on')?.scrollIntoView({block:'nearest'});
};

// 5. v2.1 无损媒体工具弹窗（Compress / Convert / Resize / Crop-Rotate-Flip / Collage）
$('mtClose').onclick = () => $('mediaToolDialog').close();
async function runQuickBatchTool(tool, targets, opts = {}){
  if(!targets.length || !vault) return;
  toast(`正在处理 ${targets.length} 份素材（无损另存新文件）…`);
  try{
    const r = targets.length === 1
      ? await window.studio.aiTool(vault.id, targets[0].id, tool, opts)
      : await window.studio.aiToolBatch(vault.id, targets.map(t => t.id), tool, opts);
    toast(targets.length === 1 ? `已另存新文件：${r.name}` : `批量完成：已另存 ${r.count} 份新文件`);
    await fetchVaultData(true);
  }catch(e){toast('处理失败：' + e.message);}
}

function openMediaTool(kind, targets){
  if(!targets?.length) return toast('请先选中至少 1 份素材');
  const dlg = $('mediaToolDialog'), body = $('mtBody'), foot = $('mtFoot');
  body.replaceChildren();foot.replaceChildren();
  $('mtSub').textContent = `已选 ${targets.length} 份 · 全部另存新文件，绝不覆盖原图`;

  if(kind === 'compress'){
    $('mtTitle').textContent = '压缩图像 Compress Images';
    body.innerHTML = `
      <div class="mt-row"><label>输出格式</label><span>保持原格式（同格式压小体积）</span></div>
      <div class="mt-row"><label>压缩质量</label><input id="mtQual" type="range" min="35" max="95" step="5" value="80" style="flex:1"><strong id="mtQualV" class="tnum">80%</strong></div>
      <div class="mt-note">将在原目录另存为 <code>*_min.原扩展名</code>，保留原图完好无损。</div>`;
    $('mtQual').oninput = e => { $('mtQualV').textContent = e.target.value + '%'; };
    foot.innerHTML = `<button type="button" id="mtCancel">取消</button><button type="button" id="mtRun" class="primary">开始压缩（${targets.length} 份）</button>`;
    $('mtCancel').onclick = () => dlg.close();
    $('mtRun').onclick = async () => {
      const q = +$('mtQual').value;dlg.close();
      await runQuickBatchTool('compress', targets, {format:'same', quality:q});
    };
  }else if(kind === 'convert'){
    $('mtTitle').textContent = '转换图片 Convert Images';
    let fmt = 'webp';
    body.innerHTML = `
      <div class="mt-row"><label>目标格式</label><div class="chips" id="mtFmts">
        <button type="button" class="chip on" data-f="webp">WebP（轻量高清）</button>
        <button type="button" class="chip" data-f="jpg">JPEG（通用）</button>
        <button type="button" class="chip" data-f="png">PNG（无损透明）</button>
        <button type="button" class="chip" data-f="avif">AVIF（极致压缩）</button>
      </div></div>
      <div class="mt-row"><label>输出质量</label><input id="mtQual" type="range" min="40" max="100" step="5" value="88" style="flex:1"><strong id="mtQualV" class="tnum">88%</strong></div>`;
    $('mtFmts').querySelectorAll('[data-f]').forEach(b => b.onclick = () => {
      fmt = b.dataset.f;
      $('mtFmts').querySelectorAll('[data-f]').forEach(x => x.classList.toggle('on', x === b));
    });
    $('mtQual').oninput = e => { $('mtQualV').textContent = e.target.value + '%'; };
    foot.innerHTML = `<button type="button" id="mtCancel">取消</button><button type="button" id="mtRun" class="primary">开始转换（${targets.length} 份）</button>`;
    $('mtCancel').onclick = () => dlg.close();
    $('mtRun').onclick = async () => {
      const q = +$('mtQual').value;dlg.close();
      await runQuickBatchTool('convert', targets, {format:fmt, quality:q});
    };
  }else if(kind === 'resize'){
    $('mtTitle').textContent = '调整图片大小 Resize Images';
    let mode = 'longside';
    body.innerHTML = `
      <div class="mt-row"><label>缩放方式</label><div class="seg"><button type="button" class="on" data-m="longside">按长边像素</button><button type="button" data-m="percent">按百分比</button></div></div>
      <div class="mt-row"><label id="mtValLbl">长边像素</label><input id="mtVal" class="field" type="number" value="1200" min="10" max="8000" style="width:120px"><div class="chips" id="mtPresets"></div></div>`;
    const renderPresets = () => {
      const ps = mode === 'longside' ? [800, 1200, 1920, 2400] : [25, 50, 75, 150];
      $('mtValLbl').textContent = mode === 'longside' ? '长边像素 (px)' : '缩放比例 (%)';
      $('mtVal').value = mode === 'longside' ? 1200 : 50;
      $('mtPresets').innerHTML = ps.map(v => `<button type="button" class="chip" data-p="${v}">${v}${mode === 'longside' ? 'px' : '%'}</button>`).join('');
      $('mtPresets').querySelectorAll('[data-p]').forEach(b => b.onclick = () => { $('mtVal').value = b.dataset.p; });
    };
    body.querySelectorAll('[data-m]').forEach(b => b.onclick = () => {
      mode = b.dataset.m;
      body.querySelectorAll('[data-m]').forEach(x => x.classList.toggle('on', x === b));
      renderPresets();
    });
    renderPresets();
    foot.innerHTML = `<button type="button" id="mtCancel">取消</button><button type="button" id="mtRun" class="primary">开始缩放（${targets.length} 份）</button>`;
    $('mtCancel').onclick = () => dlg.close();
    $('mtRun').onclick = async () => {
      const val = +$('mtVal').value || (mode === 'longside' ? 1200 : 50);dlg.close();
      await runQuickBatchTool('resize', targets, {mode, value:val});
    };
  }else if(kind === 'transform'){
    $('mtTitle').textContent = '裁剪、旋转和翻转 Crop, Rotate and Flip';
    const first = targets[0];
    let rot = 0, flipH = false, flipV = false, crop = {x:0.05, y:0.05, w:0.9, h:0.9}, aspect = 0;
    body.innerHTML = `
      <div class="mt-preview-box">
        <div class="crop-stage" id="cropStage">
          <img id="cropImg" src="${esc(previewURL(first))}" alt="">
          <div class="crop-rect" id="cropRect"><div class="crop-handle" id="cropHandle"></div></div>
        </div>
      </div>
      <div class="mt-row"><label>裁剪比例</label><div class="chips" id="mtAspect">
        <button type="button" class="chip on" data-a="0">自由</button>
        <button type="button" class="chip" data-a="1">1:1</button>
        <button type="button" class="chip" data-a="0.75">3:4</button>
        <button type="button" class="chip" data-a="1.3333">4:3</button>
        <button type="button" class="chip" data-a="1.7778">16:9</button>
        <button type="button" class="chip" id="mtResetCrop">全图</button>
      </div></div>
      <div class="mt-row"><label>旋转与翻转</label><div class="chips">
        <button type="button" class="chip" id="mtRotL">↺ 左转 90°</button>
        <button type="button" class="chip" id="mtRotR">↻ 右转 90°</button>
        <button type="button" class="chip" id="mtFlipH">⇄ 水平翻转</button>
        <button type="button" class="chip" id="mtFlipV">⇅ 垂直翻转</button>
      </div></div>`;
    const syncCropUI = () => {
      const r = $('cropRect');
      r.style.left = (crop.x * 100) + '%'; r.style.top = (crop.y * 100) + '%';
      r.style.width = (crop.w * 100) + '%'; r.style.height = (crop.h * 100) + '%';
      $('cropImg').style.transform = `rotate(${rot}deg) scale(${flipH ? -1 : 1}, ${flipV ? -1 : 1})`;
    };
    const applyAspect = a => {
      aspect = a;
      if(!a) return syncCropUI();
      const img = $('cropImg');
      const imgAr = (img.clientWidth || 1) / Math.max(1, img.clientHeight || 1);
      let nw = 0.8, nh = (nw * imgAr) / a;
      if(nh > 0.88){ nh = 0.88; nw = (nh * a) / imgAr; }
      crop = { x: (1 - nw) / 2, y: (1 - nh) / 2, w: Math.min(1, nw), h: Math.min(1, nh) };
      syncCropUI();
    };
    $('cropImg').onload = syncCropUI;
    syncCropUI();
    $('mtAspect').querySelectorAll('[data-a]').forEach(b => b.onclick = () => {
      $('mtAspect').querySelectorAll('[data-a]').forEach(x => x.classList.toggle('on', x === b));
      applyAspect(parseFloat(b.dataset.a) || 0);
    });
    $('mtResetCrop').onclick = () => { crop = {x:0, y:0, w:1, h:1}; rot = 0; flipH = false; flipV = false; syncCropUI(); };
    $('mtRotL').onclick = () => { rot = (rot + 270) % 360; syncCropUI(); };
    $('mtRotR').onclick = () => { rot = (rot + 90) % 360; syncCropUI(); };
    $('mtFlipH').onclick = () => { flipH = !flipH; $('mtFlipH').classList.toggle('on', flipH); syncCropUI(); };
    $('mtFlipV').onclick = () => { flipV = !flipV; $('mtFlipV').classList.toggle('on', flipV); syncCropUI(); };
    $('cropRect').onmousedown = e => {
      e.preventDefault();
      const stage = $('cropStage').getBoundingClientRect();
      const resize = e.target.id === 'cropHandle';
      const sx = e.clientX, sy = e.clientY, oc = {...crop};
      const onMove = ev => {
        const dx = (ev.clientX - sx) / Math.max(1, stage.width);
        const dy = (ev.clientY - sy) / Math.max(1, stage.height);
        if(resize){
          crop.w = Math.max(0.08, Math.min(1 - oc.x, oc.w + dx));
          crop.h = aspect ? Math.min(1 - oc.y, (crop.w * stage.width) / (aspect * stage.height)) : Math.max(0.08, Math.min(1 - oc.y, oc.h + dy));
        }else{
          crop.x = Math.max(0, Math.min(1 - oc.w, oc.x + dx));
          crop.y = Math.max(0, Math.min(1 - oc.h, oc.y + dy));
        }
        syncCropUI();
      };
      const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
      window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
    };
    foot.innerHTML = `<button type="button" id="mtCancel">取消</button><button type="button" id="mtRun" class="primary">另存结果（${targets.length} 份）</button>`;
    $('mtCancel').onclick = () => dlg.close();
    $('mtRun').onclick = async () => {
      const useCrop = (crop.x > 0.005 || crop.y > 0.005 || crop.w < 0.995 || crop.h < 0.995) ? [crop.x, crop.y, crop.w, crop.h] : null;
      dlg.close();
      await runQuickBatchTool('transform', targets, {crop:useCrop, rotate:rot, flipH, flipV});
    };
  }else if(kind === 'collage'){
    $('mtTitle').textContent = '拼贴 Collage';
    const list = targets.slice(0, 16);
    let layout = list.length <= 3 ? 'row' : 'grid', cols = Math.min(list.length, list.length <= 4 ? 2 : 3), gap = 16, radius = 12, bg = '#ffffff';
    body.innerHTML = `
      <div class="mt-preview-box"><canvas id="colCanvas"></canvas></div>
      <div class="mt-row">
        <label>排版方式</label>
        <div class="seg"><button type="button" class="${layout === 'row' ? 'on' : ''}" data-l="row">并排</button><button type="button" class="${layout === 'grid' ? 'on' : ''}" data-l="grid">网格</button></div>
        <label style="min-width:44px">列数</label><input id="colCols" type="range" min="2" max="5" value="${cols}" style="width:86px"><strong id="colColsV" class="tnum">${cols}</strong>
        <label style="min-width:44px">间距</label><input id="colGap" type="range" min="0" max="48" step="4" value="${gap}" style="width:86px"><strong id="colGapV" class="tnum">${gap}</strong>
      </div>
      <div class="mt-row">
        <label>底色与圆角</label>
        <div class="chips" id="colBg">
          <button type="button" class="chip on" data-bg="#ffffff">纯白</button>
          <button type="button" class="chip" data-bg="#f2f3f5">浅灰</button>
          <button type="button" class="chip" data-bg="#141519">深灰</button>
          <button type="button" class="chip" data-bg="transparent">透明</button>
        </div>
        <label style="min-width:44px">圆角</label><input id="colRad" type="range" min="0" max="36" step="4" value="${radius}" style="width:86px"><strong id="colRadV" class="tnum">${radius}</strong>
      </div>`;
    const imgs = [];
    const drawCollage = (outScale = 1) => {
      const c = $('colCanvas');
      if(!imgs.length) return c;
      const cell = 420 * outScale, g = gap * outScale, r = radius * outScale, pad = g;
      const effCols = layout === 'row' ? imgs.length : Math.min(cols, imgs.length);
      const rows = Math.ceil(imgs.length / effCols);
      c.width = pad * 2 + effCols * cell + (effCols - 1) * g;
      c.height = pad * 2 + rows * cell + (rows - 1) * g;
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, c.width, c.height);
      if(bg !== 'transparent'){ ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height); }
      imgs.forEach((im, i) => {
        const cx = i % effCols, cy = Math.floor(i / effCols);
        const x = pad + cx * (cell + g), y = pad + cy * (cell + g);
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x, y, cell, cell, r);
        ctx.clip();
        const iw = im.naturalWidth || cell, ih = im.naturalHeight || cell;
        const sc = Math.max(cell / iw, cell / ih);
        const dw = iw * sc, dh = ih * sc;
        ctx.drawImage(im, x + (cell - dw) / 2, y + (cell - dh) / 2, dw, dh);
        ctx.restore();
      });
      return c;
    };
    Promise.all(list.map(a => new Promise(res => {
      const im = new Image();im.src = previewURL(a);im.onload = () => res(im);im.onerror = () => res(im);
    }))).then(loaded => { imgs.push(...loaded); drawCollage(1); });
    body.querySelectorAll('[data-l]').forEach(b => b.onclick = () => {
      layout = b.dataset.l;
      body.querySelectorAll('[data-l]').forEach(x => x.classList.toggle('on', x === b));
      drawCollage(1);
    });
    $('colCols').oninput = e => { cols = +e.target.value; $('colColsV').textContent = cols; drawCollage(1); };
    $('colGap').oninput = e => { gap = +e.target.value; $('colGapV').textContent = gap; drawCollage(1); };
    $('colRad').oninput = e => { radius = +e.target.value; $('colRadV').textContent = radius; drawCollage(1); };
    $('colBg').querySelectorAll('[data-bg]').forEach(b => b.onclick = () => {
      bg = b.dataset.bg;
      $('colBg').querySelectorAll('[data-bg]').forEach(x => x.classList.toggle('on', x === b));
      drawCollage(1);
    });
    foot.innerHTML = `<button type="button" id="mtCancel">取消</button>
      <button type="button" id="colCopy">复制剪贴板</button>
      <button type="button" id="colExport">导出 PNG</button>
      <button type="button" id="colSaveVault" class="primary">存回当前库</button>`;
    $('mtCancel').onclick = () => dlg.close();
    $('colCopy').onclick = async () => {
      const dataUrl = drawCollage(1.5).toDataURL('image/png');
      await window.studio.copyDataUrlImage(dataUrl);
      toast('拼贴图已复制到剪贴板');
    };
    $('colExport').onclick = async () => {
      const dataUrl = drawCollage(2).toDataURL('image/png');
      const saved = await window.studio.savePngDataUrl(dataUrl, `${vault?.name || 'PhotoStudio'}-拼贴.png`);
      if(saved) toast('高清拼贴已导出：' + saved);
    };
    $('colSaveVault').onclick = async () => {
      const dataUrl = drawCollage(1.5).toDataURL('image/png');
      const r = await window.studio.saveImageToVault(vault.id, dataUrl, '', F.series.size === 1 ? [...F.series][0] : '');
      dlg.close();
      toast('拼贴图已存回当前库：' + r.name);
      await fetchVaultData(true);
    };
  }
  dlg.showModal();
}
