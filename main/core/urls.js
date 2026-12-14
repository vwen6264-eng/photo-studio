'use strict';

/**
 * 统一构造 Photo Studio 的 app:// 协议路径，避免各处手拼导致 404 或跨源错误。
 */
function uiUrl(page, query) {
  const base = `app://ui/${String(page || 'index.html').replace(/^\/+/, '')}`;
  if (!query) return base;
  const qs = new URLSearchParams(query).toString();
  return qs ? `${base}?${qs}` : base;
}

function vaultFileStreamUrl(vaultId, rel) {
  const segs = String(rel || '').split('/').map(encodeURIComponent).join('/');
  return `app://ui/vault-file/${encodeURIComponent(vaultId)}/${segs}`;
}

function vaultAssetUrl(vaultId, rel) {
  return `app://${encodeURIComponent(vaultId)}/asset?id=${encodeURIComponent(rel)}`;
}

function vaultPreviewUrl(vaultId, hash) {
  return `app://${encodeURIComponent(vaultId)}/previews/${encodeURIComponent(hash)}.jpg`;
}

module.exports = { uiUrl, vaultFileStreamUrl, vaultAssetUrl, vaultPreviewUrl };
