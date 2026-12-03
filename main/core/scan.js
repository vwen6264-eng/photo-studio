'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PICTURES = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);
const SKIP_DIRS = new Set(['workbench', '.photo-studio', '.workbuddy', 'mainframe-landing', 'node_modules', '.git']);

function inside(base, rel) {
  const root = path.resolve(base);
  const target = path.resolve(root, rel);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error('无效路径');
  }
  return target;
}

function scanVault(vault) {
  const root = path.resolve(vault.root);
  const profile = vault.profile;
  const allowed = new Set((profile.fileTypes || []).map(e => '.' + e.toLowerCase()));
  const rename = profile.sourceRename || {};
  const records = [];
  if (!fs.existsSync(root)) return records;

  function walk(dir) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        const extDot = path.extname(entry.name).toLowerCase();
        if (!allowed.has(extDot)) continue;
        let st;
        try { st = fs.statSync(full); } catch { continue; }
        const rel = path.relative(root, full).replaceAll('\\', '/');
        const ext = extDot.slice(1);
        const source = rel.includes('/') ? rel.split('/')[0] : '根目录';
        const character = rename[source] || source;
        records.push({
          id: rel,
          name: entry.name,
          source,
          character,
          ext,
          size: st.size,
          mtime: Math.round(st.mtimeMs),
          hash: crypto.createHash('sha256').update(rel).digest('hex'),
          image: PICTURES.has(extDot)
        });
      }
    }
  }

  walk(root);
  return records;
}

module.exports = { scanVault, inside, PICTURES };
