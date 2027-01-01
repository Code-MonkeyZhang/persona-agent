<p align="right">
简体中文 | <a href="README.en.md">English</a>
</p>

<div align="center">

<img src="assets/header-banner.png" width="800" alt="Persona Agent" />

# Persona Agent

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-informational)
[![Release](https://img.shields.io/github/v/release/Code-MonkeyZhang/persona-agent?include_prereleases)](https://github.com/Code-MonkeyZhang/persona-agent/releases)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](http://makeapullrequest.com)

**Persona是一个结合AI角色扮演和Personal Agent的应用，支持 macOS、Windows、Linux、iOS 和 Android 全平台客户端。**

[🌐 官网](https://code-monkeyzhang.github.io/persona-agent/) · [📥 桌面端下载](https://github.com/Code-MonkeyZhang/persona-agent/releases) · [📱 手机端下载](#-手机端app) · [🛒 Agent 商城](https://github.com/Code-MonkeyZhang/persona-agent-marketplace) · [🐛 报告 Bug](https://github.com/Code-MonkeyZhang/persona-agent/issues)

</div>

---

## ✨ 核心亮点

- **创建属于自己的AI角色，聊天和立绘界面自由切换**：自由定制多位角色的性格、立绘、对话背景和专属声线。可以随时在经典的聊天软件界面和立绘界面中切换。角色会根据对话情绪自动切换表情并开口回应；
- **全平台原生 App，无需繁琐配置**：不需要配置环境和敲命令行，也不用自己折腾网页前端。在 macOS、Windows 和 Linux 下载安装包一键安装，首次启动自带新手引导，小白也能几分钟上手。
- **手机远程连接，随时随地伴你左右**：提供原生 iOS（App Store）和 Android（APK）客户端，扫码即可配对你的桌面端，不受局域网限制。掏出手机就能随时接着聊，消息和状态多端实时同步。
- **支持长期记忆和自动上下文管理**：采用独立的人设上下文和长期记忆系统，配有可视化记忆管理页，可随时编辑记忆。
- **真正能干活的扩展工具生态，让TA介入你的日常**：除了正常聊天，角色还能直接介入日常事务，接入网易云音乐给你放歌切歌、连接 Notion 和 GitHub 处理笔记与代码。内置 Agent 商城涵盖角色模板、Skill、MCP 工具和 Agent App，全部支持一键安装，不用手动改配置文件。

## 🖥️ 桌面端App

<table>
  <tr>
    <td nowrap>
      <img src="assets/preview-1.jpg" width="540" />&nbsp;&nbsp;&nbsp;&nbsp;<img src="assets/preview-2.jpg" width="540" />&nbsp;&nbsp;&nbsp;&nbsp;<img src="assets/preview-3.jpg" width="540" />&nbsp;&nbsp;&nbsp;&nbsp;<img src="assets/preview-4.jpg" width="540" />
    </td>
  </tr>
</table>

## 📱 手机端App

<table>
  <tr>
    <td nowrap>
      <img src="assets/mobile-preview-1.png" width="255" />&nbsp;&nbsp;&nbsp;&nbsp;<img src="assets/mobile-preview-2.png" width="255" />&nbsp;&nbsp;&nbsp;&nbsp;<img src="assets/mobile-preview-3.png" width="255" />&nbsp;&nbsp;&nbsp;&nbsp;<img src="assets/mobile-preview-4.png" width="255" />&nbsp;&nbsp;&nbsp;&nbsp;<img src="assets/mobile-preview-5.png" width="255" />
    </td>
  </tr>
</table>

## 🧸 桌宠模式

<table>
  <tr>
    <td nowrap>
      <img src="assets/pet-preview-1.jpg" width="356" />&nbsp;&nbsp;&nbsp;&nbsp;<img src="assets/pet-preview-2.jpg" width="370" />&nbsp;&nbsp;&nbsp;&nbsp;<img src="assets/pet-preview-3.jpg" width="396" />
    </td>
  </tr>
</table>

## 📢 最近更新

- **2026-12-27 `v1.23.0`**：桌面端新增内置浏览器，Agent 能打开网页、点击、输入和截图，舞台面板的浏览器页可实时查看；聊天渲染性能优化，长会话下更流畅；修复 Intel 版安装包无法启动的问题。
- **2026-12-18 `v1.22.5`**：聊天输入框粘贴长文本自动折叠成草稿卡片，模型目录移除 82 个已下线型号，用到这些型号的 Agent 需重选模型；修复若干问题。
- **2026-12-06 `v1.22.0`**：桌面端新增定时任务，Agent 到点自动在目标会话里执行。

<details>
<summary>更新历史</summary>

- **2026-12-05 `v1.21.0`**：桌面端新增小窗模式，透明小窗常驻当前 Agent 的立绘与对话。
- **2026-11-30 `v1.20.3`**：模型目录加入 GLM-5.4 与 MiniMax-M3.1-Flash。
- **2026-11-30 `v1.20.2`**：应用内自动更新重做，定时检查、睡醒补查与就绪恢复，更新状态收进主进程，右下角的更新卡片带两处绿点。
- **2026-11-18 `v1.20.0`**：长期记忆配套记忆管理页，上下文自动压缩与余量显示，聊天直发图片与文件；运行状态跨端广播，工具页重写，内置中英双语手册。
- **2026-11-07 `v1.15.0`**：新增 AI 角色的长期记忆功能，支持触发记忆与常驻记忆；聊天支持直发图片与文件。
- **2026-10-10 `v1.12.0`**：多设备连接与设备管理、会话离线镜像与联网自动补齐、图片与资产按内容哈希缓存、连接状态实时显示、会话存储迁移 SQLite。
- **2026-08-17 `v1.7.0`**：Agent App 体系上线 — 商城新增 App 标签页，一键安装专属小应用，支持应用面板交互与通知。
- **2026-06-28 `v1.5.0`**：新增 Agent 市场，应用内集中浏览和安装技能与 MCP 工具；统一 HTTP 错误处理；设计系统落地。
- **2026-06-23 `v1.4.0`**：全新桌面端 UI（TitleBar + 双侧边栏）、Agent 聊天与多会话管理、技能/工具独立分配视图。
- **2026-05-24 `v1.2.1`**：Windows 平台支持、中英文双语界面。
- **2026-04-27 `v1.0.x`**：Persona Agent 首个公开发布版本（MVP）。

</details>

→ [查看完整发版历史](https://github.com/Code-MonkeyZhang/persona-agent/releases)

## 🚀 快速开始

### 1. 下载安装桌面端

前往 [GitHub Releases](https://github.com/Code-MonkeyZhang/persona-agent/releases) 下载对应平台的安装包：macOS（Apple Silicon 与 Intel 均支持，已签名公证）打开 DMG 拖入 Applications 即可，Windows（x64）运行安装程序按提示完成，Linux（x64 与 arm64，deb 包）适用于 Ubuntu 和 Debian，双击安装，或执行 `sudo apt install ./Persona-linux-amd64-<版本号>.deb`（arm64 机器换成 `Persona-linux-arm64-<版本号>.deb`）。

> [!NOTE]
> Windows 安装包目前未签名，首次运行可能被 SmartScreen 拦截并提示「已保护你的电脑」。点击 **「更多信息」→「仍要运行」** 即可继续安装。

> [!NOTE]
> Linux 版在应用内检查并安装更新时，系统会要求输入一次密码，这是安装 deb 包的正常步骤。

### 2. 下载移动端

提供原生的 iOS 和 Android 客户端（源码见 [persona-agent-mobile](https://github.com/Code-MonkeyZhang/persona-agent-mobile)），通过内置 Cloudflare Tunnel 直连桌面端，不限局域网，随时随地都能接着聊。

| 平台              | 下载                                                                         |
| ----------------- | ---------------------------------------------------------------------------- |
| **iOS**     | [App Store 下载](https://apps.apple.com/us/app/persona-agent/id6793809721)    |
| **Android** | [APK 下载](https://github.com/Code-MonkeyZhang/persona-agent-mobile/releases) |

### 3. 三步开启第一次对话

1. **跟着引导配好模型**：首次启动会自动打开设置向导，按提示选择模型供应商并填入 API Key（常用供应商已置顶，应用内置初始 Agent，配完直接就能开聊）。
2. **手机扫码随时随地聊**：在手机上安装 iOS 或 Android 客户端，扫描桌面端二维码完成配对，出门在外也能随时和你的角色保持联系。
3. **逛逛商城或定制你的 OC**：打开内置 **Agent 商城** 一键安装现成角色、技能、MCP 工具和小应用，或在 **Agent 编辑器** 上传角色立绘、背景并配置声线。

## 🎨 Agent 自定义

从外貌、场景到声音，每个角色都由你亲手设定。

### 情绪立绘与背景

为不同情绪配置对应的立绘图片。开启陪伴界面后，角色会根据聊天内容自动切换表情并伴随呼吸动画：

<table>
  <tr>
    <td align="center"><b>默认</b></td>
    <td align="center"><b>非常喜欢</b></td>
    <td align="center"><b>病娇</b></td>
    <td align="center"><b>背景</b></td>
  </tr>
  <tr>
    <td><img src="assets/default.png" width="200" /></td>
    <td><img src="assets/非常喜欢.png" width="200" /></td>
    <td><img src="assets/病娇.png" width="200" /></td>
    <td><img src="assets/background.png" width="200" /></td>
  </tr>
</table>

### 专属声线与语音克隆

语音合成由 **MiniMax TTS** 驱动，既可以直接挑选内置预设音色，也可以通过录制音频克隆专属声音，并支持自定义重命名。

## 🛒 Agent 商城

内置商城由开源仓库 [persona-agent-marketplace](https://github.com/Code-MonkeyZhang/persona-agent-marketplace) 驱动，所有扩展都支持一键安装并按需分配给指定角色，无需手动编写配置：

- **🎭 Agent 模板**：精选角色人设与提示词，安装即用
- **📚 技能（Skill）**：为角色补充特定领域的知识与工作流
- **🔌 工具（MCP）**：接入音乐播放、Notion、GitHub 等外部服务，原生支持 OAuth 授权
- **🧩 小应用（Agent App）**：为角色安装专属交互面板，支持在应用内操作并接收通知

## 🔗 相关链接

| 内容                                       | 链接                                                                                         |
| ------------------------------------------ | -------------------------------------------------------------------------------------------- |
| 项目官网与中英双语手册                     | [code-monkeyzhang.github.io/persona-agent](https://code-monkeyzhang.github.io/persona-agent/) |
| 桌面端安装包下载                           | [GitHub Releases](https://github.com/Code-MonkeyZhang/persona-agent/releases)                 |
| Agent 商城仓库（角色 / Skill / MCP / App） | [persona-agent-marketplace](https://github.com/Code-MonkeyZhang/persona-agent-marketplace)    |
| 移动端项目（iOS / Android）                | [persona-agent-mobile](https://github.com/Code-MonkeyZhang/persona-agent-mobile)              |
| 英文版 README                              | [README.en.md](README.en.md)                                                                  |
| 问题反馈与功能建议                         | [GitHub Issues](https://github.com/Code-MonkeyZhang/persona-agent/issues)                     |

## 💜 致谢

### 参考项目

- [Chatbox](https://github.com/chatboxai/chatbox) — 跨平台 AI 桌面客户端
- [Cherry Studio](https://github.com/CherryHQ/cherry-studio) — 全功能 AI 助手，多供应商 LLM 支持
- [Halo](https://github.com/openkursar/hello-halo) — 24/7 自主桌面 AI Agent，数字人形象系统
- [OpenCode](https://github.com/anomalyco/opencode) — AI 编程工具，本项目架构与构建体系的重要参考
- [ZcChat](https://github.com/Zao-chen/ZcChat) — 桌面 AI 伴侣，Galgame 风格角色立绘与语音交互

### 技术依赖

- [pi-ai](https://github.com/mariozechner/pi-ai) — 统一多供应商 LLM 调用接口
- [lobe-icons](https://github.com/lobehub/lobe-icons) — 供应商与模型品牌图标
- [Model Context Protocol](https://modelcontextprotocol.io/) — MCP 工具扩展协议
- [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) — 提供内网穿透能力
- [MiniMax](https://www.minimaxi.com/) — TTS 语音合成
