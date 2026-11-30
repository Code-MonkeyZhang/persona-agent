<p align="right">
简体中文 | <a href="README.en.md">English</a>
</p>

<div align="center">

<img src="assets/logo-rounded.png" width="150" height="150" alt="Persona Agent" />

# Persona Agent

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-informational)
[![Release](https://img.shields.io/github/v/release/Code-MonkeyZhang/persona-agent?include_prereleases)](https://github.com/Code-MonkeyZhang/persona-agent/releases)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](http://makeapullrequest.com)

**一个完全可自定义的开源个人 AI 陪伴助手**

[🌐 官网](https://code-monkeyzhang.github.io/persona-agent/) · [📥 桌面端下载](https://github.com/Code-MonkeyZhang/persona-agent/releases) · [📱 手机端下载](#-移动端) · [🛒 Agent 商城](https://github.com/Code-MonkeyZhang/persona-agent-marketplace) · [🐛 报告 Bug](https://github.com/Code-MonkeyZhang/persona-agent/issues)

</div>

---

Persona Agent 是一款结合AI角色扮演和Personal Agent的 AI聊天软件，支持 macOS、Windows、iOS 和 Android 全平台原生客户端。

## 📷 实机画面展示

<table>
  <tr>
    <td align="center"><b>💬 经典聊天界面</b></td>
    <td align="center"><b>🌸 切换到陪伴界面，立绘会随对话情绪切换</b></td>
  </tr>
  <tr>
    <td><img src="assets/preview-chat.jpg" width="400" /></td>
    <td><img src="assets/preview-companion.jpg" width="400" /></td>
  </tr>
  <tr>
    <td align="center"><b>🛒 内置商城，一键安装角色、技能、MCP 工具和小应用</b></td>
    <td align="center"><b>🎨 Agent 编辑器，立绘、声线和人设完全自定义</b></td>
  </tr>
  <tr>
    <td><img src="assets/preview-marketplace.jpg" width="400" /></td>
    <td><img src="assets/preview-agent-editor.jpg" width="400" /></td>
  </tr>
</table>

## ✨ 核心亮点

- **创建属于自己的AI角色，聊天和立绘界面自由切换**：自由定制多位角色的性格、立绘、对话背景和专属声线。可以随时在经典的聊天软件界面和立绘界面中切换。角色会带着呼吸动画和思考气泡，根据对话情绪自动切换表情并开口回应；
- **全平台原生 App，技术小白也可以立刻上手**：不需要配置环境和敲命令行，也不用自己折腾网页前端。在 macOS 和 Windows 下载安装包一键安装，首次启动自带新手引导，小白也能几分钟上手。
- **手机远程连接，即便出门在外也可以让TA伴你左右**：提供原生 iOS（App Store）和 Android（APK）客户端，扫码即可配对你的桌面端，不受局域网限制。无论通勤、逛街还是出差，掏出手机就能随时接着聊，消息和状态多端实时同步。
- **支持长期记忆和自动上下文管理，久聊不崩人设**：采用独立的人设上下文和长期记忆系统，配有可视化记忆管理页，可以随时编辑记忆。即使对话变长触发上下文自动压缩，也只会整理冗余聊天记录，不会冲掉角色原本的性格，也不会忘掉你是谁以及之前发生过什么。
- **真正能干活的扩展工具生态，让TA介入你的日常，**：除了正常聊天，角色还能直接介入日常事务，接入网易云音乐给你放歌切歌、连接 Notion 和 GitHub 处理笔记与代码。内置 Agent 商城涵盖角色模板、Skill、MCP 工具和 Agent App，全部支持一键安装、按需分配，不用手动改配置文件。

## 🧭 核心架构与技术能力

| 模块 | 技术实现与核心能力 |
| --- | --- |
| **全平台架构** | **桌面端**：基于 **Electron + React + TypeScript**，。<br>**移动端**：基于 **React Native + TypeScript**。 |
| **远程通信** | 内置 **Cloudflare Tunnel** 实现扫码一键配对与跨网穿透，支持多设备管理、设备在线状态实时探测与运行状态跨端广播，联网后自动增量同步会话与资产。 |
| **多 Agent 与会话隔离** | 每个 Agent 独立持有专属人设、立绘声线、长期记忆及按角色分配的 MCP / Skill / App；单个 Agent 下支持多 Session 并行管理，|
| **记忆管理** | 采用独立人设上下文隔离 + **常驻记忆 / 触发记忆** 双轨架构，会话结束后自动总结并沉淀至长期记忆，配有独立可视化记忆管理页随时查看与编辑。 |
| **上下文管理** | 内置 **上下文自动压缩** 与 Token 占用余量实时监控，接近窗口上限时自动整理冗余对话历史，在保证长对话连贯性的同时防止核心人设与关键记忆被覆盖。 |
| **扩展协议与插件生态** | 基于开源目录 `persona-agent-marketplace` 实现一键拉取与按 Agent 粒度独立分配。原生支持 **MCP** 及 **OAuth 授权流程**；支持 **Agent Skill** ，以及 **Agent App** 独立交互面板与事件通知机制。 |
| **LLM 调度与多模态运行时** | 底层基于 **pi-ai** 统一多供应商 LLM 调用接口。支持多模态图片与文件直发；|
| **双界面与陪伴演出引擎** | 支持「经典聊天界面」与「陪伴界面」动态切换，集成 `lobe-icons` 品牌图标与统一设计系统。内置陪伴演出引擎，支持多情绪立绘与背景资源管理。 |
| **语音合成流水线** | 接入 **MiniMax TTS** 引擎，支持预设音色调用、基于音频上传/录制的自定义声音克隆、克隆音色管理、双语试听以及 TTS 多语言翻译链路。 |                                    |

## 🚀 快速开始

### 1. 下载安装桌面端

前往 [GitHub Releases](https://github.com/Code-MonkeyZhang/persona-agent/releases) 下载对应平台的安装包：

| 平台                            | 下载                                                                    | 安装说明                                 |
| ------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------- |
| **macOS (Apple Silicon)** | [下载安装包](https://github.com/Code-MonkeyZhang/persona-agent/releases) | 打开 DMG 拖入 Applications（已签名公证） |
| **macOS (Intel)**         | [下载安装包](https://github.com/Code-MonkeyZhang/persona-agent/releases) | 打开 DMG 拖入 Applications（已签名公证） |
| **Windows (x64)**         | [下载安装包](https://github.com/Code-MonkeyZhang/persona-agent/releases) | 运行 exe 安装程序按提示完成安装          |

> [!NOTE]
> Windows 安装包目前未签名，首次运行可能被 SmartScreen 拦截并提示「已保护你的电脑」。点击 **「更多信息」→「仍要运行」** 即可继续安装。

### 2. 三步开启第一次对话

1. **跟着引导配好模型**：首次启动会自动打开设置向导，按提示选择模型供应商并填入 API Key（常用供应商已置顶，应用内置初始 Agent，配完直接就能开聊）。
2. **手机扫码随时随地聊**：在手机上安装 iOS 或 Android 客户端，扫描桌面端二维码完成配对，出门在外也能随时和你的角色保持联系。
3. **逛逛商城或定制你的 OC**：打开内置 **Agent 商城** 一键安装现成角色、技能、MCP 工具和小应用，或在 **Agent 编辑器** 上传角色立绘、背景并配置声线。

---

## 📱 移动端

提供原生的 iOS 和 Android 客户端（源码见 [persona-agent-mobile](https://github.com/Code-MonkeyZhang/persona-agent-mobile)），通过内置 Cloudflare Tunnel 直连桌面端，不限局域网，随时随地都能接着聊。

| 平台              | 下载                                                                         |
| ----------------- | ---------------------------------------------------------------------------- |
| **iOS**     | [App Store 下载](https://apps.apple.com/us/app/persona-agent/id6793809721)    |
| **Android** | [APK 下载](https://github.com/Code-MonkeyZhang/persona-agent-mobile/releases) |

<table>
  <tr>
    <td align="center"><b>移动端演示</b></td>
    <td align="center"><b>普通对话</b></td>
    <td align="center"><b>Agent 详情</b></td>
  </tr>
  <tr>
    <td><img src="assets/mobile-agent.gif" width="250" /></td>
    <td><img src="assets/normal-conversation.gif" width="250" /></td>
    <td><img src="assets/agent-detail.gif" width="250" /></td>
  </tr>
</table>

## 🛒 Agent 商城

内置商城由开源仓库 [persona-agent-marketplace](https://github.com/Code-MonkeyZhang/persona-agent-marketplace) 驱动，所有扩展都支持一键安装并按需分配给指定角色，无需手动编写配置：

- **🎭 Agent 模板**：精选角色人设与提示词，安装即用
- **📚 技能（Skill）**：为角色补充特定领域的知识与工作流
- **🔌 工具（MCP）**：接入音乐播放、Notion、GitHub 等外部服务，原生支持 OAuth 授权
- **🧩 小应用（Agent App）**：为角色安装专属交互面板，支持在应用内操作并接收通知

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

---

## 📢 最近更新

- **2026-11-25 `v1.20.1`**：模型选择器按供应商分组，模型行显示容量徽章，常用供应商置顶；陪伴演出引擎、思考气泡与立绘呼吸动画统一收进聊天设置；设置说明改为悬停提示，修复表情切换判定。
- **2026-11-18 `v1.20.0`**：长期记忆配套记忆管理页，上下文自动压缩与余量显示，聊天直发图片与文件；运行状态跨端广播，工具页重写，内置中英双语手册。
- **2026-11-17 `v1.16.0`**：支持实时显示运行步骤，顶栏时间线跟进模型每一步动态；新增上下文自动压缩与占用小壳；重构 Agent 工具管理，支持关闭窗口托盘驻留。

<details>
<summary>查看历史版本记录（v1.0.x – v1.15.0）</summary>

- **2026-11-07 `v1.15.0`**：新增 AI 角色的长期记忆功能，支持触发记忆与常驻记忆；聊天支持直发图片与文件；重构图片缓存结构。
- **2026-11-01 `v1.14.1`**：时间线支持模型自述与回复相位，Agent 头像外圈运行圈显示运行状态。
- **2026-10-23 `v1.14.0`**：Agent 头像显示未读角标，运行状态跨端广播，官网内置中英双语手册。
- **2026-10-17 `v1.13.0`**：重建官网首页与演示动画，设备在线状态实时探测。
- **2026-10-10 `v1.12.0`**：多设备连接与设备管理、会话离线镜像与联网自动补齐、图片与资产按内容哈希缓存、连接状态实时显示、会话存储迁移 SQLite。
- **2026-09-23 `v1.10.1`**：全应用界面视觉升级、会话侧栏收合动画与宽度记忆、克隆音色重命名、输入框常驻激活态。
- **2026-09-19 `v1.10.0`**：全局 Inter 字体与统一字号体系、对话按轮次气泡重组、供应商配置面板重设计、边缘渐隐滚动提示。
- **2026-09-09 `v1.9.2`**：桌面端运行日志持久化到用户数据目录，问题排查有据可查。
- **2026-09-08 `v1.9.1`**：生成中插话、会话侧边栏宽度拖拽调整、项目采用 MIT License 开源。
- **2026-08-29 `v1.9.0`**：首次启动设置向导与预置初始 Agent、GLM-5.3-Flash 与 GLM-5.3-Highspeed 模型支持。
- **2026-08-24 `v1.8.0`**：供应商与模型官方品牌图标、语音试听文案中英双语、商城卡片高度统一。
- **2026-08-19 `v1.7.1`**：LLM 瞬时断连自动重试、无效工作空间自动回退、会话列表消息预览、GLM-5.3 支持。
- **2026-08-17 `v1.7.0`**：Agent App 体系上线 — 商城新增 App 标签页，一键安装专属小应用，支持应用面板交互与通知。
- **2026-07-23 `v1.6.5`**：应用内检查更新、macOS 安装包签名与公证、陪伴面板重构为滑出式、支持中止生成。
- **2026-07-19 `v1.6.4`**：Intel Mac 支持、扫码配对远程连接、Kimi K3 支持、立绘切换过渡动画、思考过程时间线重设计。
- **2026-07-04 `v1.6.0`**：思考过程合并展示、API 错误提示随会话持久化、Windows 端改用 Git Bash、uv 运行时一键下载、聊天乐观加载。
- **2026-06-28 `v1.5.0`**：新增 Agent 市场，应用内集中浏览和安装技能与 MCP 工具；统一 HTTP 错误处理；设计系统落地。
- **2026-06-23 `v1.4.0`**：全新桌面端 UI（TitleBar + 双侧边栏）、Agent 聊天与多会话管理、技能/工具独立分配视图。
- **2026-06-04 `v1.2.3`**：修复会话切换时消息泄漏与跨会话语音播放，改进 Skill 路径解析与系统提示词编辑体验。
- **2026-05-24 `v1.2.1`**：Windows 平台支持、中英文双语界面。
- **2026-05-20 `v1.2.0`**：Agent 立绘与背景图管理、陪伴面板动画与窗口拖拽区域全面修复。
- **2026-05-18 `v1.1.9`**：Agent 编辑器形象（pose）管理、窗口拖拽支持。
- **2026-05-17 `v1.1.8`**：语音克隆、Web Fetch 工具、TTS 多语言翻译。
- **2026-05-12 `v1.1.5`**：Web Fetch 工具、MCP 入口与全局图标更新。
- **2026-05-03 `v1.1.0`**：首个迭代版本，搭建基础 Agent 架构与 CI/CD。
- **2026-04-27 `v1.0.x`**：Persona Agent 首个公开发布版本（MVP）。

</details>

→ [查看完整发版历史](https://github.com/Code-MonkeyZhang/persona-agent/releases)

## 📚 文档与相关链接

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

## 📄 开源协议

本项目基于 [MIT License](LICENSE) 开源，欢迎自由使用、修改与提交 Pull Request。
