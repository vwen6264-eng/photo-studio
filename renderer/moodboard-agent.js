'use strict';
/* Photo Studio v2.3 — 情绪板右侧 Lovart 式 AI 改图侧栏（Antigravity ACP / Codex CLI） */
(function () {
  const $ = id => document.getElementById(id);
  const esc = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let paneOpen = false;
  let viewState = null;
  let pinnedLayerUids = null; // null = 跟随画布当前选中图层；Array = 用户手动指定的图层列表
  let markupTouched = false;
  let initialized = false;

  function toast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function activeLayersForSend() {
    if (!window.MoodboardAnnotate) return [];
    const all = window.MoodboardAnnotate.getImageLayers(false);
    if (Array.isArray(pinnedLayerUids)) {
      return all.filter(l => pinnedLayerUids.includes(l.uid));
    }
    const sel = window.MoodboardAnnotate.getImageLayers(true);
    return sel.length ? sel : all.slice(0, 1);
  }

  function renderLayerChips() {
    const box = $('agLayerChips');
    if (!box || !window.MoodboardAnnotate) return;
    const list = activeLayersForSend();
    box.replaceChildren();
    if (!list.length) {
      box.innerHTML = '<span class="muted" style="font-size:11px">点选画布图片自动附加 @图层</span>';
    } else {
      for (const l of list) {
        const chip = document.createElement('span');
        chip.className = 'ag-lchip';
        chip.title = l.name;
        chip.innerHTML = `${l.thumbUrl ? `<img src="${esc(l.thumbUrl)}" alt="">` : ''}<span>${esc(l.label)} ${esc(l.name.slice(0, 12))}</span><button type="button" title="从本轮移除">✕</button>`;
        chip.querySelector('button').onclick = () => {
          const cur = activeLayersForSend().map(x => x.uid).filter(u => u !== l.uid);
          pinnedLayerUids = cur;
          renderLayerChips();
        };
        box.append(chip);
      }
    }
    if (!markupTouched && $('agWithMarkup')) {
      $('agWithMarkup').checked = window.MoodboardAnnotate.hasAnnotations();
    }
  }

  function renderView(v) {
    if (!v) return;
    viewState = v;

    // 1. 顶部执行器切换 & 状态
    document.querySelectorAll('.ag-be').forEach(b => {
      b.classList.toggle('on', b.dataset.be === v.backend);
      b.disabled = v.busy || v.settingBusy;
    });
    const stEl = $('agStatus');
    stEl.className = 'ag-status ' + (v.status || 'idle');
    const stMap = { idle: '未连接', connecting: '连接中…', ready: '已连接', disconnected: '已断开', error: '连接失败' };
    stEl.querySelector('span').textContent = v.connectionError ? '连接失败' : (stMap[v.status] || v.status);
    stEl.title = v.connectionError || v.connectionWarning || '';

    // 2. 会话列表
    const sSel = $('agSessionSel');
    sSel.innerHTML = (v.sessions || []).map(s => `<option value="${esc(s.id)}"${s.id === v.session?.id ? ' selected' : ''}>[${s.backend === 'codex' ? 'Codex' : 'AGY'}] ${esc(s.title)}</option>`).join('');
    sSel.disabled = v.busy || v.settingBusy;

    // 3. 消息流
    const msgBox = $('agMessages');
    const msgs = v.session?.messages || [];
    if (!msgs.length) {
      msgBox.innerHTML = `<div class="ag-empty">
        <strong>✨ Lovart 式画布改图助手</strong><br>
        1. 在左侧画布点选图片（自动绑定 <code>@L1</code>）<br>
        2. 可用底部 CleanShot 红圈 / 箭头标出要改的部位<br>
        3. 输入改图需求，生成的新图将<strong>自动落入画布</strong>
        ${v.connectionError ? `<div style="color:#ef4444;margin-top:8px">${esc(v.connectionError)}</div>` : ''}
      </div>`;
    } else {
      const atBottom = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight < 60;
      msgBox.replaceChildren();
      for (const m of msgs) {
        const wrap = document.createElement('div');
        wrap.className = 'ag-msg ' + m.role;
        if (m.attachments?.length) {
          const atts = document.createElement('div');
          atts.className = 'ag-msg-atts';
          atts.innerHTML = m.attachments.map(a => `<span class="ag-att-tag">${esc(a.label || '')} ${esc(a.name)}</span>`).join('');
          wrap.append(atts);
        }
        if (m.text || m.role === 'assistant') {
          const b = document.createElement('div');
          b.className = 'ag-bubble';
          b.textContent = m.text || (v.busy && m === msgs.at(-1) ? '正在思考与改图…' : '');
          wrap.append(b);
        }
        if (m.images?.length) {
          const g = document.createElement('div');
          g.className = 'ag-gen-grid';
          for (const img of m.images) {
            const card = document.createElement('div');
            card.className = 'ag-gen-card';
            card.innerHTML = `<img src="${esc(img.url)}" alt="${esc(img.name)}"><div class="ag-gen-acts"><button type="button" data-a="canvas">放到画布</button><button type="button" data-a="vault">存回素材库</button></div>`;
            card.querySelector('[data-a="canvas"]').onclick = () => {
              window.MoodboardAnnotate?.addGeneratedImage(img);
              toast('已添加到情绪画布');
            };
            card.querySelector('[data-a="vault"]').onclick = async () => {
              try {
                const r = await window.studio.agentSaveOutputToVault('', img.localPath, '');
                toast(`已存回「${r.vaultName}」：${r.name}`);
              } catch (e) { toast('存入失败：' + e.message); }
            };
            g.append(card);
          }
          wrap.append(g);
        }
        msgBox.append(wrap);
      }
      if (atBottom) msgBox.scrollTop = msgBox.scrollHeight;
    }

    // 4. 执行过程折叠条
    const evs = v.events || [];
    $('agEventsBox').hidden = !evs.length;
    $('agEventsCnt').textContent = String(evs.length);
    $('agEventsList').innerHTML = evs.slice(-15).map(e => `<div class="ag-ev-row"><span>${esc(e.text || e.type)}</span><em>${esc(e.status || '')}</em></div>`).join('');

    // 5. 审批卡片
    const apBox = $('agApprovals');
    const aps = v.approvals || [];
    apBox.hidden = !aps.length;
    apBox.replaceChildren();
    for (const a of aps) {
      const card = document.createElement('div');
      card.className = 'ag-appr-card';
      const desc = a.params?.toolCall?.title || a.params?.command || a.method || '执行器请求操作权限';
      card.innerHTML = `<div><strong>需确认操作：</strong>${esc(desc)}</div>
        <div class="ag-appr-btns">
          <button type="button" class="primary" data-d="accept">允许本次</button>
          <button type="button" data-d="decline">拒绝</button>
        </div>`;
      card.querySelectorAll('[data-d]').forEach(btn => btn.onclick = () => {
        window.studio.agentAnswer(a.id, { decision: btn.dataset.d }).catch(e => toast(e.message));
      });
      apBox.append(card);
    }

    // 6. 模型 / 思考强度 / 权限模式下拉
    const mSel = $('agModelSel');
    const models = v.models || [];
    mSel.innerHTML = models.length
      ? models.map(m => `<option value="${esc(m.id)}"${m.id === v.model ? ' selected' : ''}>${esc(m.displayName || m.id)}</option>`).join('')
      : '<option value="">默认模型</option>';
    mSel.disabled = v.busy || v.settingBusy || !models.length;

    const eSel = $('agEffortSel');
    const effs = v.reasoningOptions || [];
    eSel.hidden = !effs.length;
    eSel.innerHTML = effs.map(x => `<option value="${esc(x)}"${x === v.effort ? ' selected' : ''}>思考: ${esc(x)}</option>`).join('');
    eSel.disabled = v.busy || v.settingBusy;

    const pSel = $('agModeSel');
    const modes = v.modeOptions || [];
    pSel.innerHTML = modes.length
      ? modes.map(m => `<option value="${esc(m.value)}"${m.value === v.mode ? ' selected' : ''}>${esc(m.label)}</option>`).join('')
      : '<option value="">默认权限</option>';
    pSel.disabled = v.busy || v.settingBusy || !modes.length;

    $('agSendBtn').hidden = !!v.busy;
    $('agStopBtn').hidden = !v.busy;
  }

  async function sendPrompt() {
    const text = $('agInput').value.trim();
    const layers = activeLayersForSend();
    const withMarkup = $('agWithMarkup').checked;
    if (!text && !layers.length) return toast('请输入改图需求或先点选画布图片');
    let annotatedDataUrl = '';
    if (withMarkup && window.MoodboardAnnotate) {
      annotatedDataUrl = await window.MoodboardAnnotate.renderCompositeDataUrl(1.5) || '';
    }
    $('agInput').value = '';
    try {
      await window.studio.agentSend({
        text,
        layers: layers.map(l => ({ label: l.label, name: l.name, assetId: l.assetId, localPath: l.localPath, dataUrl: l.dataUrl })),
        annotatedDataUrl
      });
    } catch (e) {
      toast('发送失败：' + e.message);
    }
  }

  function bindOnce() {
    if (initialized) return;
    initialized = true;

    $('mbAgentToggle').onclick = async () => {
      paneOpen = !paneOpen;
      $('mbAgentPane').hidden = !paneOpen;
      $('mbAgentToggle').classList.toggle('on', paneOpen);
      document.body.classList.toggle('mb-agent-open', paneOpen);
      setTimeout(() => window.dispatchEvent(new Event('resize')), 30);
      if (paneOpen) {
        renderLayerChips();
        const v = await window.studio.agentView();
        renderView(v);
        if (v.status === 'idle' || v.status === 'disconnected') {
          window.studio.agentConnect().then(renderView).catch(() => {});
        }
      }
    };

    document.querySelectorAll('.ag-be').forEach(b => b.onclick = async () => {
      try {
        const v = await window.studio.agentConfigure('backend', b.dataset.be);
        renderView(v);
        window.studio.agentConnect().then(renderView).catch(() => {});
      } catch (e) { toast(e.message); }
    });
    $('agConnectBtn').onclick = () => {
      window.studio.agentConnect().then(renderView).catch(e => toast('连接失败：' + e.message));
    };
    $('agNewBtn').onclick = () => {
      window.studio.agentNewSession().then(renderView).catch(e => toast(e.message));
    };
    $('agSessionSel').onchange = e => {
      window.studio.agentSelectSession(e.target.value).then(renderView).catch(err => toast(err.message));
    };
    $('agDelSessBtn').onclick = () => {
      if (!viewState?.session?.id) return;
      window.studio.agentRemoveSession(viewState.session.id).then(renderView).catch(e => toast(e.message));
    };
    $('agCliBtn').onclick = async () => {
      const be = viewState?.backend || 'antigravity';
      const v = await window.studio.agentPickCli(be);
      if (v) { renderView(v); toast('已更新 CLI 路径，请点重连生效'); }
    };

    $('agModelSel').onchange = e => {
      window.studio.agentConfigure('model', e.target.value).then(renderView).catch(err => toast(err.message));
    };
    $('agEffortSel').onchange = e => {
      window.studio.agentConfigure('effort', e.target.value).then(renderView).catch(err => toast(err.message));
    };
    $('agModeSel').onchange = async e => {
      const val = e.target.value;
      const needsConfirm = !['default', 'plan', 'workspaceWrite', 'readOnly'].includes(val);
      if (needsConfirm && !confirm('开启自动接受编辑与命令模式？\n\n系统指令已严格限制模型只写入 AI 输出目录，禁止覆盖原图。确认开启？')) {
        return renderView(viewState);
      }
      window.studio.agentConfigure('mode', val, { confirmed: true }).then(renderView).catch(err => { toast(err.message); renderView(viewState); });
    };

    $('agPickAllLayers').onclick = () => {
      const all = window.MoodboardAnnotate?.getImageLayers(false) || [];
      pinnedLayerUids = all.map(l => l.uid);
      renderLayerChips();
    };
    $('agWithMarkup').onchange = () => { markupTouched = true; };
    document.querySelectorAll('.ag-presets button').forEach(b => b.onclick = () => {
      $('agInput').value = b.dataset.pre;
      $('agInput').focus();
    });

    $('agSendBtn').onclick = sendPrompt;
    $('agStopBtn').onclick = () => window.studio.agentStop().then(renderView).catch(e => toast(e.message));
    $('agInput').addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendPrompt(); }
    });

    window.MoodboardAnnotate?.onSelectionChange(() => {
      pinnedLayerUids = null;
      if (paneOpen) renderLayerChips();
    });
    window.studio?.onAgentState?.(v => renderView(v));
    window.studio?.onAgentGenerated?.(imgs => {
      if (!Array.isArray(imgs) || !imgs.length) return;
      for (const img of imgs) window.MoodboardAnnotate?.addGeneratedImage(img);
      toast(`AI 已生成 ${imgs.length} 张新图并自动加入情绪画布！`);
    });
  }

  document.addEventListener('DOMContentLoaded', bindOnce);
  if (document.readyState !== 'loading') bindOnce();
})();
