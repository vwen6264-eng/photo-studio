'use strict';
(function () {
  if (window.__psExtV21) return;
  window.__psExtV21 = true;

  function showToast(text, isErr) {
    const t = document.createElement('div');
    t.className = 'ps-ext-toast' + (isErr ? ' err' : '');
    t.textContent = text;
    document.documentElement.appendChild(t);
    setTimeout(() => t.remove(), 2600);
  }

  function bestImgSrc(img) {
    if (!img) return '';
    let src = img.currentSrc || img.src || '';
    // Pinterest 原图升级：/236x/ /474x/ /564x/ /736x/ -> /originals/
    if (/pinimg\.com\/\d+x\//.test(src)) src = src.replace(/\/\d+x\//, '/originals/');
    return src;
  }

  function sendCollect(payload) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: 'ps-collect', payload }, res => {
        if (res?.ok) resolve(res.data);
        else reject(new Error(res?.error || '请先启动 Photo Studio 桌面客户端'));
      });
    });
  }

  function sendCollectBatch(payload) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: 'ps-collect-batch', payload }, res => {
        if (res?.ok) resolve(res.data);
        else reject(new Error(res?.error || '请先启动 Photo Studio 桌面客户端'));
      });
    });
  }

  /* ==================== 1. 悬停大图一键收图 ==================== */
  let btn = null, curImg = null, hideT = null;
  function ensureBtn() {
    if (btn) return btn;
    btn = document.createElement('button');
    btn.className = 'ps-hover-save';
    btn.textContent = '＋ 收图';
    btn.title = '一键保存到本机 Photo Studio（保留来源网址）';
    btn.onmouseenter = () => clearTimeout(hideT);
    btn.onmouseleave = () => { hideT = setTimeout(() => { btn.style.display = 'none'; }, 180); };
    btn.onclick = async e => {
      e.preventDefault(); e.stopPropagation();
      if (!curImg) return;
      const src = bestImgSrc(curImg);
      if (!src || src.startsWith('data:image/svg')) return;
      btn.textContent = '保存中…';
      try {
        const d = await sendCollect({ imageUrl: src, sourceUrl: location.href, title: document.title });
        showToast(`已保存至 Photo Studio（${d.vault}）`);
        btn.textContent = '✓ 已收';
        setTimeout(() => { btn.textContent = '＋ 收图'; }, 1200);
      } catch (err) {
        showToast(err.message, true);
        btn.textContent = '＋ 收图';
      }
    };
    document.documentElement.appendChild(btn);
    return btn;
  }

  document.addEventListener('mouseover', e => {
    if (batchOn) return;
    const img = e.target.closest?.('img');
    if (!img) return;
    const r = img.getBoundingClientRect();
    if (r.width < 150 || r.height < 150) return;
    clearTimeout(hideT);
    curImg = img;
    const b = ensureBtn();
    b.style.left = (window.scrollX + r.left + 8) + 'px';
    b.style.top = (window.scrollY + r.top + 8) + 'px';
    b.style.display = 'block';
  }, true);

  document.addEventListener('mouseout', e => {
    if (e.target === curImg) hideT = setTimeout(() => { if (btn) btn.style.display = 'none'; }, 200);
  }, true);

  /* ==================== 2. 拖到窗口边缘滑出投放面板 ==================== */
  let dock = null, dragUrl = '', dockHideT = null;
  function hideDock() { if (dock) dock.classList.remove('open'); }
  function openDock() {
    clearTimeout(dockHideT);
    if (!dock) {
      dock = document.createElement('div');
      dock.className = 'ps-edge-dock';
      document.documentElement.appendChild(dock);
    }
    chrome.runtime.sendMessage({ type: 'ps-folders' }, res => {
      const folders = res?.folders || [];
      const vName = res?.vaultName || 'Photo Studio';
      dock.innerHTML = `<div class="ps-edge-head"><span>✦ 保存图片到 ${vName}</span></div>
        <div class="ps-edge-main" data-folder="">保存到 Photo Studio</div>
        ${folders.length ? `<div class="ps-edge-sub">最近使用的文件夹</div>` + folders.map(f => `<div class="ps-edge-folder" data-folder="${f.replace(/"/g, '&quot;')}">📁 ${f}</div>`).join('') : ''}`;
      dock.querySelectorAll('[data-folder]').forEach(zone => {
        zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('over'); });
        zone.addEventListener('dragleave', () => zone.classList.remove('over'));
        zone.addEventListener('drop', async e => {
          e.preventDefault(); e.stopPropagation();
          zone.classList.remove('over');
          const url = dragUrl || e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain') || '';
          const folder = zone.dataset.folder || '';
          hideDock();
          if (!url || !/^https?:\/\//i.test(url)) return showToast('未检测到有效图片链接', true);
          try {
            const d = await sendCollect({ imageUrl: url, folder, sourceUrl: location.href, title: document.title });
            showToast(folder ? `已保存至「${d.vault} / ${folder}」` : `已保存至「${d.vault}」`);
          } catch (err) { showToast(err.message, true); }
        });
      });
      dock.classList.add('open');
    });
  }

  document.addEventListener('dragstart', e => {
    const img = e.target.closest?.('img') || (e.target.tagName === 'IMG' ? e.target : null);
    if (!img) return;
    const src = bestImgSrc(img);
    if (!src || src.startsWith('data:image/svg')) return;
    dragUrl = src;
    openDock();
  }, true);

  document.addEventListener('dragend', () => {
    dragUrl = '';
    dockHideT = setTimeout(hideDock, 260);
  }, true);

  /* ==================== 3. 网页区域截图（Ctrl+A） ==================== */
  let capActive = false;
  function startRegionCapture() {
    if (capActive) return;
    capActive = true;
    const mask = document.createElement('div');
    mask.className = 'ps-cap-mask';
    const box = document.createElement('div');
    box.className = 'ps-cap-box'; box.style.display = 'none';
    const dim = document.createElement('div');
    dim.className = 'ps-cap-dim'; dim.style.display = 'none';
    const bar = document.createElement('div');
    bar.className = 'ps-cap-bar'; bar.style.display = 'none';
    bar.innerHTML = `<button data-a="cancel">取消</button><button data-a="save" class="primary">保存到 Photo Studio</button>`;
    document.documentElement.append(mask, box, dim, bar);

    let sx = 0, sy = 0, dragging = false, rect = null;
    const cleanup = () => {
      capActive = false;
      mask.remove(); box.remove(); dim.remove(); bar.remove();
      window.removeEventListener('keydown', onKey, true);
    };
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); cleanup(); }
      if (e.key === 'Enter' && rect && rect.w > 8 && rect.h > 8) { e.preventDefault(); commit(); }
    };
    window.addEventListener('keydown', onKey, true);

    mask.addEventListener('mousedown', e => {
      dragging = true; sx = e.clientX; sy = e.clientY;
      bar.style.display = 'none';
      mask.style.background = 'transparent';
      box.style.display = 'block'; dim.style.display = 'block';
    });
    mask.addEventListener('mousemove', e => {
      if (!dragging) return;
      const x = Math.min(sx, e.clientX), y = Math.min(sy, e.clientY);
      const w = Math.abs(e.clientX - sx), h = Math.abs(e.clientY - sy);
      rect = { x, y, w, h };
      box.style.left = x + 'px'; box.style.top = y + 'px'; box.style.width = w + 'px'; box.style.height = h + 'px';
      dim.textContent = `${Math.round(w)} × ${Math.round(h)}`;
      dim.style.left = Math.max(8, x) + 'px'; dim.style.top = Math.max(8, y - 24) + 'px';
    });
    mask.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      if (!rect || rect.w < 8 || rect.h < 8) { cleanup(); return; }
      bar.style.display = 'flex';
      bar.style.left = Math.min(window.innerWidth - 220, Math.max(8, rect.x + rect.w - 200)) + 'px';
      bar.style.top = (rect.y + rect.h + 52 > window.innerHeight ? Math.max(8, rect.y - 44) : rect.y + rect.h + 8) + 'px';
    });

    async function commit() {
      if (!rect) return cleanup();
      const r = { ...rect };
      mask.style.display = 'none'; box.style.display = 'none'; dim.style.display = 'none'; bar.style.display = 'none';
      await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
      chrome.runtime.sendMessage({ type: 'ps-capture-tab' }, async cap => {
        cleanup();
        if (!cap?.ok) return showToast(cap?.error || '网页截图失败', true);
        const img = new Image();
        img.src = cap.dataUrl;
        await new Promise(res => { img.onload = res; });
        const dpr = img.naturalWidth / window.innerWidth;
        const cw = Math.max(1, Math.round(r.w * dpr)), ch = Math.max(1, Math.round(r.h * dpr));
        const c = document.createElement('canvas');
        c.width = cw; c.height = ch;
        c.getContext('2d').drawImage(img, Math.round(r.x * dpr), Math.round(r.y * dpr), cw, ch, 0, 0, cw, ch);
        try {
          const d = await sendCollect({ dataUrl: c.toDataURL('image/png'), sourceUrl: location.href, title: document.title });
          showToast(`区域截图已保存至「${d.vault}」`);
        } catch (err) { showToast(err.message, true); }
      });
    }
    bar.querySelector('[data-a="cancel"]').onclick = cleanup;
    bar.querySelector('[data-a="save"]').onclick = commit;
  }

  document.addEventListener('keydown', e => {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      startRegionCapture();
    }
  }, true);

  /* ==================== 4. 多选 / 整板批量采集模式 ==================== */
  let batchOn = false, batchBar = null, picked = new Set();
  function toggleBatchMode() {
    batchOn = !batchOn;
    if (!batchOn) {
      picked.forEach(img => img.classList.remove('ps-picked'));
      picked.clear();
      batchBar?.remove(); batchBar = null;
      return;
    }
    if (btn) btn.style.display = 'none';
    batchBar = document.createElement('div');
    batchBar.className = 'ps-batch-bar';
    batchBar.innerHTML = `<span id="psBatchCnt">点击页面图片勾选（已选 0 张）</span>
      <button data-a="all">全选大图（整板）</button>
      <button data-a="save" class="primary">批量保存到 Photo Studio</button>
      <button data-a="exit">退出</button>`;
    document.documentElement.appendChild(batchBar);
    const syncCnt = () => {
      const el = batchBar?.querySelector('#psBatchCnt');
      if (el) el.textContent = `已选 ${picked.size} 张图片`;
    };
    batchBar.querySelector('[data-a="all"]').onclick = () => {
      document.querySelectorAll('img').forEach(img => {
        const r = img.getBoundingClientRect();
        if (r.width >= 150 && r.height >= 150 && bestImgSrc(img)) {
          picked.add(img); img.classList.add('ps-picked');
        }
      });
      syncCnt();
    };
    batchBar.querySelector('[data-a="save"]').onclick = async () => {
      const urls = [...new Set([...picked].map(bestImgSrc).filter(u => /^https?:\/\//i.test(u)))];
      if (!urls.length) return showToast('请先点击图片或点「全选大图」', true);
      const saveBtn = batchBar.querySelector('[data-a="save"]');
      saveBtn.textContent = `保存中 (${urls.length})…`;
      try {
        const d = await sendCollectBatch({
          sourceUrl: location.href,
          items: urls.map(imageUrl => ({ imageUrl, sourceUrl: location.href, title: document.title }))
        });
        showToast(`已批量保存 ${d.count} 张到「${d.vault}」`);
        toggleBatchMode();
      } catch (err) {
        showToast(err.message, true);
        saveBtn.textContent = '批量保存到 Photo Studio';
      }
    };
    batchBar.querySelector('[data-a="exit"]').onclick = toggleBatchMode;
  }

  document.addEventListener('click', e => {
    if (!batchOn || e.target.closest?.('.ps-batch-bar')) return;
    const img = e.target.closest?.('img');
    if (!img) return;
    e.preventDefault(); e.stopPropagation();
    if (picked.has(img)) { picked.delete(img); img.classList.remove('ps-picked'); }
    else { picked.add(img); img.classList.add('ps-picked'); }
    const el = batchBar?.querySelector('#psBatchCnt');
    if (el) el.textContent = `已选 ${picked.size} 张图片`;
  }, true);

  /* ==================== 5. 站点增强：X / 小红书整帖保存按钮 ==================== */
  function injectPostButtons() {
    const host = location.hostname;
    if (host.includes('x.com') || host.includes('twitter.com')) {
      document.querySelectorAll('article[data-testid="tweet"]:not([data-ps-inj])').forEach(art => {
        art.dataset.psInj = '1';
        const bar = art.querySelector('[role="group"]');
        const imgs = [...art.querySelectorAll('img[src*="pbs.twimg.com/media"]')];
        if (!bar || !imgs.length) return;
        const b = document.createElement('button');
        b.className = 'ps-post-btn';
        b.textContent = '✦ 收至 Photo Studio';
        b.onclick = async e => {
          e.preventDefault(); e.stopPropagation();
          const text = art.querySelector('[data-testid="tweetText"]')?.innerText?.trim() || '';
          const link = art.querySelector('a[href*="/status/"]')?.href || location.href;
          const items = imgs.map(im => ({
            imageUrl: im.src.replace(/name=\w+/, 'name=orig'),
            sourceUrl: link,
            note: text ? `X 帖子：${text.slice(0, 300)}` : document.title
          }));
          b.textContent = '保存中…';
          try {
            const d = await sendCollectBatch({ sourceUrl: link, items });
            showToast(`已保存整帖（${d.count} 张原图 + 正文）至「${d.vault}」`);
            b.textContent = '✓ 已保存';
          } catch (err) { showToast(err.message, true); b.textContent = '✦ 收至 Photo Studio'; }
        };
        bar.appendChild(b);
      });
    } else if (host.includes('xiaohongshu.com')) {
      document.querySelectorAll('.note-detail-mask .interact-container:not([data-ps-inj]), #noteContainer .interact-container:not([data-ps-inj])').forEach(bar => {
        bar.dataset.psInj = '1';
        const b = document.createElement('button');
        b.className = 'ps-post-btn';
        b.textContent = '✦ 收整篇笔记';
        b.onclick = async e => {
          e.preventDefault(); e.stopPropagation();
          const root = bar.closest('.note-detail-mask, #noteContainer') || document;
          const title = root.querySelector('#detail-title, .title')?.innerText?.trim() || document.title;
          const desc = root.querySelector('#detail-desc, .desc')?.innerText?.trim() || '';
          const urls = [...new Set([...root.querySelectorAll('img')].map(bestImgSrc).filter(u => /^https?:\/\//i.test(u) && !u.includes('avatar')))];
          if (!urls.length) return showToast('未找到笔记原图', true);
          b.textContent = '保存中…';
          try {
            const d = await sendCollectBatch({
              sourceUrl: location.href,
              items: urls.map(imageUrl => ({ imageUrl, sourceUrl: location.href, note: `${title}\n${desc}`.trim().slice(0, 400) }))
            });
            showToast(`已保存小红书笔记（${d.count} 张图）至「${d.vault}」`);
            b.textContent = '✓ 已保存';
          } catch (err) { showToast(err.message, true); b.textContent = '✦ 收整篇笔记'; }
        };
        bar.appendChild(b);
      });
    }
  }
  const mo = new MutationObserver(() => injectPostButtons());
  mo.observe(document.documentElement, { childList: true, subtree: true });
  injectPostButtons();

  chrome.runtime.onMessage.addListener(msg => {
    if (msg.type === 'ps-toast') showToast(msg.text, msg.error);
    if (msg.type === 'ps-start-region') startRegionCapture();
    if (msg.type === 'ps-toggle-batch') toggleBatchMode();
  });
})();
