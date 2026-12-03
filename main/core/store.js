'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { inside } = require('./scan');

class VaultStore {
  constructor(vault) {
    this.vault = vault;
    this.root = path.resolve(vault.root);
    this.dataDir = path.join(this.root, vault.profile.dataDir || '.photo-studio');
    this.dbPath = path.join(this.dataDir, 'tags.json');
    this.previewsDir = path.join(this.dataDir, 'previews');
    this.visualIndexPath = fs.existsSync(path.join(this.dataDir, 'public', 'visual-index.json'))
      ? path.join(this.dataDir, 'public', 'visual-index.json')
      : path.join(this.dataDir, 'visual-index.json');
  }

  readTags() {
    if (!fs.existsSync(this.dbPath)) return {};
    try { return JSON.parse(fs.readFileSync(this.dbPath, 'utf8')); } catch { return {}; }
  }

  writeTags(obj) {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.dbPath + '.tmp', JSON.stringify(obj, null, 2));
    fs.renameSync(this.dbPath + '.tmp', this.dbPath);
  }

  hasPreview(hash) {
    return fs.existsSync(path.join(this.previewsDir, hash + '.jpg'));
  }

  previewFile(hash) {
    return path.join(this.previewsDir, hash + '.jpg');
  }

  readJsonRel(rel) {
    if (!rel) return null;
    const p = path.join(this.root, rel);
    if (!fs.existsSync(p)) return null;
    try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
  }

  readVisualIndex() {
    if (!fs.existsSync(this.visualIndexPath)) return {};
    try { return JSON.parse(fs.readFileSync(this.visualIndexPath, 'utf8')); } catch { return {}; }
  }

  writeVisualIndex(obj) {
    fs.mkdirSync(path.dirname(this.visualIndexPath), { recursive: true });
    fs.writeFileSync(this.visualIndexPath + '.tmp', JSON.stringify(obj));
    fs.renameSync(this.visualIndexPath + '.tmp', this.visualIndexPath);
  }

  // 拖入导入（仅复制，不移动或覆盖原文件；鞋型库自动遵循 分类_YYYYMMDD_序号 规则）
  importFiles(sourcePaths, targetFolder) {
    const destDir = targetFolder ? inside(this.root, targetFolder) : this.root;
    fs.mkdirSync(destDir, { recursive: true });
    const naming = this.vault.profile.importNaming || 'original';
    const allowed = new Set((this.vault.profile.fileTypes || []).map(e => '.' + e.toLowerCase()));
    const imported = [];
    const today = new Date();
    const ymd = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;
    const catName = path.basename(destDir);

    let seq = 1;
    if (naming === 'shoe_date_seq') {
      const existing = fs.existsSync(destDir) ? fs.readdirSync(destDir) : [];
      for (const n of existing) {
        const m = n.match(/_(\d{3,})\.[^.]+$/);
        if (m) seq = Math.max(seq, parseInt(m[1], 10) + 1);
      }
    }

    for (const src of sourcePaths) {
      if (!fs.existsSync(src) || !fs.statSync(src).isFile()) continue;
      const ext = path.extname(src).toLowerCase();
      if (!allowed.has(ext)) continue;
      let destName;
      if (naming === 'shoe_date_seq' && targetFolder) {
        do {
          destName = `${catName}_${ymd}_${String(seq++).padStart(3, '0')}${ext}`;
        } while (fs.existsSync(path.join(destDir, destName)));
      } else {
        const base = path.basename(src, ext);
        destName = base + ext;
        let k = 1;
        while (fs.existsSync(path.join(destDir, destName))) {
          destName = `${base} (${k++})${ext}`;
        }
      }
      const dest = path.join(destDir, destName);
      fs.copyFileSync(src, dest);
      imported.push(path.relative(this.root, dest).replaceAll('\\', '/'));
    }
    return imported;
  }
}

module.exports = { VaultStore };
