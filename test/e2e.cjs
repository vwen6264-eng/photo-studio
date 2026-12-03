'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { _electron: electron } = require('C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

(async () => {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-e2e-'));
  const app = await electron.launch({
    executablePath: require(path.join(__dirname, '..', 'node_modules', 'electron')),
    args: [path.join(__dirname, '..'), `--user-data-dir=${tmpData}`],
    env: { ...process.env, PHOTO_STUDIO_TEST: '1' }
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

    // 测试内置 MCP HTTP 端点（127.0.0.1:41590/mcp）
    const mcpCall = async (method, params) => {
      const r = await fetch('http://127.0.0.1:41590/mcp', {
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
    console.log(`PASS Photo Studio v1.1 E2E: Disney=${disneyCount}, Shoes=${shoeCount}, borderless ok, 5 views ok, compare ok, 0 errors`);
  } finally {
    await app.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
