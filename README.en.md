<p align="right">
<a href="README.md">简体中文</a> | English
</p>

<div align="center">

<img src="assets/header-banner.png" width="800" alt="Persona Agent" />

# Persona Agent

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-informational)
[![Release](https://img.shields.io/github/v/release/Code-MonkeyZhang/persona-agent?include_prereleases)](https://github.com/Code-MonkeyZhang/persona-agent/releases)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](http://makeapullrequest.com)

**Persona Agent is an AI chat app that blends AI role-play with a personal agent, with native clients for macOS, Windows, iOS, and Android.**

[🌐 Website](https://code-monkeyzhang.github.io/persona-agent/) · [📥 Desktop Download](https://github.com/Code-MonkeyZhang/persona-agent/releases) · [📱 Mobile Download](#-mobile-app) · [🛒 Agent Marketplace](https://github.com/Code-MonkeyZhang/persona-agent-marketplace) · [🐛 Report a Bug](https://github.com/Code-MonkeyZhang/persona-agent/issues)

</div>

---

## 📢 Recent Updates

- **2026-12-18 `v1.22.5`** Long pasted text collapses into draft cards. The phone panel can cover the chat with a button to switch back, and the title capsule opens the phone app in the system browser. The companion pose now follows the emotion of every turn, and the memory, tasks, tools and skills pages share one header. The model catalog moves to pi-ai 1.10.0 with GPT-6.3 Astra and MiniMax-M4 added, and 82 discontinued models removed, so an Agent on a removed model needs a new model choice. Fixes the mini window growing while dragged on Windows, the mini window landing on another display when it restores its position, and remote MCP servers such as Notion hanging for 60 seconds with the marketplace list timing out on networks where IPv6 to some sites is unreachable.
- **2026-12-06 `v1.22.0`** Scheduled tasks on desktop. Give an Agent a prompt, a model and a time, once or repeating by day, week or month, and it runs in the target session on time. The mini window gets a context menu and an always on top setting, the tray menu follows, and the app remembers whether the window was open.
- **2026-12-05 `v1.21.0`** Mini window mode on desktop. A transparent window keeps the current Agent's character, latest reply and input at hand, draggable and scalable, toggled from the tray menu. First run becomes a five page guide with skippable keys and two initial characters, 大肥鱼 and D老师. Agents can go without a default model and the editor guards unsaved changes.

<details>
<summary>Update History</summary>

- **2026-11-30 `v1.20.3`** GLM-5.4 and MiniMax-M3.1-Flash added to the model catalog.
- **2026-11-30 `v1.20.2`** In-app updates rebuilt. Scheduled checks, a catch-up check after sleep and ready recovery, update state kept in the main process, an update card in the bottom right corner with two status dots.
- **2026-11-18 `v1.20.0`** Long-term memory with a management page, automatic context compression with live usage, images and files straight in chat. Status broadcast across devices, tools page rebuilt, built-in bilingual handbook.
- **2026-11-07 `v1.15.0`** Long-term memory for AI characters with triggered and persistent recall. Images and files can be sent directly in chat.
- **2026-10-10 `v1.12.0`** Multi-device connections with device management, offline conversation mirror with automatic catch-up, content-hash caching for images and assets, live connection status, sessions migrated to SQLite.
- **2026-08-17 `v1.7.0`** Agent Apps — a new App tab in the marketplace for one-click install of mini-apps, with an app panel and app notifications.
- **2026-06-28 `v1.5.0`** New Agent Marketplace for browsing and installing skills & MCP tools; unified HTTP error handling; design system rollout.
- **2026-06-23 `v1.4.0`** Redesigned desktop UI (TitleBar + dual sidebars), agent chat with multi-session management, dedicated skill/tool assignment views.
- **2026-05-24 `v1.2.1`** Windows platform support, bilingual (CN/EN) UI.
- **2026-04-27 `v1.0.x`** First public release of Persona Agent (MVP).

</details>

→ [Full release history](https://github.com/Code-MonkeyZhang/persona-agent/releases)

## 🖥️ Desktop App

<table>
  <tr>
    <td><img src="assets/preview-1.jpg" width="360" /></td>
    <td><img src="assets/preview-2.jpg" width="360" /></td>
    <td><img src="assets/preview-3.jpg" width="360" /></td>
    <td><img src="assets/preview-4.jpg" width="360" /></td>
  </tr>
</table>

## 📱 Mobile App

<table>
  <tr>
    <td><img src="assets/mobile-preview-1.png" width="230" /></td>
    <td><img src="assets/mobile-preview-2.png" width="230" /></td>
    <td><img src="assets/mobile-preview-3.png" width="230" /></td>
    <td><img src="assets/mobile-preview-4.png" width="230" /></td>
    <td><img src="assets/mobile-preview-5.png" width="230" /></td>
  </tr>
</table>

## 🧸 Desktop Pet Mode

<table>
  <tr>
    <td><img src="assets/pet-preview-1.jpg" width="205" height="320" /></td>
    <td><img src="assets/pet-preview-2.jpg" width="190" height="320" /></td>
    <td><img src="assets/pet-preview-3.jpg" width="230" height="320" /></td>
  </tr>
</table>

## ✨ Highlights

- **Create AI characters of your own, switch freely between chat and portrait views** — Give multiple characters their own personality, portraits, chat backgrounds, and voices. Switch anytime between the classic messaging interface and the portrait view. Characters come with breathing animations and thinking bubbles, switch expressions to match the mood of the conversation, and speak their replies out loud.
- **Native apps on every platform, ready within minutes even for total beginners** — No environment setup, no command line, and no wrestling with a web frontend. Grab the installer on macOS or Windows for one-click installation, and a first-launch walkthrough gets newcomers chatting within minutes.
- **Remote phone connection keeps them by your side even when you are out** — Native iOS (App Store) and Android (APK) clients pair with your desktop by scanning a QR code, with no LAN restriction. Commuting, out shopping, or away on business, pull out your phone and pick the conversation right back up, with messages and state synced across devices in real time.
- **Long-term memory and automatic context management keep characters in role through long chats** — An isolated persona context and a long-term memory system, with a visual memory management page you can edit anytime. Even when long conversations trigger automatic context compression, only redundant chat history gets tidied up, never washing away the character's original personality or forgetting who you are and what happened before.
- **An extension ecosystem that actually gets work done, bringing them into your daily life** — Beyond plain chat, characters can take on everyday tasks: connect to NetEase Cloud Music to play and skip songs for you, or link Notion and GitHub to handle notes and code. The built-in Agent marketplace covers character templates, Skills, MCP tools, and Agent Apps, all one-click install and assignable per agent, with no manual config editing.

## 🚀 Quick Start

### 1. Download and install the desktop app

Grab the installer for your platform from [GitHub Releases](https://github.com/Code-MonkeyZhang/persona-agent/releases): macOS (Apple Silicon and Intel, signed and notarized) — open the DMG and drag into Applications; Windows (x64) — run the installer and follow the prompts.

> [!NOTE]
> The Windows installer is currently unsigned, so SmartScreen may block it on first launch with a "Windows protected your PC" warning. Click **"More info" → "Run anyway"** to continue the install.

### 2. Download the mobile app

Native iOS and Android clients (source at [persona-agent-mobile](https://github.com/Code-MonkeyZhang/persona-agent-mobile)) connect straight to the desktop through a built-in Cloudflare Tunnel, with no LAN restriction, so the conversation continues wherever you are.

| Platform | Download |
| --- | --- |
| **iOS** | [Download on the App Store](https://apps.apple.com/us/app/persona-agent/id6793809721) |
| **Android** | [Download APK](https://github.com/Code-MonkeyZhang/persona-agent-mobile/releases) |

### 3. Three steps to your first conversation

1. **Configure a model with the wizard**: the setup wizard opens automatically on first launch; pick a provider and enter your API Key as prompted (common providers are pinned at the top, and a starter Agent is preinstalled, so you can start chatting right after setup).
2. **Chat anywhere by pairing your phone**: install the iOS or Android client on your phone, scan the QR code on the desktop to pair, and stay connected with your character even when you are out.
3. **Browse the marketplace or craft your own OC**: open the built-in **Agent Marketplace** to one-click install ready-made characters, skills, MCP tools, and mini-apps, or use the **Agent Editor** to upload character portraits and backgrounds and set up a voice.

## 🎨 Agent Customization

From appearance to scene to voice, every character is shaped by your own hands.

### Emotional portraits and backgrounds

Assign a portrait to each emotion. With the companion view enabled, the character switches expressions to match the conversation, accompanied by a breathing animation:

<table>
  <tr>
    <td align="center"><b>Default</b></td>
    <td align="center"><b>Very happy</b></td>
    <td align="center"><b>Yandere</b></td>
    <td align="center"><b>Background</b></td>
  </tr>
  <tr>
    <td><img src="assets/default.png" width="200" /></td>
    <td><img src="assets/非常喜欢.png" width="200" /></td>
    <td><img src="assets/病娇.png" width="200" /></td>
    <td><img src="assets/background.png" width="200" /></td>
  </tr>
</table>

### Exclusive voice and voice cloning

Voice synthesis is powered by **MiniMax TTS**: pick straight from the built-in preset voices, or clone an exclusive voice from a recording, with custom renaming supported.

## 🛒 Agent Marketplace

The built-in marketplace is powered by the open-source [persona-agent-marketplace](https://github.com/Code-MonkeyZhang/persona-agent-marketplace) repo. Every extension installs in one click and can be assigned to specific agents as needed, with no manual config writing:

- **🎭 Agent templates** — curated character personas and prompts, ready to use right after install
- **📚 Skills** — give characters domain-specific knowledge and workflows
- **🔌 Tools (MCP)** — connect external services like music playback, Notion, and GitHub, with native OAuth support
- **🧩 Mini-apps (Agent App)** — dedicated interaction panels for a character, operable in-app with notification support

## 🔗 Related Links

| Content | Link |
| --- | --- |
| Project website and bilingual handbook | [code-monkeyzhang.github.io/persona-agent](https://code-monkeyzhang.github.io/persona-agent/) |
| Desktop installer downloads | [GitHub Releases](https://github.com/Code-MonkeyZhang/persona-agent/releases) |
| Agent marketplace repo (characters / Skills / MCP / Apps) | [persona-agent-marketplace](https://github.com/Code-MonkeyZhang/persona-agent-marketplace) |
| Mobile project (iOS / Android) | [persona-agent-mobile](https://github.com/Code-MonkeyZhang/persona-agent-mobile) |
| Chinese README | [README.md](README.md) |
| Bug reports and feature suggestions | [GitHub Issues](https://github.com/Code-MonkeyZhang/persona-agent/issues) |

## 💜 Acknowledgements

### Reference Projects

- [Chatbox](https://github.com/chatboxai/chatbox) — Cross-platform AI desktop client
- [Cherry Studio](https://github.com/CherryHQ/cherry-studio) — Full-featured AI assistant with multi-provider LLM support
- [Halo](https://github.com/openkursar/hello-halo) — 24/7 autonomous desktop AI Agent with digital human avatar system
- [OpenCode](https://github.com/anomalyco/opencode) — AI coding tool, important reference for architecture and build system
- [ZcChat](https://github.com/Zao-chen/ZcChat) — Desktop AI companion with Galgame-style character portraits and voice interaction

### Technical Dependencies

- [pi-ai](https://github.com/mariozechner/pi-ai) — Unified multi-provider LLM API
- [lobe-icons](https://github.com/lobehub/lobe-icons) — Brand icons for providers and models
- [Model Context Protocol](https://modelcontextprotocol.io/) — MCP tool extension protocol
- [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) — Secure tunneling for remote access
- [MiniMax](https://www.minimaxi.com/) — TTS voice synthesis
