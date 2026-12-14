'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { _electron: electron } = require('C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

(async () => {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-e2e-'));
  const testPort = 41599;
  const app = await electron.launch({
    executablePath: require(path.join(__dirname, '..', 'node_modules', 'electron')),
    args: [path.join(__dirname, '..'), `--user-data-dir=${tmpData}`, '--disable-gpu'],
    env: { ...process.env, PHOTO_STUDIO_TEST: '1', PHOTO_STUDIO_PORT: String(testPort) }
  });
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForSelector('.jitem', { timeout: 25000 });

    // 若上次停留在鞋型库，先切回迪士尼库
    if ((await page.locator('#vaultName').innerText()).trim() !== '迪士尼角色素材') {
      await page.click('#vaultSwitchBtn');
      await page.waitForSelector('#vaultMenu:not([hidden])');
      await page.locator('#vaultMenu .vm-item', { hasText: '迪士尼角色素材' }).click();
      await page.waitForTimeout(800);
    }
    // 1. 验证迪士尼库 + v1.2 Sooty 色谱面板 + AI 一句话搜索
    const disneyCount = parseInt((await page.locator('#count').innerText()).replace(/,/g, ''), 10);
    assert(disneyCount > 4000, `expected >4000 disney assets, got ${disneyCount}`);
    await page.locator('.jitem').first().click();
    await page.waitForSelector('#inspBody:not([hidden])');
    assert(await page.locator('#delBtn').isVisible(), 'disney delete should be visible');
    // 测试色谱弹窗：点选颜色后弹窗必须保持显示，点击外部空白处才退出
    await page.click('[data-pop="color"]');
    await page.waitForSelector('.c-matrix');
    assert.equal(await page.locator('.c-dot').count(), 12);
    assert.equal(await page.locator('.c-cell').count(), 52);
    await page.locator('.c-dot').first().click();
    await page.waitForTimeout(100);
    assert(await page.locator('#popover').isVisible(), 'color popover should stay open after clicking swatch');
    await page.locator('#pClr').click();
    await page.waitForTimeout(100);
    assert(await page.locator('#popover').isVisible(), 'color popover should stay open after clear');
    await page.screenshot({ path: path.join(__dirname, '..', 'shot-v12-color.png') });
    // 点击弹窗外部（主画布）关闭
    await page.mouse.click(400, 500);
    await page.waitForTimeout(100);
    assert(await page.locator('#popover').isHidden(), 'popover should close when clicking outside');

    // 测试内置 MCP HTTP 端点
    const mcpCall = async (method, params) => {
      const r = await fetch(`http://127.0.0.1:${testPort}/mcp`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
      });
      assert(r.ok, 'mcp http ok');
      return r.json();
    };
    const initRes = await mcpCall('initialize', {});
    assert.equal(initRes.result.serverInfo.name, 'photo-studio');
    const toolsRes = await mcpCall('tools/list', {});
    assert.equal(toolsRes.result.tools.length, 6);
    const vaultsRes = await mcpCall('tools/call', { name: 'list_vaults', arguments: {} });
    const vaults = JSON.parse(vaultsRes.result.content[0].text);
    assert(vaults.length >= 2, 'mcp list_vaults >= 2');
    const searchRes = await mcpCall('tools/call', { name: 'search_assets', arguments: { vault: 'disney', category: '草莓熊', code: 'BG', limit: 5 } });
    const found = JSON.parse(searchRes.result.content[0].text);
    assert(found.total > 0 && found.items.length > 0 && found.items[0].absPath, 'mcp search_assets ok');

    // v2.0 & v2.1：测试插件 /v1/vaults + /v1/folders、Ctrl+J 快跳、Ctrl+K 无损工具箱（含拼贴/裁剪）、默认 Ctrl+A 截图热键、情绪板
    const extVaults = await (await fetch(`http://127.0.0.1:${testPort}/v1/vaults`)).json();
    assert(Array.isArray(extVaults) && extVaults.length >= 2, 'extension /v1/vaults ok');
    const extFolders = await (await fetch(`http://127.0.0.1:${testPort}/v1/folders`)).json();
    assert(Array.isArray(extFolders.folders) && extFolders.folders.length > 0, 'extension /v1/folders ok');
    const sc = await page.evaluate(() => window.studio.getShortcut());
    assert.equal(sc, 'CommandOrControl+A', `expected Ctrl+A default shortcut, got ${sc}`);
    await page.keyboard.press('Control+j');
    await page.waitForSelector('#quickJumpDialog[open]');
    await page.fill('#qjInput', 'cmx');
    await page.waitForTimeout(100);
    assert((await page.locator('#qjList').innerText()).includes('草莓熊'), 'Ctrl+J pinyin jump ok');
    await page.keyboard.press('Escape');
    await page.locator('.jitem .jcheck').nth(0).click();
    await page.locator('.jitem .jcheck').nth(1).click();
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#quickJumpDialog[open]');
    const cmdText = await page.locator('#qjList').innerText();
    for (const k of ['压缩图像', '转换图片', '调整图片大小', '裁剪、旋转和翻转', '拼贴 Collage']) {
      assert(cmdText.includes(k), `Ctrl+K missing tool: ${k}`);
    }
    // 打开拼贴 Collage 弹窗验证画布渲染
    await page.locator('#qjList .qj-item', { hasText: '拼贴 Collage' }).click();
    await page.waitForSelector('#mediaToolDialog[open]');
    await page.waitForTimeout(350);
    const colW = await page.evaluate(() => document.getElementById('colCanvas')?.width || 0);
    assert(colW > 400, `expected collage canvas width > 400, got ${colW}`);
    await page.click('#mtClose');
    // 打开裁剪、旋转和翻转弹窗验证裁剪框
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#quickJumpDialog[open]');
    await page.locator('#qjList .qj-item', { hasText: '裁剪、旋转和翻转' }).click();
    await page.waitForSelector('#mediaToolDialog[open]');
    assert(await page.locator('#cropRect').isVisible(), 'crop rect visible');
    await page.click('#mtClose');
    // v2.2：情绪板 CleanShot 批注工具栏（四边停靠）+ Adobe AI 图层快捷键 + 2x 离屏合成
    await page.keyboard.press('b');
    await page.waitForSelector('#moodboard:not([hidden])');
    assert.equal(await page.locator('.mb-item').count(), 2, 'moodboard 2 items ok');
    assert.equal(await page.getAttribute('#csToolbar', 'data-dock'), 'bottom', 'default dock bottom');
    for (const pos of ['top', 'left', 'right', 'bottom']) {
      await page.click('#csDockBtn');
      await page.locator(`#csDockPop [data-dock-pos="${pos}"]`).click();
      assert.equal(await page.getAttribute('#csToolbar', 'data-dock'), pos, `dock ${pos} ok`);
    }
    // Adobe AI 图层层级快捷键（Ctrl+] 上移一层 / Ctrl+[ 下移一层）
    const beforeOrder = await page.evaluate(() => window.MoodboardAnnotate.getState().nodeOrder);
    await page.keyboard.press('Control+BracketRight');
    const afterFwd = await page.evaluate(() => window.MoodboardAnnotate.getState().nodeOrder);
    assert.equal(afterFwd[1], beforeOrder[0], 'Ctrl+] brought layer 0 forward to top');
    await page.keyboard.press('Control+BracketLeft');
    const afterBwd = await page.evaluate(() => window.MoodboardAnnotate.getState().nodeOrder);
    assert.equal(afterBwd[0], beforeOrder[0], 'Ctrl+[ sent layer back to bottom');
    // 快捷键自定义弹窗
    await page.click('#mbShortcutsBtn');
    await page.waitForSelector('#mbShortcutDialog[open]');
    assert((await page.locator('#mbShortcutList').innerText()).includes('Ctrl+]'), 'Adobe AI shortcut listed');
    await page.click('#mbScClose');
    // 实测文字工具 T：点击画布打字（含快捷键字母 a/r/c）不会误触快捷键
    await page.click('#csToolbar [data-tool="text"]');
    const cvBox = await page.locator('#mbCanvas').boundingBox();
    await page.mouse.click(cvBox.x + 120, cvBox.y + 320);
    await page.waitForSelector('.mb-inline-text');
    await page.keyboard.type('arc测试文字');
    assert.equal(await page.evaluate(() => window.MoodboardAnnotate.getState().tool), 'text', 'typing inside text box must not switch tool');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(80);
    assert.equal(await page.locator('.mb-inline-text').count(), 0, 'text committed on Enter');

    // 实测裁剪工具 C：框选裁剪区弹出浮动操作条并可取消
    await page.click('#csToolbar [data-tool="crop"]');
    await page.mouse.move(cvBox.x + 80, cvBox.y + 80);
    await page.mouse.down();
    await page.mouse.move(cvBox.x + 260, cvBox.y + 220);
    await page.mouse.up();
    await page.waitForSelector('#mbCropBar');
    assert(await page.locator('#mbCropBar [data-ca="export"]').isVisible(), 'crop action bar visible');
    await page.click('#mbCropBar [data-ca="cancel"]');
    assert.equal(await page.locator('#mbCropBar').count(), 0, 'crop cancelled cleanly');

    // 实测箭头弯曲：在图片上方绘制箭头并拖动蓝色中点拉弯
    await page.click('#csToolbar [data-tool="arrow"]');
    await page.mouse.move(cvBox.x + 90, cvBox.y + 120);
    await page.mouse.down();
    await page.mouse.move(cvBox.x + 230, cvBox.y + 120);
    await page.mouse.up();
    // 直接拖箭头中点 (160, 120) -> (160, 70)
    await page.mouse.move(cvBox.x + 160, cvBox.y + 120);
    await page.mouse.down();
    await page.mouse.move(cvBox.x + 160, cvBox.y + 70);
    await page.mouse.up();
    await page.click('#csToolbar [data-tool="select"]');

    // CleanShot 批注绘制 + 截图留证 + Ctrl+Z 撤销 + 2x 合成导出
    await page.evaluate(() => {
      window.MoodboardAnnotate.addTestShape({ type: 'counter', x: 320, y: 112, num: 1 });
      window.MoodboardAnnotate.addTestShape({ type: 'pixelate', x1: 60, y1: 180, x2: 150, y2: 240 });
    });
    await page.waitForTimeout(180);
    await page.screenshot({ path: path.join(__dirname, '..', 'shot-v22-moodboard.png') });
    const dataUrl = await page.evaluate(() => window.MoodboardAnnotate.renderCompositeDataUrl(2));
    assert(dataUrl && dataUrl.startsWith('data:image/png;base64,') && dataUrl.length > 5000, '2x composite PNG ok');
    // v2.2.2：验证去背景按钮存在 & Ctrl+V 粘贴图片进画布（先用 Ctrl+C 复制画布合成图再 Ctrl+V 粘贴）
    assert(await page.locator('#csRembgBtn').isVisible(), 'csRembgBtn visible');
    const beforePasteCnt = await page.evaluate(() => window.MoodboardAnnotate.getState().count);
    await page.keyboard.press('Control+c');
    await page.waitForTimeout(350);
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => window.MoodboardAnnotate.getState().count), beforePasteCnt + 1, 'Ctrl+V pasted image layer into moodboard');

    // v2.3：验证情绪画布右侧 Lovart AI 改图侧栏（Antigravity / Codex 切换、@图层上下文、生成图落画布）
    await page.click('#mbAgentToggle');
    await page.waitForSelector('#mbAgentPane:not([hidden])');
    await page.waitForTimeout(250);
    assert((await page.locator('#agLayerChips').innerText()).includes('@L'), 'Lovart @layer context chip auto-populated');
    await page.screenshot({ path: path.join(__dirname, '..', 'shot-v23-lovart.png') });
    const beforeGenCnt = await page.evaluate(() => window.MoodboardAnnotate.getState().count);
    await page.evaluate(() => {
      const firstImg = window.MoodboardAnnotate.getImageLayers(false)[0];
      window.MoodboardAnnotate.addGeneratedImage({ url: firstImg.thumbUrl, name: 'AI_v1.png' });
    });
    assert.equal(await page.evaluate(() => window.MoodboardAnnotate.getState().count), beforeGenCnt + 1, 'AI generated image dropped onto canvas');
    await page.click('#mbAgentToggle');
    assert(await page.locator('#mbAgentPane').isHidden(), 'agent pane collapses cleanly');

    // v2.3.1：测试 Alt+滚轮缩放画布 + 缩小为缩略浮窗并展开
    await page.keyboard.down('Alt');
    await page.mouse.move(cvBox.x + 200, cvBox.y + 200);
    await page.mouse.wheel(0, -120);
    await page.keyboard.up('Alt');
    assert((await page.evaluate(() => window.MoodboardAnnotate.getState().zoom)) > 1, 'Alt+Wheel zooms canvas in');
    await page.click('#mbZoomReset');
    assert.equal(await page.evaluate(() => window.MoodboardAnnotate.getState().zoom), 1, 'zoom resets to 100%');
    await page.click('#mbMinBtn');
    await page.waitForSelector('#mbMiniDock:not([hidden])');
    assert(await page.locator('#moodboard').isHidden(), 'moodboard minimized to mini dock');
    await page.click('#mbMiniExpand');
    await page.waitForSelector('#moodboard:not([hidden])');
    assert(await page.locator('#mbMiniDock').isHidden(), 'moodboard restored from mini dock');

    const cntBeforeUndo = await page.evaluate(() => window.MoodboardAnnotate.getState().count);
    await page.keyboard.press('Control+z');
    assert.equal(await page.evaluate(() => window.MoodboardAnnotate.getState().count), cntBeforeUndo - 1, 'Ctrl+Z undo ok');
    await page.keyboard.press('Escape');
    assert(await page.locator('#moodboard').isHidden());
    await page.click('#selNone');
    // 测试 AI 一句话描述搜索
    await page.click('#aiSearchBtn');
    await page.fill('#search', '粉色可爱的草莓熊');
    await page.waitForTimeout(300);
    const aiCnt = parseInt((await page.locator('#count').innerText()).replace(/,/g, ''), 10);
    assert(aiCnt > 0 && aiCnt < disneyCount, `AI search should narrow results, got ${aiCnt}`);
    await page.screenshot({ path: path.join(__dirname, '..', 'shot-v12-ai.png') });
    await page.click('#clearQ');
    await page.click('#aiSearchBtn');
    await page.screenshot({ path: path.join(__dirname, '..', 'shot-disney.png') });

    // 2. 打开 Obsidian 式库切换器并截图
    await page.click('#vaultSwitchBtn');
    await page.waitForSelector('#vaultMenu:not([hidden])');
    await page.screenshot({ path: path.join(__dirname, '..', 'shot-switcher.png') });

    // 3. 切换到鞋型分类库
    await page.locator('#vaultMenu .vm-item', { hasText: '鞋型分类' }).click();
    await page.waitForTimeout(800);
    await page.waitForSelector('.jitem', { timeout: 15000 });
    const shoeCount = parseInt((await page.locator('#count').innerText()).replace(/,/g, ''), 10);
    assert(shoeCount > 500, `expected >500 shoe assets, got ${shoeCount}`);

    // 验证 32 个小分类顺序（首项 02乐福鞋，第32项 IP）
    const catTexts = await page.locator('#sideBody details.ssec').nth(2).locator('.stag > span:not(.av)').allInnerTexts();
    assert.equal(catTexts[0], '02乐福鞋', `first shoe category mismatch: ${catTexts[0]}`);
    assert.equal(catTexts[31], 'IP', `32nd shoe category mismatch: ${catTexts[31]}`);

    // 单击鞋图：验证快捷标注区可见、删除按钮默认隐藏
    await page.locator('.jitem').first().click();
    await page.waitForSelector('#inspBody:not([hidden])');
    assert(await page.locator('#quickBlock').isVisible(), 'shoe quick-tag block should be visible');
    assert(await page.locator('#delBtn').isHidden(), 'shoe delete should be hidden by default');
    await page.screenshot({ path: path.join(__dirname, '..', 'shot-shoes.png') });

    // 双击打开居中灯箱
    await page.locator('.jitem').first().dblclick();
    await page.waitForSelector('#lightbox:not([hidden])');
    await page.waitForTimeout(220);
    await page.keyboard.press('Escape');
    assert(await page.locator('#lightbox').isHidden());

    // v1.1：验证默认无边框 + 等宽瀑布流 (Alt+2) + 规整方格 (Alt+3) + 并排对比 (V)
    assert(await page.evaluate(() => document.body.classList.contains('bg-none')), 'borderless should be default');
    await page.keyboard.press('Alt+2');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(__dirname, '..', 'shot-v11-waterfall.png') });
    await page.keyboard.press('Alt+3');
    await page.waitForSelector('.sqitem');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(__dirname, '..', 'shot-v11-square.png') });
    await page.keyboard.press('Alt+1');
    await page.waitForSelector('.jitem');
    // 多选 3 张按 V 进入并排对比
    await page.locator('.jitem .jcheck').nth(0).click();
    await page.locator('.jitem .jcheck').nth(1).click();
    await page.locator('.jitem .jcheck').nth(2).click();
    await page.keyboard.press('v');
    await page.waitForSelector('#compare:not([hidden])');
    await page.waitForTimeout(220);
    assert.equal(await page.locator('.cmp-pane').count(), 3);
    await page.screenshot({ path: path.join(__dirname, '..', 'shot-v11-compare.png') });
    await page.keyboard.press('Escape');
    assert(await page.locator('#compare').isHidden());

    assert.deepEqual(errors, [], 'page errors: ' + errors.join('; '));
    console.log(`PASS Photo Studio v2.3 E2E: Disney=${disneyCount}, Shoes=${shoeCount}, CleanShot & Lovart AI Agent ok, 0 errors`);
  } finally {
    await app.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
