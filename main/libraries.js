'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PROFILES_DIR = path.join(__dirname, '..', 'profiles');
const PROFILE_CACHE = {};

function loadProfile(id) {
  if (!PROFILE_CACHE[id]) {
    const file = path.join(PROFILES_DIR, `${id}.json`);
    PROFILE_CACHE[id] = JSON.parse(fs.readFileSync(fs.existsSync(file) ? file : path.join(PROFILES_DIR, 'generic.json'), 'utf8'));
  }
  return structuredClone(PROFILE_CACHE[id]);
}

function detectProfileId(rootDir) {
  const norm = path.resolve(rootDir);
  if (fs.existsSync(path.join(norm, 'workbench', 'public', 'characters.json'))) return 'disney';
  if (fs.existsSync(path.join(norm, '板鞋')) && fs.existsSync(path.join(norm, '慢跑鞋'))) return 'shoes';
  if (/迪士尼/.test(path.basename(norm))) return 'disney';
  if (/鞋型/.test(path.basename(norm))) return 'shoes';
  return 'generic';
}

function makeVaultId(rootDir) {
  return 'v-' + crypto.createHash('sha1').update(path.resolve(rootDir).toLowerCase()).digest('hex').slice(0, 10);
}

class VaultRegistry {
  constructor(userDataDir) {
    this.file = path.join(userDataDir, 'vaults.json');
    this.state = { lastId: null, vaults: [], bounds: null };
    this.load();
  }

  load() {
    if (fs.existsSync(this.file)) {
      try {
        this.state = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      } catch {}
    }
    // 首次启动自动发现本机已有的迪士尼库与鞋型库
    const defaults = [
      { root: 'D:\\迪士尼素材', name: '迪士尼角色素材', profileId: 'disney' },
      { root: 'D:\\鞋型分类', name: '鞋型分类', profileId: 'shoes' }
    ];
    let changed = false;
    for (const d of defaults) {
      if (fs.existsSync(d.root) && !this.state.vaults.some(v => path.resolve(v.root).toLowerCase() === path.resolve(d.root).toLowerCase())) {
        this.state.vaults.push({
          id: makeVaultId(d.root),
          name: d.name,
          root: path.resolve(d.root),
          profileId: d.profileId,
          allowDelete: null,
          lastOpened: Date.now()
        });
        changed = true;
      }
    }
    if (!this.state.lastId && this.state.vaults.length) {
      this.state.lastId = this.state.vaults[0].id;
      changed = true;
    }
    if (changed) this.save();
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.state, null, 2));
    fs.renameSync(this.file + '.tmp', this.file);
  }

  list() {
    return this.state.vaults.map(v => ({
      ...v,
      exists: fs.existsSync(v.root),
      profile: this.resolveProfile(v)
    }));
  }

  get(id) {
    const v = this.state.vaults.find(x => x.id === id) || this.state.vaults[0];
    if (!v) return null;
    return { ...v, exists: fs.existsSync(v.root), profile: this.resolveProfile(v) };
  }

  resolveProfile(v) {
    const p = loadProfile(v.profileId || detectProfileId(v.root));
    if (typeof v.allowDelete === 'boolean') p.allowDelete = v.allowDelete;
    return p;
  }

  openFolder(rootDir, customName, profileOverride) {
    const norm = path.resolve(rootDir);
    let v = this.state.vaults.find(x => path.resolve(x.root).toLowerCase() === norm.toLowerCase());
    if (!v) {
      const profileId = profileOverride || detectProfileId(norm);
      v = {
        id: makeVaultId(norm),
        name: customName || path.basename(norm) || norm,
        root: norm,
        profileId,
        allowDelete: null,
        lastOpened: Date.now()
      };
      this.state.vaults.unshift(v);
    } else {
      v.lastOpened = Date.now();
      if (customName) v.name = customName;
      if (profileOverride) v.profileId = profileOverride;
    }
    this.state.lastId = v.id;
    this.save();
    return this.get(v.id);
  }

  setLast(id) {
    const v = this.state.vaults.find(x => x.id === id);
    if (!v) return null;
    v.lastOpened = Date.now();
    this.state.lastId = id;
    this.save();
    return this.get(id);
  }

  updateVault(id, patch) {
    const v = this.state.vaults.find(x => x.id === id);
    if (!v) return null;
    if (typeof patch.name === 'string' && patch.name.trim()) v.name = patch.name.trim();
    if (typeof patch.allowDelete === 'boolean') v.allowDelete = patch.allowDelete;
    if (typeof patch.profileId === 'string') v.profileId = patch.profileId;
    this.save();
    return this.get(id);
  }

  remove(id) {
    this.state.vaults = this.state.vaults.filter(x => x.id !== id);
    if (this.state.lastId === id) this.state.lastId = this.state.vaults[0]?.id || null;
    this.save();
  }

  setBounds(bounds) {
    this.state.bounds = bounds;
    this.save();
  }
}

module.exports = { VaultRegistry, loadProfile, detectProfileId };
