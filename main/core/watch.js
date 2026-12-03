'use strict';
const path = require('node:path');
const chokidar = require('chokidar');

function watchVault(vault, onChange) {
  let timer = null;
  const trigger = () => {
    clearTimeout(timer);
    timer = setTimeout(() => onChange(), 450);
  };
  const watcher = chokidar.watch(vault.root, {
    ignored: p => {
      const rel = path.relative(vault.root, p).replaceAll('\\', '/');
      if (!rel) return false;
      const parts = rel.split('/');
      return parts.some(s => s.startsWith('.') || s === 'workbench' || s === 'node_modules' || s === 'mainframe-landing');
    },
    ignoreInitial: true,
    depth: 5,
    awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 }
  });
  watcher.on('add', trigger).on('unlink', trigger).on('error', () => {});
  return () => {
    clearTimeout(timer);
    watcher.close().catch(() => {});
  };
}

module.exports = { watchVault };
