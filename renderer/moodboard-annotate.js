'use strict';
/* Photo Studio v2.2 — CleanShot X 截图批注引擎 + Adobe Illustrator 图层层级与自定义快捷键 */
(function () {
  const $ = id => document.getElementById(id);

  const CS_COLORS = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#007aff', '#af52de', '#ffffff', '#1c1c1e'];
  const BACKDROPS = [
    { id: 'dots', label: '点阵', cls: '', fill: null },
    { id: 'white', label: '纯白', cls: 'bg-white', fill: '#ffffff' },
    { id: 'dark', label: '深灰', cls: 'bg-dark', fill: '#15161a' },
    { id: 'grad', label: '暖色渐变', cls: 'bg-grad', grad: ['#f6d365', '#fda085', '#a18cd1'] },
    { id: 'ocean', label: '海洋渐变', cls: 'bg-ocean', grad: ['#89f7fe', '#66a6ff'] }
  ];
  const TEXT_STYLES = [
    { id: 'fill', label: '色底' },
    { id: 'plain', label: '纯字' },
    { id: 'card', label: '白底' }
  ];

  const DEFAULT_SHORTCUTS = {
    bringToFront: 'Ctrl+Shift+BracketRight',
    bringForward: 'Ctrl+BracketRight',
    sendBackward: 'Ctrl+BracketLeft',
    sendToBack: 'Ctrl+Shift+BracketLeft',
    toolSelect: 'KeyV',
    toolCrop: 'KeyC',
    toolRect: 'KeyR',
    toolOval: 'KeyO',
    toolLine: 'KeyL',
    toolArrow: 'KeyA',
    toolText: 'KeyT',
    toolPixelate: 'KeyP',
    toolSpotlight: 'KeyS',
    toolCounter: 'KeyN',
    toolPen: 'KeyD',
    toolHighlight: 'KeyH'
  };
  const SHORTCUT_LABELS = {
    bringToFront: '置于顶层 (Adobe AI)',
    bringForward: '上移一层 (Adobe AI)',
    sendBackward: '下移一层 (Adobe AI)',
    sendToBack: '置于底层 (Adobe AI)',
    toolSelect: '选择 / 移动图层',
    toolCrop: '裁剪画布',
    toolRect: '空心矩形框',
    toolOval: '圆形 / 椭圆',
    toolLine: '直线',
    toolArrow: '箭头',
    toolText: '文字批注',
    toolPixelate: '马赛克打码',
    toolSpotlight: '聚光灯高亮',
    toolCounter: '步骤序号 ①②③',
    toolPen: '自由画笔',
    toolHighlight: '荧光笔'
  };

  function loadShortcuts() {
    try { return { ...DEFAULT_SHORTCUTS, ...JSON.parse(localStorage.getItem('ps.mbShortcuts') || '{}') }; }
    catch { return { ...DEFAULT_SHORTCUTS }; }
  }
  function saveShortcuts(map) {
    try { localStorage.setItem('ps.mbShortcuts', JSON.stringify(map)); } catch {}
  }
  function formatKeyCode(combo) {
    return String(combo || '')
      .replace(/BracketRight/g, ']')
      .replace(/BracketLeft/g, '[')
      .replace(/Key([A-Z])/g, '$1')
      .replace(/Digit(\d)/g, '$1');
  }
  function eventToCombo(e) {
    const parts = [];
    if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
    if (e.shiftKey) parts.push('Shift');
    if (e.altKey) parts.push('Alt');
    if (['ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'].includes(e.code)) return '';
    parts.push(e.code);
    return parts.join('+');
  }

  let uidSeq = 1;
  const nextUid = () => 'mb_' + (uidSeq++);

  const state = {
    open: false,
    minimized: false,
    zoom: 1,
    panX: 0,
    panY: 0,
    nodes: [],         // Ordered Layer Stack: 0 = bottom, length-1 = top
    selectedId: null,
    tool: 'select',
    color: '#ff3b30',
    size: 24,
    lineStyle: 'solid',
    fontFamily: '"Microsoft YaHei UI","Noto Sans SC",sans-serif',
    textStyle: 'fill',
    backdropIdx: 0,
    dock: localStorage.getItem('ps.csDock') || 'bottom',
    cropRect: null,    // { x, y, w, h } optional canvas crop frame
    counterNext: 1,
    history: [],
    redoStack: [],
    shortcuts: loadShortcuts(),
    recordingAction: null,
    host: null,        // { previewURL, toast, getVault, refreshVault, onClose }
    imgCache: new Map()
  };

  function snapshot() {
    return JSON.stringify({
      nodes: state.nodes.map(n => ({ ...n, asset: n.asset ? { id: n.asset.id, name: n.asset.name, ar: n.asset.ar, hasPrev: n.asset.hasPrev, hash: n.asset.hash, image: n.asset.image, ext: n.asset.ext } : undefined })),
      cropRect: state.cropRect,
      counterNext: state.counterNext
    });
  }
  function pushHistory() {
    state.history.push(snapshot());
    if (state.history.length > 50) state.history.shift();
    state.redoStack.length = 0;
  }
  function restoreSnap(str) {
    if (!str) return;
    const d = JSON.parse(str);
    state.nodes = d.nodes || [];
    state.cropRect = d.cropRect || null;
    state.counterNext = d.counterNext || 1;
    if (!state.nodes.some(n => n.uid === state.selectedId)) state.selectedId = null;
    renderAll();
  }
  function undo() {
    if (!state.history.length) return;
    state.redoStack.push(snapshot());
    restoreSnap(state.history.pop());
  }
  function redo() {
    if (!state.redoStack.length) return;
    state.history.push(snapshot());
    restoreSnap(state.redoStack.pop());
  }

  function getNodeImgSrc(n) {
    if (!n) return '';
    if (n.dataUrl) return n.dataUrl;
    if (n.customUrl) return n.customUrl;
    if (n.asset && state.host) return state.host.previewURL(n.asset);
    return '';
  }

  function getImgEl(n) {
    const url = getNodeImgSrc(n);
    if (!url) return null;
    let im = state.imgCache.get(url);
    if (!im) {
      im = new Image();
      im.src = url;
      im.onload = () => renderOverlayCanvas();
      state.imgCache.set(url, im);
    }
    return im;
  }

  function setDock(pos) {
    if (!['bottom', 'top', 'left', 'right'].includes(pos)) pos = 'bottom';
    state.dock = pos;
    try { localStorage.setItem('ps.csDock', pos); } catch {}
    const bar = $('csToolbar');
    if (bar) bar.dataset.dock = pos;
    $('csDockPop')?.querySelectorAll('[data-dock-pos]').forEach(b => b.classList.toggle('on', b.dataset.dockPos === pos));
  }

  function syncToolbarProps() {
    const sel = state.nodes.find(n => n.uid === state.selectedId);
    const activeType = state.tool !== 'select' ? state.tool : (sel ? sel.type : '');
    const isText = activeType === 'text';
    const isLine = ['rect', 'ellipse', 'line', 'pen'].includes(activeType);
    if ($('csTextStyleBtn')) $('csTextStyleBtn').hidden = !isText;
    if ($('csFontSel')) $('csFontSel').hidden = !isText;
    if ($('csLineStyleSel')) $('csLineStyleSel').hidden = !isLine;
    if (sel && sel.type === 'text') {
      const ts = TEXT_STYLES.find(x => x.id === (sel.textStyle || state.textStyle));
      if (ts && $('csTextStyleBtn')) $('csTextStyleBtn').textContent = ts.label;
      if (sel.fontFamily && $('csFontSel')) $('csFontSel').value = sel.fontFamily;
    }
    if (sel && sel.lineStyle && $('csLineStyleSel')) $('csLineStyleSel').value = sel.lineStyle;
  }

  function setTool(tool) {
    state.tool = tool;
    const cv = $('mbCanvas');
    cv.classList.toggle('drawing', tool !== 'select');
    cv.classList.toggle('tool-text', tool === 'text');
    cv.classList.toggle('tool-counter', tool === 'counter');
    $('csToolbar').querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === tool));
    syncToolbarProps();
    closePops();
    renderOverlayCanvas();
  }

  function closePops() {
    if ($('csColorPop')) $('csColorPop').hidden = true;
    if ($('csDockPop')) $('csDockPop').hidden = true;
    if ($('mbContextMenu')) $('mbContextMenu').hidden = true;
  }

  /* ==================== Adobe Illustrator 图层层级操作 ==================== */
  function arrangeLayer(action) {
    const idx = state.nodes.findIndex(n => n.uid === state.selectedId);
    if (idx < 0) return;
    const max = state.nodes.length - 1;
    let next = idx;
    if (action === 'bringToFront') next = max;
    else if (action === 'bringForward') next = Math.min(max, idx + 1);
    else if (action === 'sendBackward') next = Math.max(0, idx - 1);
    else if (action === 'sendToBack') next = 0;
    if (next === idx) return;
    pushHistory();
    const [item] = state.nodes.splice(idx, 1);
    state.nodes.splice(next, 0, item);
    renderAll();
    const names = { bringToFront: '已置于顶层', bringForward: '已上移一层', sendBackward: '已下移一层', sendToBack: '已置于底层' };
    state.host?.toast?.(`${names[action]}（图层 ${next + 1}/${state.nodes.length}）`);
  }

  function deleteSelected() {
    const idx = state.nodes.findIndex(n => n.uid === state.selectedId);
    if (idx < 0) return;
    pushHistory();
    state.nodes.splice(idx, 1);
    state.selectedId = null;
    renderAll();
  }

  function duplicateSelected() {
    const idx = state.nodes.findIndex(n => n.uid === state.selectedId);
    if (idx < 0) return;
    pushHistory();
    const copy = JSON.parse(JSON.stringify(state.nodes[idx]));
    copy.uid = nextUid();
    if ('x' in copy) { copy.x += 22; copy.y += 22; }
    if ('x1' in copy) { copy.x1 += 22; copy.y1 += 22; copy.x2 += 22; copy.y2 += 22; if (copy.cx != null) { copy.cx += 22; copy.cy += 22; } }
    if (Array.isArray(copy.pts)) copy.pts = copy.pts.map(p => [p[0] + 22, p[1] + 22]);
    state.nodes.splice(idx + 1, 0, copy);
    state.selectedId = copy.uid;
    renderAll();
  }

  function updateLayerBar() {
    const bar = $('mbLayerBar');
    if (!bar) return;
    const idx = state.nodes.findIndex(n => n.uid === state.selectedId);
    if (idx < 0) { bar.hidden = true; return; }
    bar.hidden = false;
    $('mbLayerBadge').textContent = `图层 ${idx + 1}/${state.nodes.length}`;
  }

  /* ==================== 渲染画布（图片/便利贴 DOM + 效果/矢量 Canvas） ==================== */
  function syncCanvasSize() {
    const cv = $('mbCanvas');
    if (!cv) return;
    const w = Math.max(1, cv.clientWidth), h = Math.max(1, cv.clientHeight);
    const dpr = window.devicePixelRatio || 1;
    for (const id of ['mbDrawLayer', 'mbOverlayLayer']) {
      const c = $(id);
      if (c && (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr))) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
    }
  }

  function isDomNode(n) { return n.type === 'img' || n.type === 'note'; }

  function renderDomItems() {
    const layer = $('mbItemsLayer');
    layer.replaceChildren();
    state.nodes.forEach((n, idx) => {
      if (!isDomNode(n)) return;
      const el = document.createElement('div');
      el.className = 'mb-item' + (n.type === 'note' ? ' mb-note' : '') + (n.transparent ? ' mb-transparent' : '') + (n.uid === state.selectedId ? ' mb-sel' : '');
      el.dataset.uid = n.uid;
      el.style.left = n.x + 'px';
      el.style.top = n.y + 'px';
      el.style.width = n.w + 'px';
      el.style.height = n.h + 'px';
      el.style.zIndex = String(idx + 1);
      el.innerHTML = n.type === 'note'
        ? `<span class="mb-layer-tag">L${idx + 1}</span><textarea placeholder="输入批注…">${(n.text || '').replace(/</g, '&lt;')}</textarea><button class="mb-rm" title="删除">✕</button><div class="mb-rz"></div>`
        : `<span class="mb-layer-tag">L${idx + 1}</span><span class="mb-dragout" draggable="true" title="按住直接拖出到 PS / PPT / AI / 桌面">↗ 拖出</span><img src="${getNodeImgSrc(n)}" alt="" draggable="false"><button class="mb-rm" title="移除">✕</button><div class="mb-rz"></div>`;
      if (n.type === 'img') {
        getImgEl(n);
        const dbtn = el.querySelector('.mb-dragout');
        dbtn.addEventListener('mousedown', e => e.stopPropagation());
        dbtn.addEventListener('dragstart', e => {
          e.preventDefault(); e.stopPropagation();
          const v = state.host?.getVault?.();
          if (n.asset?.id && v?.id) {
            window.studio.startDrag(v.id, [n.asset.id]);
          } else {
            window.studio.startDragFile({ localPath: n.localPath || '', dataUrl: n.dataUrl || '', name: n.name || `画布_${idx + 1}.png` });
          }
        });
      }
      if (n.type === 'note') {
        el.querySelector('textarea').oninput = e => { n.text = e.target.value; };
      }
      el.querySelector('.mb-rm').onclick = e => {
        e.stopPropagation();
        pushHistory();
        const i = state.nodes.findIndex(x => x.uid === n.uid);
        if (i >= 0) state.nodes.splice(i, 1);
        if (state.selectedId === n.uid) state.selectedId = null;
        renderAll();
      };
      el.addEventListener('contextmenu', e => {
        e.preventDefault(); e.stopPropagation();
        state.selectedId = n.uid;
        renderAll();
        openContextMenu(e.clientX, e.clientY);
      });
      el.addEventListener('wheel', e => {
        if (e.altKey) return; // Alt+滚轮留给整张画布缩放
        if (state.tool !== 'select' || n.type !== 'img') return;
        e.preventDefault(); e.stopPropagation();
        const factor = e.deltaY < 0 ? 1.07 : 0.93;
        const nw = Math.max(70, Math.min(1800, Math.round(n.w * factor)));
        const nh = Math.max(50, Math.min(1800, Math.round(n.h * factor)));
        n.x -= Math.round((nw - n.w) / 2);
        n.y -= Math.round((nh - n.h) / 2);
        n.w = nw; n.h = nh;
        el.style.left = n.x + 'px'; el.style.top = n.y + 'px';
        el.style.width = n.w + 'px'; el.style.height = n.h + 'px';
        renderOverlayCanvas();
      }, { passive: false });
      el.onmousedown = e => {
        if (state.tool !== 'select') return;
        if (e.target.tagName === 'TEXTAREA' || e.target.classList.contains('mb-rm') || e.target.classList.contains('mb-dragout')) return;
        e.stopPropagation();
        closePops();
        state.selectedId = n.uid;
        updateLayerBar();
        layer.querySelectorAll('.mb-item').forEach(x => x.classList.toggle('mb-sel', x.dataset.uid === n.uid));
        renderOverlayCanvas();
        const resize = e.target.classList.contains('mb-rz');
        const sx = e.clientX, sy = e.clientY, ox = n.x, oy = n.y, ow = n.w, oh = n.h;
        let moved = false;
        const onMove = ev => {
          if (!moved) { pushHistory(); moved = true; }
          const dx = (ev.clientX - sx) / state.zoom;
          const dy = (ev.clientY - sy) / state.zoom;
          if (resize) {
            n.w = Math.max(70, Math.round(ow + dx));
            n.h = Math.max(50, Math.round(oh + dy));
            el.style.width = n.w + 'px'; el.style.height = n.h + 'px';
          } else {
            n.x = Math.round(ox + dx);
            n.y = Math.round(oy + dy);
            el.style.left = n.x + 'px'; el.style.top = n.y + 'px';
          }
          renderOverlayCanvas();
        };
        const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
        window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
      };
      layer.append(el);
    });
  }

  /* ---------- 矢量 & 效果绘制工具函数（屏幕预览与 2x 导出共用） ---------- */
  function drawTaperedArrow(ctx, x1, y1, x2, y2, cx, cy, color, lw) {
    const mx = cx ?? (x1 + x2) / 2, my = cy ?? (y1 + y2) / 2;
    const dx = x2 - mx, dy = y2 - my;
    const ang = Math.atan2(dy, dx);
    const headLen = Math.max(14, lw * 4.2);
    const headWid = headLen * 0.52;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = lw;
    ctx.shadowColor = 'rgba(0,0,0,0.28)';
    ctx.shadowBlur = lw * 1.2;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.quadraticCurveTo(mx, my, x2 - Math.cos(ang) * headLen * 0.65, y2 - Math.sin(ang) * headLen * 0.65);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - Math.cos(ang - 0.48) * headLen, y2 - Math.sin(ang - 0.48) * headLen);
    ctx.lineTo(x2 - Math.cos(ang) * headLen * 0.72, y2 - Math.sin(ang) * headLen * 0.72);
    ctx.lineTo(x2 - Math.cos(ang + 0.48) * headLen, y2 - Math.sin(ang + 0.48) * headLen);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawAnnotation(ctx, n, ox, oy, scale, sourceCanvasForPixelate) {
    const sx = x => (x - ox) * scale, sy = y => (y - oy) * scale;
    const lw = Math.max(2, (n.size || 24) / 6) * scale;
    const applyDash = () => {
      if (n.lineStyle === 'dashed') ctx.setLineDash([lw * 3, lw * 2]);
      else if (n.lineStyle === 'dotted') ctx.setLineDash([Math.max(1.5, lw * 0.6), lw * 2]);
      else ctx.setLineDash([]);
    };
    ctx.save();
    if (n.type === 'rect' || n.type === 'fillRect') {
      const rx = sx(Math.min(n.x1, n.x2)), ry = sy(Math.min(n.y1, n.y2));
      const rw = Math.abs(n.x2 - n.x1) * scale, rh = Math.abs(n.y2 - n.y1) * scale;
      const rad = Math.min(Math.max(0, n.radius ?? 6) * scale, Math.min(rw, rh) / 2);
      ctx.beginPath();
      ctx.roundRect(rx, ry, rw, rh, rad);
      if (n.type === 'fillRect') {
        ctx.fillStyle = n.color; ctx.fill();
      } else {
        ctx.strokeStyle = n.color; ctx.lineWidth = lw; applyDash();
        ctx.shadowColor = 'rgba(0,0,0,0.22)'; ctx.shadowBlur = 4 * scale;
        ctx.stroke();
      }
    } else if (n.type === 'magnifier') {
      const cx0 = (n.x1 + n.x2) / 2, cy0 = (n.y1 + n.y2) / 2;
      const cx = sx(cx0), cy = sy(cy0);
      const r = Math.max(16 * scale, Math.hypot((n.x2 - n.x1) * scale, (n.y2 - n.y1) * scale) / 2);
      const zoom = n.zoom || 2;
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = '#ffffff'; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      if (sourceCanvasForPixelate) {
        const srcW = (r * 2) / zoom, srcH = (r * 2) / zoom;
        ctx.drawImage(sourceCanvasForPixelate, cx - srcW / 2, cy - srcH / 2, srcW, srcH, cx - r, cy - r, r * 2, r * 2);
      } else {
        // 实时画布预览：直接按 2× 倍率绘制底层所有图片（type === 'img'）的真实局部细节
        for (const item of state.nodes) {
          if (item.type !== 'img' || item.hidden) continue;
          const imgEl = getImgEl(item);
          if (!imgEl || !imgEl.complete || !imgEl.naturalWidth) continue;
          const dx = cx + (sx(item.x) - cx) * zoom;
          const dy = cy + (sy(item.y) - cy) * zoom;
          const dw = item.w * scale * zoom;
          const dh = item.h * scale * zoom;
          ctx.drawImage(imgEl, dx, dy, dw, dh);
        }
      }
      ctx.restore();
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.shadowColor = 'rgba(0,0,0,0.32)'; ctx.shadowBlur = 10 * scale;
      ctx.lineWidth = Math.max(3, lw) * 1.1; ctx.strokeStyle = n.color || '#2563eb'; ctx.stroke();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = 1.5 * scale; ctx.strokeStyle = '#ffffff'; ctx.stroke();
    } else if (n.type === 'ellipse') {
      const cx = sx((n.x1 + n.x2) / 2), cy = sy((n.y1 + n.y2) / 2);
      const rx = Math.max(1, Math.abs(n.x2 - n.x1) * scale / 2);
      const ry = Math.max(1, Math.abs(n.y2 - n.y1) * scale / 2);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.strokeStyle = n.color; ctx.lineWidth = lw; applyDash();
      ctx.shadowColor = 'rgba(0,0,0,0.22)'; ctx.shadowBlur = 4 * scale;
      ctx.stroke();
    } else if (n.type === 'line') {
      ctx.beginPath();
      ctx.moveTo(sx(n.x1), sy(n.y1));
      ctx.lineTo(sx(n.x2), sy(n.y2));
      ctx.strokeStyle = n.color; ctx.lineWidth = lw; ctx.lineCap = 'round'; applyDash();
      ctx.stroke();
    } else if (n.type === 'arrow') {
      drawTaperedArrow(ctx, sx(n.x1), sy(n.y1), sx(n.x2), sy(n.y2),
        n.cx != null ? sx(n.cx) : null, n.cy != null ? sy(n.cy) : null, n.color, lw);
    } else if (n.type === 'counter') {
      const r = Math.max(13, (n.size || 24) * 0.68) * scale;
      const cx = sx(n.x), cy = sy(n.y);
      ctx.shadowColor = 'rgba(0,0,0,0.32)'; ctx.shadowBlur = 8 * scale; ctx.shadowOffsetY = 2 * scale;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = n.color; ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = 2.4 * scale; ctx.strokeStyle = '#ffffff'; ctx.stroke();
      ctx.fillStyle = (n.color === '#ffffff' || n.color === '#ffcc00') ? '#141416' : '#ffffff';
      ctx.font = `700 ${Math.round(r * 1.12)}px "Microsoft YaHei UI",sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(n.num || 1), cx, cy + 1 * scale);
    } else if (n.type === 'text') {
      const fz = (n.size || 24) * scale;
      ctx.font = `700 ${fz}px ${n.fontFamily || state.fontFamily || '"Microsoft YaHei UI","Segoe UI",sans-serif'}`;
      const lines = String(n.text || '').split('\n');
      const lh = fz * 1.28;
      const maxW = Math.max(...lines.map(l => ctx.measureText(l).width), fz);
      const px = sx(n.x), py = sy(n.y);
      const padX = 10 * scale, padY = 6 * scale;
      if (n.textStyle === 'fill' || n.textStyle === 'card') {
        ctx.fillStyle = n.textStyle === 'card' ? 'rgba(255,255,255,0.95)' : n.color;
        ctx.shadowColor = 'rgba(0,0,0,0.22)'; ctx.shadowBlur = 8 * scale;
        ctx.beginPath();
        ctx.roundRect(px - padX, py - padY, maxW + padX * 2, lines.length * lh + padY * 2, 8 * scale);
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = n.textStyle === 'card' ? '#141416' : ((n.color === '#ffffff' || n.color === '#ffcc00') ? '#141416' : '#ffffff');
      } else {
        ctx.fillStyle = n.color;
        ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = Math.max(2, fz * 0.08);
      }
      ctx.textBaseline = 'top';
      lines.forEach((l, i) => {
        ctx.fillText(l, px, py + i * lh);
      });
    } else if (n.type === 'pen' || n.type === 'highlighter') {
      const pts = n.pts || [];
      if (pts.length > 1) {
        ctx.beginPath();
        ctx.moveTo(sx(pts[0][0]), sy(pts[0][1]));
        for (let i = 1; i < pts.length; i++) ctx.lineTo(sx(pts[i][0]), sy(pts[i][1]));
        ctx.strokeStyle = n.color;
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        if (n.type === 'highlighter') {
          ctx.globalAlpha = 0.36;
          ctx.lineWidth = Math.max(14, (n.size || 24) * 0.9) * scale;
        } else {
          ctx.lineWidth = lw;
        }
        ctx.stroke();
      }
    } else if (n.type === 'pixelate') {
      const rx = Math.round(sx(Math.min(n.x1, n.x2))), ry = Math.round(sy(Math.min(n.y1, n.y2)));
      const rw = Math.max(1, Math.round(Math.abs(n.x2 - n.x1) * scale));
      const rh = Math.max(1, Math.round(Math.abs(n.y2 - n.y1) * scale));
      const blk = Math.max(8, Math.round(12 * scale));
      if (sourceCanvasForPixelate) {
        const tmp = document.createElement('canvas');
        const cols = Math.max(2, Math.ceil(rw / blk)), rows = Math.max(2, Math.ceil(rh / blk));
        tmp.width = cols; tmp.height = rows;
        const tctx = tmp.getContext('2d');
        tctx.drawImage(sourceCanvasForPixelate, rx, ry, rw, rh, 0, 0, cols, rows);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(tmp, 0, 0, cols, rows, rx, ry, rw, rh);
        ctx.imageSmoothingEnabled = true;
      } else {
        // 实时预览：使用细腻马赛克网格底纹 + 采样已加载图像
        ctx.save();
        ctx.beginPath(); ctx.rect(rx, ry, rw, rh); ctx.clip();
        ctx.fillStyle = 'rgba(200,205,214,0.88)';
        ctx.fillRect(rx, ry, rw, rh);
        for (let y = ry; y < ry + rh; y += blk) {
          for (let x = rx; x < rx + rw; x += blk) {
            const v = ((x * 13 + y * 29) % 55) + 165;
            ctx.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
            ctx.fillRect(x, y, blk, blk);
          }
        }
        ctx.restore();
      }
    }
    ctx.restore();
  }

  function drawSpotlights(ctx, list, cw, ch, ox, oy, scale) {
    if (!list.length) return;
    const off = document.createElement('canvas');
    off.width = cw; off.height = ch;
    const octx = off.getContext('2d');
    octx.fillStyle = 'rgba(0,0,0,0.52)';
    octx.fillRect(0, 0, cw, ch);
    octx.globalCompositeOperation = 'destination-out';
    for (const s of list) {
      const rx = (Math.min(s.x1, s.x2) - ox) * scale;
      const ry = (Math.min(s.y1, s.y2) - oy) * scale;
      const rw = Math.abs(s.x2 - s.x1) * scale;
      const rh = Math.abs(s.y2 - s.y1) * scale;
      octx.beginPath();
      octx.roundRect(rx, ry, rw, rh, 8 * scale);
      octx.fill();
    }
    ctx.drawImage(off, 0, 0);
  }

  let draftNode = null;
  function renderOverlayCanvas() {
    syncCanvasSize();
    const c = $('mbOverlayLayer');
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);

    const all = draftNode ? [...state.nodes, draftNode] : state.nodes;
    const spots = all.filter(n => n.type === 'spotlight');
    if (spots.length) drawSpotlights(ctx, spots, c.width, c.height, 0, 0, dpr);

    for (const n of all) {
      if (isDomNode(n) || n.type === 'spotlight') continue;
      drawAnnotation(ctx, n, 0, 0, dpr, null);
    }

    // 绘制选中批注的控制框（含箭头中点弯曲手柄）
    const sel = state.nodes.find(n => n.uid === state.selectedId);
    if (sel && !isDomNode(sel)) {
      const b = getNodeBounds(sel);
      if (b) {
        ctx.save();
        ctx.strokeStyle = '#2b82f6';
        ctx.lineWidth = 1.5 * dpr;
        ctx.setLineDash([4 * dpr, 3 * dpr]);
        ctx.strokeRect((b.x - 4) * dpr, (b.y - 4) * dpr, (b.w + 8) * dpr, (b.h + 8) * dpr);
        ctx.restore();
      }
      if (sel.type === 'arrow') {
        const mx = (sel.cx ?? (sel.x1 + sel.x2) / 2) * dpr;
        const my = (sel.cy ?? (sel.y1 + sel.y2) / 2) * dpr;
        ctx.save();
        ctx.beginPath(); ctx.arc(mx, my, 8 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = '#2b82f6'; ctx.fill();
        ctx.lineWidth = 2.5 * dpr; ctx.strokeStyle = '#fff'; ctx.stroke();
        ctx.restore();
      }
      if (sel.type === 'rect' || sel.type === 'fillRect') {
        const rx = Math.min(sel.x1, sel.x2), ry = Math.min(sel.y1, sel.y2);
        const rw = Math.abs(sel.x2 - sel.x1), rh = Math.abs(sel.y2 - sel.y1);
        const rad = Math.min(Math.max(0, sel.radius ?? 6), Math.min(rw, rh) / 2);
        const hx = (rx + rad + 10) * dpr, hy = (ry + rad + 10) * dpr;
        ctx.save();
        ctx.beginPath(); ctx.arc(hx, hy, 7 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = '#f59e0b'; ctx.fill();
        ctx.lineWidth = 2 * dpr; ctx.strokeStyle = '#fff'; ctx.stroke();
        ctx.restore();
      }
    }

    // 绘制画布裁剪框（框外半透明暗化 + 清晰尺寸角标）
    if (state.cropRect) {
      const r = state.cropRect;
      const off = document.createElement('canvas');
      off.width = c.width; off.height = c.height;
      const octx = off.getContext('2d');
      octx.fillStyle = 'rgba(0,0,0,0.46)';
      octx.fillRect(0, 0, c.width, c.height);
      octx.globalCompositeOperation = 'destination-out';
      octx.fillRect(r.x * dpr, r.y * dpr, r.w * dpr, r.h * dpr);
      ctx.drawImage(off, 0, 0);

      ctx.save();
      ctx.strokeStyle = '#3478f6';
      ctx.lineWidth = 2 * dpr;
      ctx.strokeRect(r.x * dpr, r.y * dpr, r.w * dpr, r.h * dpr);
      ctx.fillStyle = 'rgba(52,120,246,0.94)';
      ctx.fillRect(r.x * dpr, Math.max(0, (r.y - 22) * dpr), 116 * dpr, 20 * dpr);
      ctx.fillStyle = '#fff';
      ctx.font = `600 ${11 * dpr}px Consolas,monospace`;
      ctx.fillText(`裁剪区 ${Math.round(r.w)}×${Math.round(r.h)}`, (r.x + 6) * dpr, Math.max(14 * dpr, (r.y - 8) * dpr));
      ctx.restore();
    }
    syncCropBar();
  }

  async function exportCanvasOutput(action, prefix = '批注', clearCrop = false) {
    const dataUrl = await renderCompositeDataUrl(2);
    const v = state.host?.getVault?.();
    if (dataUrl) {
      if (action === 'copy') {
        await window.studio.copyDataUrlImage(dataUrl);
        state.host?.toast?.(`已复制 2× 高清${prefix}图到剪贴板`);
      } else if (action === 'vault' && v) {
        const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
        const r = await window.studio.saveImageToVault(v.id, dataUrl, `${prefix}_${stamp}.png`, '');
        state.host?.toast?.(`${prefix}图已无损存回素材库：${r.name}`);
        state.host?.refreshVault?.();
      } else if (action === 'export') {
        const saved = await window.studio.savePngDataUrl?.(dataUrl, `${v?.name || 'PhotoStudio'}-${prefix}.png`);
        if (saved) state.host?.toast?.(`高清${prefix}图已导出：${saved}`);
      }
    }
    if (clearCrop) { state.cropRect = null; renderOverlayCanvas(); }
  }

  function syncCropBar() {
    let bar = $('mbCropBar');
    if (!state.cropRect || draftNode?.type === 'cropDraft') { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'mbCropBar';
      bar.className = 'mb-crop-bar';
      bar.innerHTML = `<button type="button" data-ca="cancel">取消 (Esc)</button><button type="button" data-ca="copy">复制裁剪区</button><button type="button" data-ca="vault">存回素材库</button><button type="button" data-ca="export" class="primary">导出裁剪 PNG</button>`;
      bar.addEventListener('mousedown', e => e.stopPropagation());
      bar.querySelector('[data-ca="cancel"]').onclick = () => { state.cropRect = null; renderOverlayCanvas(); };
      for (const act of ['copy', 'vault', 'export']) {
        bar.querySelector(`[data-ca="${act}"]`).onclick = () => exportCanvasOutput(act, '裁剪', true);
      }
      $('mbCanvas').append(bar);
    }
    const cv = $('mbCanvas');
    const r = state.cropRect;
    const left = Math.min(Math.max(8, cv.clientWidth - 360), Math.max(8, r.x));
    const top = r.y + r.h + 54 > cv.clientHeight ? Math.max(8, r.y - 46) : r.y + r.h + 10;
    bar.style.left = left + 'px';
    bar.style.top = top + 'px';
  }

  function getNodeBounds(n) {
    if (isDomNode(n)) return { x: n.x, y: n.y, w: n.w, h: n.h };
    if ('x1' in n) return { x: Math.min(n.x1, n.x2), y: Math.min(n.y1, n.y2), w: Math.max(12, Math.abs(n.x2 - n.x1)), h: Math.max(12, Math.abs(n.y2 - n.y1)) };
    if (n.type === 'counter') { const r = Math.max(14, (n.size || 24) * 0.7); return { x: n.x - r, y: n.y - r, w: r * 2, h: r * 2 }; }
    if (n.type === 'text') {
      const lines = String(n.text || '文字').split('\n');
      const fz = n.size || 24;
      const w = Math.max(...lines.map(l => l.length * fz * 0.75), fz * 2);
      return { x: n.x - 10, y: n.y - 6, w: w + 20, h: lines.length * fz * 1.3 + 12 };
    }
    if (Array.isArray(n.pts) && n.pts.length) {
      const xs = n.pts.map(p => p[0]), ys = n.pts.map(p => p[1]);
      return { x: Math.min(...xs) - 6, y: Math.min(...ys) - 6, w: Math.max(12, Math.max(...xs) - Math.min(...xs) + 12), h: Math.max(12, Math.max(...ys) - Math.min(...ys) + 12) };
    }
    return null;
  }

  function hitTestAnnotation(px, py) {
    for (let i = state.nodes.length - 1; i >= 0; i--) {
      const n = state.nodes[i];
      if (isDomNode(n)) continue;
      const b = getNodeBounds(n);
      if (b && px >= b.x - 8 && px <= b.x + b.w + 8 && py >= b.y - 8 && py <= b.y + b.h + 8) return n;
    }
    return null;
  }

  const selListeners = new Set();
  function notifySel() { selListeners.forEach(fn => { try { fn(); } catch {} }); }
  function renderAll() {
    renderDomItems();
    renderOverlayCanvas();
    updateLayerBar();
    syncToolbarProps();
    notifySel();
  }

  /* ==================== 右键图层上下文菜单 ==================== */
  function openContextMenu(cx, cy) {
    const m = $('mbContextMenu');
    const cvRect = $('mbCanvas').getBoundingClientRect();
    const sc = state.shortcuts;
    const selNode = state.nodes.find(n => n.uid === state.selectedId);
    m.innerHTML = `
      <button data-act="bringToFront"><span>置于顶层</span><kbd>${formatKeyCode(sc.bringToFront)}</kbd></button>
      <button data-act="bringForward"><span>上移一层</span><kbd>${formatKeyCode(sc.bringForward)}</kbd></button>
      <button data-act="sendBackward"><span>下移一层</span><kbd>${formatKeyCode(sc.sendBackward)}</kbd></button>
      <button data-act="sendToBack"><span>置于底层</span><kbd>${formatKeyCode(sc.sendToBack)}</kbd></button>
      <hr>
      ${selNode?.type === 'img' ? `<button data-act="rembg"><span>✂️ AI 去背景 (u2net)</span><kbd>新图层</kbd></button>` : ''}
      <button data-act="dup"><span>复制图层</span><kbd>Ctrl+D</kbd></button>
      <button data-act="del" class="danger"><span>删除图层</span><kbd>Del</kbd></button>`;
    m.style.left = Math.min(cvRect.width - 210, Math.max(8, cx - cvRect.left)) + 'px';
    m.style.top = Math.min(cvRect.height - 240, Math.max(8, cy - cvRect.top)) + 'px';
    m.hidden = false;
    m.querySelectorAll('[data-act]').forEach(b => b.onclick = () => {
      const a = b.dataset.act;
      m.hidden = true;
      if (a === 'rembg') runRembgOnSelected();
      else if (a === 'dup') duplicateSelected();
      else if (a === 'del') deleteSelected();
      else arrangeLayer(a);
    });
  }

  /* ==================== 交互绘图（CleanShot 12 项工具） ==================== */
  function openInlineText(x, y, existing) {
    document.querySelectorAll('.mb-inline-text').forEach(el => el.blur());
    const inp = document.createElement('textarea');
    inp.className = 'mb-inline-text';
    inp.rows = 1;
    inp.style.left = x + 'px';
    inp.style.top = y + 'px';
    inp.style.fontSize = (existing?.size || state.size) + 'px';
    inp.value = existing?.text || '';
    inp.placeholder = '输入文字（回车完成，Shift+回车换行）…';
    $('mbCanvas').append(inp);
    const openedAt = Date.now();
    let done = false;
    requestAnimationFrame(() => { inp.focus(); inp.select(); });
    const commit = (force = false) => {
      if (done) return;
      if (!force && Date.now() - openedAt < 150) { requestAnimationFrame(() => inp.focus()); return; }
      done = true;
      const val = inp.value.trim();
      inp.remove();
      if (existing) {
        if (val) { pushHistory(); existing.text = val; }
        else { pushHistory(); state.nodes = state.nodes.filter(n => n.uid !== existing.uid); }
      } else if (val) {
        pushHistory();
        const node = { uid: nextUid(), type: 'text', x, y, text: val, color: state.color, size: state.size, textStyle: state.textStyle };
        state.nodes.push(node);
        state.selectedId = node.uid;
      }
      renderAll();
    };
    inp.addEventListener('mousedown', e => e.stopPropagation());
    inp.addEventListener('blur', () => commit(false));
    inp.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape') { done = true; inp.remove(); return; }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commit(true); }
    });
  }

  function applyStageTransform() {
    const st = $('mbStage');
    if (st) st.style.transform = `translate(${state.panX}px,${state.panY}px) scale(${state.zoom})`;
    const zBtn = $('mbZoomReset');
    if (zBtn) zBtn.textContent = Math.round(state.zoom * 100) + '%';
  }
  function toCanvasPt(e) {
    const r = $('mbCanvas').getBoundingClientRect();
    return {
      x: (e.clientX - r.left - state.panX) / state.zoom,
      y: (e.clientY - r.top - state.panY) / state.zoom
    };
  }
  function startArrowBend(arrow) {
    pushHistory();
    const onMove = ev => { const pt = toCanvasPt(ev); arrow.cx = pt.x; arrow.cy = pt.y; renderOverlayCanvas(); };
    const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  async function addDroppedFiles(fileList, dropPt = null) {
    const files = [...(fileList || [])].filter(f => /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name) || (f.type || '').startsWith('image/'));
    if (!files.length) return 0;
    const cv = $('mbCanvas');
    let baseX = dropPt ? dropPt.x : Math.round(((cv.clientWidth || 800) / 2 - state.panX) / state.zoom);
    let baseY = dropPt ? dropPt.y : Math.round(((cv.clientHeight || 520) / 2 - state.panY) / state.zoom);
    let added = 0;
    for (const f of files) {
      const dataUrl = await new Promise(res => {
        const fr = new FileReader();
        fr.onload = () => res(fr.result);
        fr.onerror = () => res('');
        fr.readAsDataURL(f);
      });
      if (!dataUrl) continue;
      const dim = await new Promise(res => {
        const im = new Image();
        im.onload = () => res({ w: im.naturalWidth || 320, h: im.naturalHeight || 320 });
        im.onerror = () => res({ w: 320, h: 320 });
        im.src = dataUrl;
      });
      const sc = Math.min(1, 320 / Math.max(dim.w, dim.h));
      const w = Math.max(80, Math.round(dim.w * sc)), h = Math.max(60, Math.round(dim.h * sc));
      const localPath = window.studio?.getPathForFile?.(f) || '';
      pushHistory();
      const node = {
        uid: nextUid(), type: 'img', dataUrl, localPath, name: f.name || '拖入图片.png',
        x: Math.round(baseX - w / 2 + added * 28),
        y: Math.round(baseY - h / 2 + added * 24),
        w, h
      };
      state.nodes.push(node);
      state.selectedId = node.uid;
      added++;
    }
    if (added) {
      renderAll();
      if (state.minimized) refreshMiniDock();
      state.host?.toast?.(`已拖入 ${added} 张图片到情绪画布`);
    }
    return added;
  }

  async function refreshMiniDock() {
    const t = $('mbMiniTitle');
    if (t) t.textContent = `情绪画布 · ${state.nodes.length} 图层`;
    const img = $('mbMiniImg');
    if (img) {
      const url = await renderCompositeDataUrl(0.5);
      if (url) img.src = url;
    }
  }
  function minimize() {
    if (!state.open || state.minimized) return;
    state.minimized = true;
    $('moodboard').hidden = true;
    document.body.classList.remove('mb-agent-open');
    $('mbMiniDock').hidden = false;
    refreshMiniDock();
    state.host?.toast?.('情绪画布已缩小到右下角，可自由切换图库并拖图加入画布');
  }
  function restore() {
    if (!state.open) return;
    state.minimized = false;
    $('mbMiniDock').hidden = true;
    $('moodboard').hidden = false;
    if (!$('mbAgentPane')?.hidden) document.body.classList.add('mb-agent-open');
    renderAll();
    applyStageTransform();
  }

  async function addDataUrlLayer(dataUrl, name, dropPt = null, localPath = '') {
    if (!dataUrl) return false;
    const cv = $('mbCanvas');
    const baseX = dropPt ? dropPt.x : Math.round(((cv.clientWidth || 800) / 2 - state.panX) / state.zoom);
    const baseY = dropPt ? dropPt.y : Math.round(((cv.clientHeight || 520) / 2 - state.panY) / state.zoom);
    const dim = await new Promise(res => {
      const im = new Image();
      im.onload = () => res({ w: im.naturalWidth || 320, h: im.naturalHeight || 320 });
      im.onerror = () => res({ w: 320, h: 320 });
      im.src = dataUrl;
    });
    const sc = Math.min(1, 320 / Math.max(dim.w, dim.h));
    const w = Math.max(80, Math.round(dim.w * sc)), h = Math.max(60, Math.round(dim.h * sc));
    pushHistory();
    const node = {
      uid: nextUid(), type: 'img', dataUrl, localPath, name: name || '拖入图片.png',
      x: Math.round(baseX - w / 2), y: Math.round(baseY - h / 2), w, h
    };
    state.nodes.push(node);
    state.selectedId = node.uid;
    renderAll();
    if (state.minimized) refreshMiniDock();
    return true;
  }

  async function handleUniversalDrop(dt, dropPt = null) {
    if (!dt) return 0;
    // 1. 标准文件列表（桌面 / 资源管理器 / 刘海 / 图库 / 浏览器）
    if (dt.files?.length) {
      const n = await addDroppedFiles(dt.files, dropPt);
      if (n > 0) return n;
    }
    // 2. DataTransferItem 图像流（部分软件拖出的 image/png、image/bmp Blob）
    if (dt.items?.length) {
      const imgFiles = [];
      for (const it of [...dt.items]) {
        if (it.kind === 'file' && (it.type || '').startsWith('image/')) {
          const f = it.getAsFile();
          if (f) imgFiles.push(f);
        }
      }
      if (imgFiles.length) {
        const n = await addDroppedFiles(imgFiles, dropPt);
        if (n > 0) return n;
      }
    }
    // 3. HTML 内嵌图片（PPT / Office / 网页拖拽常附带 <img src="file:///.../temp.png"> 或 data:image）
    const html = dt.getData?.('text/html') || '';
    if (html) {
      const srcs = [...html.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)].map(m => m[1]);
      let added = 0;
      for (const src of srcs) {
        if (src.startsWith('data:image/')) {
          if (await addDataUrlLayer(src, '拖入图片.png', dropPt)) added++;
        } else if (src.startsWith('file:') || /^[A-Za-z]:[\\/]/.test(src)) {
          const r = await window.studio?.readImageFile?.(src);
          if (r?.dataUrl && await addDataUrlLayer(r.dataUrl, r.name, dropPt, src)) added++;
        }
      }
      if (added) { state.host?.toast?.(`已拖入 ${added} 张图片到情绪画布`); return added; }
    }
    // 4. text/uri-list 本地图片路径
    const uriList = dt.getData?.('text/uri-list') || '';
    if (uriList) {
      let added = 0;
      for (const line of uriList.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#'))) {
        const r = await window.studio?.readImageFile?.(line);
        if (r?.dataUrl && await addDataUrlLayer(r.dataUrl, r.name, dropPt, line)) added++;
      }
      if (added) { state.host?.toast?.(`已拖入 ${added} 张图片到情绪画布`); return added; }
    }
    state.host?.toast?.('该软件拖出的是私有图层格式，请按 Ctrl+C 复制后在画布按 Ctrl+V 粘贴');
    return 0;
  }

  function canAcceptDrop(dt) {
    if (!dt) return false;
    const ts = [...(dt.types || [])];
    return ts.includes('Files') || ts.includes('text/html') || ts.includes('text/uri-list') || [...(dt.items || [])].some(i => (i.type || '').startsWith('image/'));
  }
  function bindDropZone(el, cls, getPt) {
    el.addEventListener('dragover', e => { if (canAcceptDrop(e.dataTransfer)) { e.preventDefault(); e.stopPropagation(); el.classList.add(cls); } });
    el.addEventListener('dragleave', e => { if (e.target === el || !el.contains(e.relatedTarget)) el.classList.remove(cls); });
    el.addEventListener('drop', async e => {
      if (!canAcceptDrop(e.dataTransfer)) return;
      e.preventDefault(); e.stopPropagation(); el.classList.remove(cls);
      await handleUniversalDrop(e.dataTransfer, getPt ? getPt(e) : null);
    });
  }

  function bindCanvasEvents() {
    const cv = $('mbCanvas');
    const ov = $('mbOverlayLayer');

    // Alt + 滚轮缩放整张画布
    cv.addEventListener('wheel', e => {
      if (!e.altKey) return;
      e.preventDefault(); e.stopPropagation();
      const r = cv.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const oldZ = state.zoom;
      const nextZ = Math.max(0.25, Math.min(3.0, +(oldZ * (e.deltaY < 0 ? 1.1 : 0.9)).toFixed(3)));
      state.panX = mx - (mx - state.panX) * (nextZ / oldZ);
      state.panY = my - (my - state.panY) * (nextZ / oldZ);
      state.zoom = nextZ;
      applyStageTransform();
    }, { passive: false });

    // 支持从桌面 / 资源管理器 / 顶部刘海 / PPT / 浏览器拖图到情绪画布
    bindDropZone(cv, 'file-drop', toCanvasPt);

    // 捕获阶段优先拦截：确保盖在图片上方的箭头弯曲手柄、裁剪框拖拽与矢量批注不会被图片卡片抢走事件
    cv.addEventListener('mousedown', e => {
      if (e.target.closest('#csToolbar,#mbContextMenu,#mbCropBar,.mb-inline-text')) return;
      closePops();
      if (state.tool !== 'select') return;
      const pt = toCanvasPt(e);
      const px = pt.x, py = pt.y;

      // 1. 优先命中已选箭头的蓝色弯曲中点（半径 18px）
      const curSel = state.nodes.find(n => n.uid === state.selectedId);
      if (curSel && curSel.type === 'arrow') {
        const mx = curSel.cx ?? (curSel.x1 + curSel.x2) / 2;
        const my = curSel.cy ?? (curSel.y1 + curSel.y2) / 2;
        if (Math.hypot(px - mx, py - my) <= 18 / state.zoom) {
          e.preventDefault(); e.stopPropagation();
          startArrowBend(curSel);
          return;
        }
      }

      // 1b. 命中已选矩形的橙色圆角调节手柄（拖拽实时修改圆角半径）
      if (curSel && (curSel.type === 'rect' || curSel.type === 'fillRect')) {
        const rx = Math.min(curSel.x1, curSel.x2), ry = Math.min(curSel.y1, curSel.y2);
        const rw = Math.abs(curSel.x2 - curSel.x1), rh = Math.abs(curSel.y2 - curSel.y1);
        const rad = Math.min(Math.max(0, curSel.radius ?? 6), Math.min(rw, rh) / 2);
        if (Math.hypot(px - (rx + rad + 10), py - (ry + rad + 10)) <= 16 / state.zoom) {
          e.preventDefault(); e.stopPropagation();
          pushHistory();
          const onMove = ev => {
            const pt = toCanvasPt(ev);
            const maxR = Math.min(rw, rh) / 2;
            curSel.radius = Math.max(0, Math.min(maxR, Math.round(Math.max(pt.x - rx, pt.y - ry) - 10)));
            renderOverlayCanvas();
          };
          const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
          window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
          return;
        }
      }

      // 2. 若有激活裁剪区，支持直接拖动裁剪区调整位置
      if (state.cropRect) {
        const cr = state.cropRect;
        if (px >= cr.x && px <= cr.x + cr.w && py >= cr.y && py <= cr.y + cr.h) {
          e.preventDefault(); e.stopPropagation();
          const sx = e.clientX, sy = e.clientY, ox = cr.x, oy = cr.y;
          const onMove = ev => { cr.x = ox + (ev.clientX - sx) / state.zoom; cr.y = oy + (ev.clientY - sy) / state.zoom; renderOverlayCanvas(); };
          const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
          window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
          return;
        }
      }

      // 3. 命中任意矢量批注（含盖在图片卡片上的箭头/矩形/文字/序号）
      const hit = hitTestAnnotation(px, py);
      if (hit) {
        e.preventDefault(); e.stopPropagation();
        state.selectedId = hit.uid;
        renderAll();
        if (hit.type === 'arrow') {
          const mx = hit.cx ?? (hit.x1 + hit.x2) / 2;
          const my = hit.cy ?? (hit.y1 + hit.y2) / 2;
          if (Math.hypot(px - mx, py - my) <= 18 / state.zoom) { startArrowBend(hit); return; }
        }
        const sx = e.clientX, sy = e.clientY;
        const orig = JSON.parse(JSON.stringify(hit));
        let moved = false;
        const onMove = ev => {
          const dx = (ev.clientX - sx) / state.zoom, dy = (ev.clientY - sy) / state.zoom;
          if (!moved && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) { pushHistory(); moved = true; }
          if ('x' in hit) { hit.x = orig.x + dx; hit.y = orig.y + dy; }
          if ('x1' in hit) {
            hit.x1 = orig.x1 + dx; hit.y1 = orig.y1 + dy;
            hit.x2 = orig.x2 + dx; hit.y2 = orig.y2 + dy;
            if (orig.cx != null) { hit.cx = orig.cx + dx; hit.cy = orig.cy + dy; }
          }
          if (Array.isArray(hit.pts)) hit.pts = orig.pts.map(p => [p[0] + dx, p[1] + dy]);
          renderOverlayCanvas();
        };
        const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
        window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
        return;
      }
      if (!e.target.closest('.mb-item')) {
        state.selectedId = null;
        renderAll();
      }
    }, true);

    cv.addEventListener('dblclick', e => {
      if (state.tool !== 'select') return;
      const pt = toCanvasPt(e);
      const hit = hitTestAnnotation(pt.x, pt.y);
      if (hit && hit.type === 'text') { e.preventDefault(); e.stopPropagation(); openInlineText(hit.x, hit.y, hit); }
    }, true);

    // 绘图模式（overlay 捕获鼠标）
    ov.addEventListener('mousedown', e => {
      if (state.tool === 'select') return;
      e.preventDefault(); e.stopPropagation();
      closePops();
      const pt = toCanvasPt(e);
      const sx = pt.x, sy = pt.y;

      // 在箭头模式下，直接点击当前箭头的蓝色中点也可直接拉弯，无需切工具
      if (state.tool === 'arrow') {
        const curSel = state.nodes.find(n => n.uid === state.selectedId);
        if (curSel && curSel.type === 'arrow') {
          const mx = curSel.cx ?? (curSel.x1 + curSel.x2) / 2;
          const my = curSel.cy ?? (curSel.y1 + curSel.y2) / 2;
          if (Math.hypot(sx - mx, sy - my) <= 18 / state.zoom) { startArrowBend(curSel); return; }
        }
      }

      if (state.tool === 'counter') {
        pushHistory();
        const node = { uid: nextUid(), type: 'counter', x: sx, y: sy, num: state.counterNext++, color: state.color, size: state.size };
        state.nodes.push(node);
        state.selectedId = node.uid;
        renderAll();
        return;
      }
      if (state.tool === 'text') {
        openInlineText(sx, sy, null);
        return;
      }
      if (state.tool === 'pen' || state.tool === 'highlighter') {
        draftNode = { uid: nextUid(), type: state.tool, pts: [[sx, sy]], color: state.color, size: state.size, lineStyle: state.lineStyle };
      } else if (state.tool === 'crop') {
        draftNode = { type: 'cropDraft', x1: sx, y1: sy, x2: sx, y2: sy };
      } else {
        draftNode = { uid: nextUid(), type: state.tool, x1: sx, y1: sy, x2: sx, y2: sy, color: state.color, size: state.size, lineStyle: state.lineStyle, radius: 6 };
      }

      const onMove = ev => {
        if (!draftNode) return;
        const mpt = toCanvasPt(ev);
        let ex = mpt.x, ey = mpt.y;
        if (draftNode.pts) {
          draftNode.pts.push([ex, ey]);
        } else {
          if (ev.shiftKey && (draftNode.type === 'ellipse' || draftNode.type === 'rect' || draftNode.type === 'fillRect')) {
            const d = Math.max(Math.abs(ex - sx), Math.abs(ey - sy));
            ex = sx + Math.sign(ex - sx || 1) * d;
            ey = sy + Math.sign(ey - sy || 1) * d;
          }
          draftNode.x2 = ex; draftNode.y2 = ey;
          if (draftNode.type === 'cropDraft') {
            state.cropRect = { x: Math.min(sx, ex), y: Math.min(sy, ey), w: Math.abs(ex - sx), h: Math.abs(ey - sy) };
          }
        }
        renderOverlayCanvas();
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (!draftNode) return;
        const fin = draftNode; draftNode = null;
        if (fin.type === 'cropDraft') {
          if (state.cropRect && (state.cropRect.w < 20 || state.cropRect.h < 20)) state.cropRect = null;
          setTool('select');
          return;
        }
        const valid = fin.pts ? fin.pts.length > 2 : Math.hypot(fin.x2 - fin.x1, fin.y2 - fin.y1) > 6;
        if (valid) {
          pushHistory();
          state.nodes.push(fin);
          state.selectedId = fin.uid;
          if (fin.type === 'arrow') state.host?.toast?.('拖动箭头中间的蓝色圆点即可弯曲弧度');
        }
        renderAll();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }

  /* ==================== 2× 高清离屏合成器（真实按图层顺序叠加） ==================== */
  async function renderCompositeDataUrl(scale = 2) {
    if (!state.nodes.length) return null;
    const pad = 28;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    if (state.cropRect) {
      minX = state.cropRect.x; minY = state.cropRect.y;
      maxX = state.cropRect.x + state.cropRect.w; maxY = state.cropRect.y + state.cropRect.h;
    } else {
      for (const n of state.nodes) {
        const b = getNodeBounds(n);
        if (!b) continue;
        minX = Math.min(minX, b.x); minY = Math.min(minY, b.y);
        maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h);
      }
      if (!isFinite(minX)) return null;
      minX -= pad; minY -= pad; maxX += pad; maxY += pad;
    }
    const cw = Math.max(16, Math.round((maxX - minX) * scale));
    const ch = Math.max(16, Math.round((maxY - minY) * scale));
    const c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    const ctx = c.getContext('2d');

    // 绘制背景衬底
    const bp = BACKDROPS[state.backdropIdx];
    if (bp.grad) {
      const g = ctx.createLinearGradient(0, 0, cw, ch);
      bp.grad.forEach((col, i) => g.addColorStop(i / Math.max(1, bp.grad.length - 1), col));
      ctx.fillStyle = g;
    } else {
      ctx.fillStyle = bp.fill || (document.documentElement.dataset.theme === 'dark' ? '#0f1014' : '#fcfcfc');
    }
    ctx.fillRect(0, 0, cw, ch);

    // 按真实图层顺序逐层绘制图片、便利贴、马赛克与矢量批注
    const spots = [];
    for (const n of state.nodes) {
      if (n.type === 'spotlight') { spots.push(n); continue; }
      if (n.type === 'img') {
        const img = new Image();
        img.src = getNodeImgSrc(n);
        await new Promise(res => { img.onload = res; img.onerror = res; });
        const rx = (n.x - minX) * scale, ry = (n.y - minY) * scale, rw = n.w * scale, rh = n.h * scale;
        ctx.save();
        if (!n.transparent) {
          ctx.shadowColor = 'rgba(0,0,0,0.16)'; ctx.shadowBlur = 16 * scale; ctx.shadowOffsetY = 4 * scale;
          ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.roundRect(rx, ry, rw, rh, 10 * scale); ctx.fill();
          ctx.shadowColor = 'transparent';
          ctx.clip();
        }
        const padIn = n.transparent ? 0 : 4 * scale;
        const iw = img.naturalWidth || rw, ih = img.naturalHeight || rh;
        const r = Math.min((rw - padIn * 2) / iw, (rh - padIn * 2) / ih);
        const dw = iw * r, dh = ih * r;
        ctx.drawImage(img, rx + (rw - dw) / 2, ry + (rh - dh) / 2, dw, dh);
        ctx.restore();
      } else if (n.type === 'note') {
        const rx = (n.x - minX) * scale, ry = (n.y - minY) * scale, rw = n.w * scale, rh = n.h * scale;
        ctx.save();
        ctx.fillStyle = '#fff7d6';
        ctx.beginPath(); ctx.roundRect(rx, ry, rw, rh, 10 * scale); ctx.fill();
        ctx.fillStyle = '#2b2612';
        ctx.font = `${14 * scale}px "Microsoft YaHei UI",sans-serif`;
        String(n.text || '').split('\n').forEach((line, i) => ctx.fillText(line, rx + 12 * scale, ry + (24 + i * 20) * scale, rw - 24 * scale));
        ctx.restore();
      } else {
        drawAnnotation(ctx, n, minX, minY, scale, (n.type === 'pixelate' || n.type === 'magnifier') ? c : null);
      }
    }
    if (spots.length) drawSpotlights(ctx, spots, cw, ch, minX, minY, scale);
    return c.toDataURL('image/png');
  }

  /* ==================== 快捷键弹窗（Adobe AI 默认 + 自定义录制） ==================== */
  function renderShortcutList() {
    const box = $('mbShortcutList');
    box.replaceChildren();
    for (const [act, label] of Object.entries(SHORTCUT_LABELS)) {
      const row = document.createElement('div');
      row.className = 'sc-row';
      const isRec = state.recordingAction === act;
      row.innerHTML = `<span>${label}</span><button type="button" class="sc-key-btn${isRec ? ' rec' : ''}">${isRec ? '请按下新快捷键…' : formatKeyCode(state.shortcuts[act])}</button>`;
      row.querySelector('button').onclick = () => {
        state.recordingAction = isRec ? null : act;
        renderShortcutList();
      };
      box.append(row);
    }
  }

  /* ==================== 初始化所有控件绑定 ==================== */
  let bound = false;
  function bindUI() {
    if (bound) return;
    bound = true;
    bindCanvasEvents();

    // 颜色盘
    const sw = $('csSwatches');
    sw.innerHTML = CS_COLORS.map(c => `<button type="button" class="cs-swatch${c === state.color ? ' on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('');
    const pickColor = col => {
      state.color = col;
      $('csColorDot').style.background = col;
      $('csCustomColor').value = col;
      sw.querySelectorAll('.cs-swatch').forEach(b => b.classList.toggle('on', b.dataset.c === col));
      const sel = state.nodes.find(n => n.uid === state.selectedId);
      if (sel && !isDomNode(sel)) { pushHistory(); sel.color = col; renderOverlayCanvas(); }
    };
    sw.querySelectorAll('.cs-swatch').forEach(b => b.onclick = () => { pickColor(b.dataset.c); $('csColorPop').hidden = true; });
    $('csCustomColor').oninput = e => pickColor(e.target.value);
    $('csColorBtn').onclick = e => { e.stopPropagation(); $('csDockPop').hidden = true; $('csColorPop').hidden = !$('csColorPop').hidden; };

    // 字号 / 粗细 / 线型 / 开源字体
    $('csSizeSel').onchange = e => {
      state.size = +e.target.value;
      const sel = state.nodes.find(n => n.uid === state.selectedId);
      if (sel && !isDomNode(sel)) { pushHistory(); sel.size = state.size; renderOverlayCanvas(); }
    };
    $('csLineStyleSel').onchange = e => {
      state.lineStyle = e.target.value;
      const sel = state.nodes.find(n => n.uid === state.selectedId);
      if (sel && !isDomNode(sel)) { pushHistory(); sel.lineStyle = state.lineStyle; renderOverlayCanvas(); }
    };
    $('csFontSel').onchange = e => {
      state.fontFamily = e.target.value;
      const sel = state.nodes.find(n => n.uid === state.selectedId);
      if (sel && sel.type === 'text') { pushHistory(); sel.fontFamily = state.fontFamily; renderOverlayCanvas(); }
    };
    $('csTextStyleBtn').onclick = () => {
      const i = (TEXT_STYLES.findIndex(x => x.id === state.textStyle) + 1) % TEXT_STYLES.length;
      state.textStyle = TEXT_STYLES[i].id;
      $('csTextStyleBtn').textContent = TEXT_STYLES[i].label;
      const sel = state.nodes.find(n => n.uid === state.selectedId);
      if (sel && sel.type === 'text') { pushHistory(); sel.textStyle = state.textStyle; renderOverlayCanvas(); }
    };

    // 工具选择
    $('csToolbar').querySelectorAll('[data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
    $('csRembgBtn').onclick = runRembgOnSelected;
    $('csUndoBtn').onclick = undo;
    $('csRedoBtn').onclick = redo;

    // 四边停靠切换
    $('csDockBtn').onclick = e => { e.stopPropagation(); $('csColorPop').hidden = true; $('csDockPop').hidden = !$('csDockPop').hidden; };
    $('csDockPop').querySelectorAll('[data-dock-pos]').forEach(b => b.onclick = () => {
      setDock(b.dataset.dockPos);
      $('csDockPop').hidden = true;
    });

    // 顶栏层级按钮 + 缩放重置 + 缩小为缩略浮窗
    $('mbToFront').onclick = () => arrangeLayer('bringToFront');
    $('mbForward').onclick = () => arrangeLayer('bringForward');
    $('mbBackward').onclick = () => arrangeLayer('sendBackward');
    $('mbToBack').onclick = () => arrangeLayer('sendToBack');
    $('mbZoomReset').onclick = () => { state.zoom = 1; state.panX = 0; state.panY = 0; applyStageTransform(); };
    $('mbMinBtn').onclick = minimize;
    const mini = $('mbMiniDock');
    $('mbMiniPaste').onclick = e => { e.stopPropagation(); pasteFromClipboard().then(() => refreshMiniDock()); };
    $('mbMiniExpand').onclick = e => { e.stopPropagation(); restore(); };
    $('mbMiniClose').onclick = e => { e.stopPropagation(); close(); };
    mini.addEventListener('click', restore);
    bindDropZone(mini, 'dragover', null);

    // 画布底色下拉框选择（含自定义纯色）
    const applyBackdrop = (idxOrCustom, customHex) => {
      const cv = $('mbCanvas');
      BACKDROPS.forEach(x => x.cls && cv.classList.remove(x.cls));
      if (idxOrCustom === 'custom') {
        state.customBg = customHex || $('mbBackdropColor')?.value || '#f5f5f7';
        cv.style.background = state.customBg;
      } else {
        state.customBg = '';
        cv.style.background = '';
        state.backdropIdx = Math.max(0, Math.min(BACKDROPS.length - 1, +idxOrCustom || 0));
        const bp = BACKDROPS[state.backdropIdx];
        if (bp.cls) cv.classList.add(bp.cls);
      }
    };
    $('mbBackdrop').onchange = e => {
      if (e.target.value === 'custom') {
        $('mbBackdropColor')?.click();
      } else {
        applyBackdrop(e.target.value);
      }
    };
    $('mbBackdropColor').oninput = e => applyBackdrop('custom', e.target.value);

    // 按住空格键（Space）+ 左键拖动画布（PS / Figma 同款抓手）
    let spaceHeld = false;
    window.addEventListener('keydown', e => {
      if (!state.open || e.code !== 'Space' || spaceHeld) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
      e.preventDefault();
      spaceHeld = true;
      $('mbCanvas').style.cursor = 'grab';
    });
    window.addEventListener('keyup', e => {
      if (e.code === 'Space' && spaceHeld) {
        spaceHeld = false;
        $('mbCanvas').style.cursor = '';
      }
    });
    $('mbCanvas').addEventListener('mousedown', e => {
      if (!spaceHeld || e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const cv = $('mbCanvas');
      cv.style.cursor = 'grabbing';
      const sx = e.clientX, sy = e.clientY, px0 = state.panX, py0 = state.panY;
      const onMove = ev => {
        state.panX = px0 + (ev.clientX - sx);
        state.panY = py0 + (ev.clientY - sy);
        applyStageTransform();
      };
      const onUp = () => {
        cv.style.cursor = spaceHeld ? 'grab' : '';
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    }, true);

    // 便利贴 & 整齐排板
    $('mbAddNote').onclick = () => {
      pushHistory();
      const n = { uid: nextUid(), type: 'note', text: '', x: 64, y: 64, w: 190, h: 110 };
      state.nodes.push(n);
      state.selectedId = n.uid;
      renderAll();
    };
    $('mbPack').onclick = () => {
      pushHistory();
      let x = 28, y = 28, rowH = 0, maxW = Math.max(620, $('mbCanvas').clientWidth - 48);
      for (const n of state.nodes) {
        if (!isDomNode(n)) continue;
        if (x + n.w > maxW) { x = 28; y += rowH + 18; rowH = 0; }
        n.x = x; n.y = y; x += n.w + 18; rowH = Math.max(rowH, n.h);
      }
      renderAll();
    };

    // 输出动作：Done（复制）/ 复制 / 存回库 / 导出 PNG
    $('csDoneBtn').onclick = () => exportCanvasOutput('copy', '批注');
    $('mbCopy').onclick = () => exportCanvasOutput('copy', '批注');
    $('mbSaveVault').onclick = () => exportCanvasOutput('vault', '批注');
    $('mbExport').onclick = () => exportCanvasOutput('export', '批注');

    // 自定义快捷键弹窗
    $('mbShortcutsBtn').onclick = () => {
      state.recordingAction = null;
      renderShortcutList();
      $('mbShortcutDialog').showModal();
    };
    $('mbScReset').onclick = () => {
      state.shortcuts = { ...DEFAULT_SHORTCUTS };
      saveShortcuts(state.shortcuts);
      state.recordingAction = null;
      renderShortcutList();
      state.host?.toast?.('已恢复 Adobe Illustrator 默认快捷键');
    };
    $('mbScClose').onclick = () => { state.recordingAction = null; $('mbShortcutDialog').close(); };
    $('mbShortcutDialog').addEventListener('keydown', e => {
      if (!state.recordingAction) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') { state.recordingAction = null; renderShortcutList(); return; }
      const combo = eventToCombo(e);
      if (!combo) return;
      state.shortcuts[state.recordingAction] = combo;
      saveShortcuts(state.shortcuts);
      state.recordingAction = null;
      renderShortcutList();
    });

    window.addEventListener('resize', () => { if (state.open) renderOverlayCanvas(); });
    window.studio?.onNativeDrop?.(async ({ dataUrl, localPath, name }) => {
      if (!state.open || !dataUrl) return;
      await addDataUrlLayer(dataUrl, name || 'PS拖入.png', null, localPath || '');
      state.host?.toast?.('已从 PS / PPT 拖入情绪画布');
    });
    window.studio?.onReceiveFromEditor?.(async ({ dataUrl, name }) => {
      if (!dataUrl) return;
      if (!state.open) open([]);
      await addDataUrlLayer(dataUrl, name || '编辑器内容.png');
      state.host?.toast?.(`已从编辑器接收：${name || '图片'}`);
    });
    setDock(state.dock);
  }

  /* ==================== v2.2.2：画布内 AI 去背景（u2net） & Ctrl+V 粘贴图/文 ==================== */
  let rembgBusy = false;
  async function runRembgOnSelected() {
    if (rembgBusy) return;
    const sel = state.nodes.find(n => n.uid === state.selectedId);
    if (!sel || sel.type !== 'img') {
      state.host?.toast?.('请先点击选中画布中的一张图片，再点去背景');
      return;
    }
    const btn = $('csRembgBtn');
    rembgBusy = true;
    btn?.classList.add('busy');
    state.host?.toast?.('正在用本地 u2net 去背景（生成透明新图，绝不覆盖原图）…');
    try {
      let newNode = null;
      if (sel.asset?.id) {
        const v = state.host?.getVault?.();
        if (!v) throw new Error('未找到当前素材库');
        const r = await window.studio.aiTool(v.id, sel.asset.id, 'rembg', {});
        await state.host?.refreshVault?.();
        const newAsset = state.host?.getAssetById?.(r.id) || {
          id: r.id, name: r.name, ext: 'png', image: true, hasPrev: true, ar: sel.w / Math.max(1, sel.h)
        };
        newNode = {
          uid: nextUid(), type: 'img', asset: newAsset, transparent: true,
          x: sel.x + 36, y: sel.y + 24, w: sel.w, h: sel.h
        };
        state.host?.toast?.(`去背景完成！新图「${r.name}」已加入画布与素材库`);
      } else if (sel.dataUrl) {
        const r = await window.studio.aiRembgDataUrl(sel.dataUrl);
        if (!r?.ok || !r.dataUrl) throw new Error('去背景失败');
        newNode = {
          uid: nextUid(), type: 'img', dataUrl: r.dataUrl, transparent: true,
          x: sel.x + 36, y: sel.y + 24, w: sel.w, h: sel.h
        };
        state.host?.toast?.('去背景完成！透明新图已加入画布');
      }
      if (newNode) {
        pushHistory();
        const idx = state.nodes.findIndex(n => n.uid === sel.uid);
        state.nodes.splice(idx >= 0 ? idx + 1 : state.nodes.length, 0, newNode);
        state.selectedId = newNode.uid;
        setTool('select');
        renderAll();
      }
    } catch (e) {
      state.host?.toast?.('去背景失败：' + e.message);
    } finally {
      rembgBusy = false;
      btn?.classList.remove('busy');
    }
  }

  let pasteOffset = 0;
  async function pasteFromClipboard() {
    try {
      const clip = await window.studio.readClipboard?.();
      if (!clip || clip.type === 'empty') {
        state.host?.toast?.('剪贴板里没有图片或文字');
        return;
      }
      const cv = $('mbCanvas');
      const cx = Math.round((cv.clientWidth || 800) / 2);
      const cy = Math.round((cv.clientHeight || 520) / 2);
      pasteOffset = (pasteOffset + 24) % 120;
      if (clip.type === 'image' && clip.dataUrl) {
        const iw = clip.width || 320, ih = clip.height || 320;
        const maxSide = 360;
        const sc = Math.min(1, maxSide / Math.max(iw, ih));
        const w = Math.max(80, Math.round(iw * sc)), h = Math.max(60, Math.round(ih * sc));
        pushHistory();
        const node = {
          uid: nextUid(), type: 'img', dataUrl: clip.dataUrl,
          x: Math.max(24, Math.round(cx - w / 2) + pasteOffset - 40),
          y: Math.max(24, Math.round(cy - h / 2) + pasteOffset - 40),
          w, h
        };
        state.nodes.push(node);
        state.selectedId = node.uid;
        setTool('select');
        renderAll();
        state.host?.toast?.('已粘贴剪贴板图片到画布');
      } else if (clip.type === 'text' && clip.text) {
        pushHistory();
        const node = {
          uid: nextUid(), type: 'text',
          x: Math.max(40, cx - 100 + pasteOffset - 40),
          y: Math.max(40, cy - 20 + pasteOffset - 40),
          text: clip.text.slice(0, 500),
          color: state.color, size: state.size, textStyle: state.textStyle
        };
        state.nodes.push(node);
        state.selectedId = node.uid;
        setTool('select');
        renderAll();
        state.host?.toast?.('已粘贴文字到画布（双击可编辑）');
      }
    } catch (e) {
      state.host?.toast?.('粘贴失败：' + e.message);
    }
  }

  /* ==================== 键盘快捷键路由（接管情绪板期间所有按键） ==================== */
  function handleKeydown(e) {
    if (!state.open) return false;
    if ($('mbShortcutDialog')?.open) return true;
    const tag = e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      if (e.key === 'Escape') e.target.blur();
      return true;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      if (state.cropRect) { state.cropRect = null; renderOverlayCanvas(); return true; }
      if (state.tool !== 'select') { setTool('select'); return true; }
      close();
      return true;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.code === 'KeyZ') { e.preventDefault(); undo(); return true; }
    if ((e.ctrlKey || e.metaKey) && ((e.shiftKey && e.code === 'KeyZ') || e.code === 'KeyY')) { e.preventDefault(); redo(); return true; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyD' && state.selectedId) { e.preventDefault(); duplicateSelected(); return true; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyC') { e.preventDefault(); $('mbCopy').click(); return true; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyV') { e.preventDefault(); pasteFromClipboard(); return true; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedId) { e.preventDefault(); deleteSelected(); return true; }

    const combo = eventToCombo(e);
    if (!combo) return false;
    const sc = state.shortcuts;
    if (combo === sc.bringToFront) { e.preventDefault(); arrangeLayer('bringToFront'); return true; }
    if (combo === sc.bringForward) { e.preventDefault(); arrangeLayer('bringForward'); return true; }
    if (combo === sc.sendBackward) { e.preventDefault(); arrangeLayer('sendBackward'); return true; }
    if (combo === sc.sendToBack) { e.preventDefault(); arrangeLayer('sendToBack'); return true; }

    const toolMap = [
      ['toolSelect', 'select'], ['toolCrop', 'crop'], ['toolRect', 'rect'], ['toolOval', 'ellipse'],
      ['toolLine', 'line'], ['toolArrow', 'arrow'], ['toolText', 'text'], ['toolPixelate', 'pixelate'],
      ['toolSpotlight', 'spotlight'], ['toolCounter', 'counter'], ['toolPen', 'pen'], ['toolHighlight', 'highlighter']
    ];
    for (const [k, t] of toolMap) {
      if (combo === sc[k]) { e.preventDefault(); setTool(t); return true; }
    }
    return true;
  }

  function open(assetsList, host) {
    state.host = host;
    bindUI();
    state.open = true;
    state.minimized = false;
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    state.cropRect = null;
    state.counterNext = 1;
    state.history = [];
    state.redoStack = [];
    $('mbMiniDock').hidden = true;
    $('moodboard').hidden = false;
    window.studio?.setDropBridge?.(true);
    applyStageTransform();
    const single = assetsList.length === 1;
    const cvW = Math.max(720, $('mbCanvas').clientWidth || 960);
    const cvH = Math.max(480, $('mbCanvas').clientHeight || 620);
    state.nodes = assetsList.map((a, i) => {
      const ar = a.ar || 1;
      if (single) {
        const maxW = Math.min(720, cvW - 140), maxH = Math.min(480, cvH - 140);
        let w = maxW, h = Math.round(w / ar);
        if (h > maxH) { h = maxH; w = Math.round(h * ar); }
        return { uid: nextUid(), type: 'img', asset: a, x: Math.round((cvW - w) / 2), y: Math.max(24, Math.round((cvH - h) / 2) - 20), w, h };
      }
      const w = 240, h = Math.max(100, Math.round(240 / ar));
      return { uid: nextUid(), type: 'img', asset: a, x: 40 + (i % 4) * 250, y: 36 + Math.floor(i / 4) * 240, w, h };
    });
    state.selectedId = state.nodes[0]?.uid || null;
    setTool('select');
    setDock(state.dock);
    renderAll();
  }

  function close() {
    state.open = false;
    state.minimized = false;
    state.cropRect = null;
    document.body.classList.remove('mb-agent-open');
    $('mbCropBar')?.remove();
    $('mbMiniDock').hidden = true;
    document.querySelectorAll('.mb-inline-text').forEach(el => el.remove());
    $('moodboard').hidden = true;
    window.studio?.setDropBridge?.(false);
    closePops();
    state.host?.onClose?.();
  }

  let aiGenCount = 0;
  function getImageLayers(onlySelected = false) {
    const out = [];
    state.nodes.forEach((n, idx) => {
      if (n.type !== 'img') return;
      if (onlySelected && n.uid !== state.selectedId) return;
      out.push({
        uid: n.uid,
        label: `@L${idx + 1}`,
        name: n.name || n.asset?.name || `图层${idx + 1}.png`,
        assetId: n.asset?.id || '',
        localPath: n.localPath || '',
        dataUrl: n.dataUrl || '',
        thumbUrl: getNodeImgSrc(n)
      });
    });
    return out;
  }

  function addGeneratedImage(info) {
    if (!info?.url) return null;
    aiGenCount++;
    const anchor = state.nodes.find(n => n.uid === state.selectedId && n.type === 'img')
      || [...state.nodes].reverse().find(n => n.type === 'img');
    const w = anchor ? anchor.w : 280;
    const h = anchor ? anchor.h : 280;
    const x = anchor ? anchor.x + anchor.w + 26 : 60 + (aiGenCount % 4) * 30;
    const y = anchor ? anchor.y : 60 + (aiGenCount % 4) * 30;
    pushHistory();
    const node = {
      uid: nextUid(),
      type: 'img',
      customUrl: info.url,
      localPath: info.localPath || '',
      name: info.name || `AI_v${aiGenCount}.png`,
      x, y, w, h
    };
    state.nodes.push(node);
    state.selectedId = node.uid;
    setTool('select');
    renderAll();
    return node.uid;
  }

  window.MoodboardAnnotate = {
    open,
    close,
    minimize,
    restore,
    isOpen: () => state.open,
    isMinimized: () => state.minimized,
    handleKeydown,
    setDock,
    setTool,
    arrangeLayer,
    renderCompositeDataUrl,
    getImageLayers,
    hasAnnotations: () => state.nodes.some(n => !isDomNode(n)),
    addGeneratedImage,
    onSelectionChange: fn => { selListeners.add(fn); return () => selListeners.delete(fn); },
    getState: () => ({
      dock: state.dock,
      tool: state.tool,
      zoom: state.zoom,
      minimized: state.minimized,
      selectedId: state.selectedId,
      nodeOrder: state.nodes.map(n => n.uid),
      count: state.nodes.length
    }),
    // 供自动化测试安全注入矢量图形并验证合成
    addTestShape: shape => {
      pushHistory();
      const n = { uid: nextUid(), color: state.color, size: state.size, ...shape };
      state.nodes.push(n);
      state.selectedId = n.uid;
      renderAll();
      return n.uid;
    }
  };
})();
