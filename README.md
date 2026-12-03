# Photo Studio

本地优先的跨素材库桌面端视觉素材管理器（Windows / Electron），灵感来自 [Sooty](https://sooty.app/zh/) 与 Obsidian 多库架构。

## 核心特性

- **Obsidian 式多文件夹素材库切换**：支持在「迪士尼角色素材」「鞋型分类」及任意本地文件夹间一键切换，支持多窗口打开不同文件夹，原文件只读保护。
- **Sooty 极简三栏界面**：亮 / 暗双主题、悬浮磨砂双胶囊栏、文件夹口袋卡片（悬停扇形展开）、常驻右侧检查器与内嵌居中灯箱。
- **5 种排列模式 + 无边框画布**：等高瀑布流（`Alt+1`）、等宽瀑布流（`Alt+2`）、规整方格（`Alt+3`）、标准卡片（`Alt+4`）、列表（`Alt+5`），默认无边框透明悬浮画布（支持棋盘格 / 纯白 / 深灰切换）。
- **智能检索与色谱筛选**：中文 / 英文 / 全拼 / 首字母、迪士尼只读系统编号、Sooty 同款 12 色系 + 52 色块矩阵与最小画面占比筛选、✨ AI 一句话描述画面搜索、右键排除。
- **桌面原生交互**：资源管理器精准定位、拖出到 Illustrator / Photoshop、拖入复制导入、`Ctrl+C` 复制图片本体、多选 `V` 键并排对比、PureRef 风格透明无边框可缩放置顶参考浮窗、`Ctrl+Z` 撤销。
- **内置 MCP 服务（允许 AI Agent 读取与标注）**：
  - 客户端运行中开放 `http://127.0.0.1:41590/mcp`；
  - 提供独立 stdio 桥接脚本 `mcp-server.cjs`（支持离线读取），开放 `list_vaults`、`search_assets`、`get_asset`、`list_facets`、`find_similar`、`update_tags`。

## 本地开发与打包

```bash
npm install
npm run dev       # 启动桌面端
npm test          # Playwright 驱动 Electron 端到端测试
npm run dist      # 打包 Windows NSIS 安装版 + 单文件便携版
```

## MCP 配置示例

```json
{
  "mcpServers": {
    "photo-studio": {
      "command": "node",
      "args": ["D:\\软件\\photo studio\\mcp-server.cjs"]
    }
  }
}
```
