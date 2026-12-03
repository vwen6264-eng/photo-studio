'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { nativeImage } = require('electron');

function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const s = max === 0 ? 0 : d / max;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  return [h, s, max];
}

function bucket(h, s, v) {
  if (v < 0.18) return '黑';
  if (s < 0.18) return v < 0.85 ? '灰' : null;
  const d = h * 360;
  if (d < 15 || d >= 345) return (v > 0.85 && s < 0.55) ? '粉' : '红';
  if (d < 40) return v < 0.6 ? '棕' : '橙';
  if (d < 68) return '黄';
  if (d < 165) return '绿';
  if (d < 255) return '蓝';
  if (d < 290) return '紫';
  return '粉';
}

function analyzeImageFile(filePath) {
  const img = nativeImage.createFromPath(filePath);
  if (img.isEmpty()) return null;
  const { width, height } = img.getSize();
  if (!width || !height) return null;

  // 48x48 采样提取主色、HEX 量化与线稿判定
  const small = img.resize({ width: 48, height: 48, quality: 'good' });
  const buf = small.toBitmap(); // BGRA on Windows
  const familyCounts = {}, hexBuckets = {};
  let ink = 0, sat = 0;
  for (let i = 0; i < buf.length; i += 4) {
    const b = buf[i], g = buf[i + 1], r = buf[i + 2], a = buf[i + 3];
    if (a < 40) continue;
    const [h, s, v] = rgbToHsv(r, g, b);
    if (v > 0.93 && s < 0.08) continue;
    ink++;
    if (s > 0.25 && v > 0.25) sat++;
    const fam = bucket(h, s, v);
    if (fam) familyCounts[fam] = (familyCounts[fam] || 0) + 1;
    // 量化到 5-bit 通道聚类真实 HEX
    const qr = (r >> 3) << 3, qg = (g >> 3) << 3, qb = (b >> 3) << 3;
    const key = (qr << 16) | (qg << 8) | qb;
    const cur = hexBuckets[key] || { n: 0, r: 0, g: 0, b: 0 };
    cur.n++; cur.r += r; cur.g += g; cur.b += b;
    hexBuckets[key] = cur;
  }

  const totalFam = Object.values(familyCounts).reduce((a, b) => a + b, 0) || 1;
  const c = Object.entries(familyCounts).sort((a, b) => b[1] - a[1]).filter(([, n]) => n / totalFam > 0.12).slice(0, 3).map(([k]) => k);
  const topHex = Object.values(hexBuckets).sort((a, b) => b.n - a.n).slice(0, 6);
  const totalHex = topHex.reduce((s, x) => s + x.n, 0) || 1;
  const hex2 = n => Math.round(n).toString(16).padStart(2, '0');
  const p = topHex.map(x => [`#${hex2(x.r / x.n)}${hex2(x.g / x.n)}${hex2(x.b / x.n)}`, Math.max(1, Math.round(x.n * 100 / totalHex))]);

  // 9x8 灰度 dHash
  const g9 = img.resize({ width: 9, height: 8, quality: 'good' }).toBitmap();
  const lum = [];
  for (let i = 0; i < g9.length; i += 4) lum.push(0.114 * g9[i] + 0.587 * g9[i + 1] + 0.299 * g9[i + 2]);
  let bits = 0n;
  for (let r = 0; r < 8; r++) {
    for (let col = 0; col < 8; col++) {
      bits = (bits << 1n) | (lum[r * 9 + col] > lum[r * 9 + col + 1] ? 1n : 0n);
    }
  }
  const d = bits.toString(16).padStart(16, '0');
  return { w: width, h: height, p, c, l: ink > 0 && sat / ink < 0.04, d };
}

// 后台分批增量补齐缺失的视觉索引（不阻塞主线程 UI）
function runIncrementalIndex(store, records, onProgress, onDone) {
  const index = store.readVisualIndex();
  const todo = [];
  for (const r of records) {
    const cur = index[r.id];
    if (cur && cur.w && cur.h && Array.isArray(cur.p)) continue;
    const src = r.image ? path.join(store.root, r.id) : (store.hasPreview(r.hash) ? store.previewFile(r.hash) : null);
    if (src && fs.existsSync(src)) todo.push({ id: r.id, src });
  }
  if (!todo.length) { onDone?.(0); return () => {}; }

  let cancelled = false, i = 0, updated = 0;
  function step() {
    if (cancelled) return;
    const end = Math.min(i + 12, todo.length);
    for (; i < end; i++) {
      try {
        const res = analyzeImageFile(todo[i].src);
        if (res) { index[todo[i].id] = res; updated++; }
      } catch {}
    }
    onProgress?.(i, todo.length);
    if (i < todo.length) {
      setTimeout(step, 16);
    } else {
      if (updated > 0) {
        try { store.writeVisualIndex(index); } catch {}
      }
      onDone?.(updated);
    }
  }
  setTimeout(step, 60);
  return () => { cancelled = true; };
}

module.exports = { analyzeImageFile, runIncrementalIndex };
