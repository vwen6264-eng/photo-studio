# Photo Studio 架构地图（新工程师 10 分钟速览）

Photo Studio 是一个 **本地优先、无前端构建链** 的 Electron 桌面应用（Electron 35 + 原生 HTML/CSS/JS + 按需拉起的 Python 3 子进程）。

---

## 1. 进程与窗口全景

```mermaid
flowchart LR
  subgraph Main["主进程 (main/main.js)"]
    Proto["app:// 自定义协议路由"]
    Vault["VaultRegistry & VaultStore"]
    DocIPC["doc-studio.js (文档编辑/转换)"]
    Agent["agent.js (Antigravity/Codex CLI)"]
    MCP["mcp.js (127.0.0.1:41590/mcp)"]
  end

  subgraph Windows["渲染进程窗口 (renderer/)"]
    W1["index.html — 主素材库 + 灯箱 + 情绪板画布"]
    W2["html-editor.html — HTML 直编 + 批注 + AI 助手"]
    W3["pdf-editor.html — PDF.js + pdf-lib 批注与页面管理"]
    W4["shelf.html / capture.html / pin.html — 悬浮架/截屏/置顶图"]
  end

  subgraph Python["短生命周期 Python 子进程 (ai/)"]
    P1["engine.py — CLIP/OCR/抠图(u2net)"]
    P2["doc_converter.py — HTML/PDF/PPTX 互转"]
  end

  Windows <-->|preload.js (window.studio)| Main
  Main -->|child_process.spawn| Python
```

---

## 2. `app://` 协议路由总表（定义于 `main/main.js`）

| URL 格式 | 用途 |
| :--- | :--- |
| `app://ui/<file>` | 加载 `renderer/` 下的页面与静态资源 |
| `app://ui/vault-file/<vaultId>/<rel>` | **同源流式**读取素材库文件（供 `html-editor.html` 零拷贝加载大 HTML 且保持同源） |
| `app://vendor/<pkg>/<path>` | 白名单加载 `node_modules/{pdf-lib,pdfjs-dist}` 静态文件 |
| `app://<vaultId>/api/*` | 素材库 REST API（`bootstrap` / `assets` / `tags` / `visual-index`） |
| `app://<vaultId>/asset?id=<rel>` | 读取素材原文件（只读） |
| `app://<vaultId>/previews/<hash>.jpg` | 读取预览缩略图（HTML 无缓存时自动秒抽前 512KB 首张内嵌图） |

---

## 3. 核心目录职责

| 路径 | 职责 |
| :--- | :--- |
| `main/main.js` | 应用入口、单实例锁、协议路由、主窗生命周期与核心 IPC（~847 行） |
| `main/windows/overlay-windows.js` | 顶部悬浮搁板（Shelf）与全局截屏（Capture）独立窗口模块 |
| `main/core/urls.js` | 统一 `app://` 协议路径构造函数（`uiUrl` / `vaultFileStreamUrl` / `vaultAssetUrl` / `vaultPreviewUrl`） |
| `main/preload.js` | 向渲染进程暴露 `window.studio` 安全 API |
| `main/core/scan.js` & `store.js` & `indexer.js` | 素材库文件扫描、元数据落盘、缩略图与视觉索引 |
| `main/core/doc-studio.js` | HTML/PDF 编辑器窗口管理、文件读写、文档格式转换调度、与情绪画布跨窗互通 |
| `main/core/agent.js` | 双后端 CLI Agent 管理器（Antigravity ACP / Codex JSON-RPC） |
| `main/core/mcp.js` | 本地 MCP HTTP 服务 |
| `profiles/*.json` | 素材库配置（`generic` / `disney` / `shoes`），定义扫描扩展名与筛选维度 |
| `renderer/app.js` | 主素材库网格、虚拟滚动、筛选、灯箱、检查器、视图弹窗 |
| `renderer/moodboard-annotate.js` | 情绪板画布（DOM 图片图层 + Canvas 2D CleanShot 风格批注 + 放大镜 + 导出） |
| `renderer/moodboard-agent.js` | 情绪板右侧 AI 改图侧栏 |
| `renderer/html-editor.html` | HTML 实时预览、原页拖拽/缩放/旋转、SVG 批注（可二次调整）、AI 助手、导出 PPTX/PDF |
| `renderer/pdf-editor.html` | PDF.js 渲染 + Canvas 批注 + pdf-lib 页面旋转/删除/拆分/合并 |
| `ai/doc_converter.py` | 本地文档转换（`pdf2pptx` / `pdf2html` / `pptx2pdf` / `pptx2html` / `html2pptx`） |

---

## 4. 关键约定与防坑提示
1. **情绪画布图片节点类型**是 `type === 'img'`（不是 `'image'`）；导出 PPTX 布局 JSON 中图片类型是 `kind === 'image'`。
2. **禁止在渲染进程使用 `window.prompt()`**：Electron 不支持原生 `prompt`，请使用画布内联 `<input>`。
3. **打包产物**：`npm.cmd run dist` 会同时生成 NSIS 安装版和 Portable 便携版到 `dist/`；`ai/` 目录通过 `asarUnpack` 解包运行，主进程引用时需 `.replace('app.asar', 'app.asar.unpacked')`。
