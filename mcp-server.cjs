#!/usr/bin/env node
'use strict';
/**
 * Photo Studio 独立 MCP stdio 服务端（供 Antigravity / Claude / Cursor / Codex 直接接入）
 * - 若 Photo Studio 桌面客户端正在运行（127.0.0.1:41590），自动转发到客户端，标注修改可实时刷新界面；
 * - 若桌面客户端未启动，直接离线读取 %APPDATA%\Photo Studio\vaults.json 及各素材库数据。
 */
const path = require('node:path');
const readline = require('node:readline');
const { VaultRegistry } = require('./main/libraries');
const { scanVault } = require('./main/core/scan');
const { VaultStore } = require('./main/core/store');
const { createMcpHandler, MCP_PORT } = require('./main/core/mcp');

const userData = path.join(process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming'), 'Photo Studio');
const registry = new VaultRegistry(userData);
const cache = new Map();

function getRuntime(vaultId) {
  const vault = registry.get(vaultId);
  if (!vault) throw new Error('素材库不存在');
  if (!cache.has(vault.id)) {
    cache.set(vault.id, { vault, store: new VaultStore(vault), records: scanVault(vault) });
  }
  return cache.get(vault.id);
}

const localMcp = createMcpHandler({ registry, getRuntime });

async function forwardOrLocal(msg) {
  try {
    const r = await fetch(`http://127.0.0.1:${MCP_PORT}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(msg),
      signal: AbortSignal.timeout(3000)
    });
    if (r.status === 204) return null;
    if (r.ok) return await r.json();
  } catch {}
  return localMcp.handleRpc(msg);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const msg = JSON.parse(trimmed);
    const reply = await forwardOrLocal(msg);
    if (reply) process.stdout.write(JSON.stringify(reply) + '\n');
  } catch (err) {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: err.message } }) + '\n');
  }
});
