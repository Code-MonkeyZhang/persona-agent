---
title: 快速开始
description: 认识 Persona、下载安装并接入模型
---

## Persona 是什么？

Persona Agent 是一个集娱乐性和实用性于一身的开源的 Personal Agent 应用。你可以构建多个属于自己的 AI 角色，与它们聊天互动，也可以接入技能、工具和应用扩展它们的能力，让这些AI角色成为陪你左右的生活工作助手。

## 下载

前往官网[下载页](/#download)，根据你的系统选择安装包。应用提供 macOS、Windows 与 Linux 三个平台的官方构建。

| 平台    | 芯片          |
| ------- | ------------- |
| macOS   | Apple Silicon |
| macOS   | Intel         |
| Windows | 通用          |
| Linux   | x64           |
| Linux   | arm64         |

macOS 打开 DMG 拖入 Applications 即可；Windows 运行 exe 安装程序按提示完成安装；Linux 下载 deb 包后双击安装，或执行 `sudo apt install ./Persona-linux-amd64-<版本号>.deb`（arm64 机器换成 `Persona-linux-arm64-<版本号>.deb`），支持 Ubuntu 与 Debian，在应用里检查并安装更新时系统会要求输入一次密码。

> Windows 安装包未签名，首次运行可能被 SmartScreen 拦截，提示「已保护你的电脑」。点击「更多信息」→「仍要运行」即可继续安装。

## 获取LLM API

到所选供应商的官网注册并创建 API Key，接入其中任何一家即可开始使用。下表是应用支持的十七家供应商与各家官方文档入口。

| 供应商                                                              | 文档入口                                                                      |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| ![Anthropic](/docs-images/provider-anthropic.svg) Anthropic        | [docs.anthropic.com](https://docs.anthropic.com/en/docs/about-claude/models)  |
| ![Google](/docs-images/provider-google.svg) Google                 | [ai.google.dev](https://ai.google.dev/gemini-api/docs/models)                  |
| ![OpenAI](/docs-images/provider-openai.svg) OpenAI                 | [platform.openai.com](https://platform.openai.com/docs/models)                 |
| ![xAI](/docs-images/provider-xai.svg) xAI                          | [docs.x.ai](https://docs.x.ai/docs/models)                                    |
| ![OpenRouter](/docs-images/provider-openrouter.svg) OpenRouter     | [openrouter.ai](https://openrouter.ai/models)                                  |
| ![Z.AI](/docs-images/provider-zai.svg) Z.AI                        | [docs.z.ai](https://docs.z.ai/guides/overview/pricing)                         |
| ![MiniMax](/docs-images/provider-minimax.svg) MiniMax              | [platform.minimax.io](https://platform.minimax.io/docs/guides/quickstart)      |
| ![MiniMax](/docs-images/provider-minimax.svg) MiniMax-CN           | [platform.minimaxi.com](https://platform.minimaxi.com/docs/guides/quickstart)  |
| ![OpenCode Go](/docs-images/provider-opencode.svg) OpenCode Go     | [opencode.ai](https://opencode.ai/docs/zen)                                   |
| ![Kimi Coding](/docs-images/provider-kimi.svg) Kimi Coding         | [platform.moonshot.cn](https://platform.moonshot.cn/docs/api/chat)             |
| ![DeepSeek](/docs-images/provider-deepseek.svg) DeepSeek           | [api-docs.deepseek.com](https://api-docs.deepseek.com/quick_start/pricing)     |
| ![HuggingFace](/docs-images/provider-huggingface.svg) HuggingFace  | [huggingface.co](https://huggingface.co/docs/inference-providers)              |
| ![OpenAI Codex](/docs-images/provider-codex.svg) OpenAI Codex      | [platform.openai.com](https://platform.openai.com/docs/models)                 |
| ![Xiaomi](/docs-images/provider-xiaomi.svg) Xiaomi                 | [platform.xiaomimimo.com](https://platform.xiaomimimo.com/#/docs)              |
| ![Moonshot AI](/docs-images/provider-moonshot.svg) Moonshot AI     | [platform.moonshot.ai](https://platform.moonshot.ai/docs/api/chat)             |
| ![Moonshot AI](/docs-images/provider-moonshot.svg) Moonshot AI CN  | [platform.moonshot.cn](https://platform.moonshot.cn/docs/api/chat)             |
| ![Xiaomi](/docs-images/provider-xiaomi.svg) Xiaomi Token Plan CN   | [platform.xiaomimimo.com](https://platform.xiaomimimo.com/#/docs)              |

### 语音供应商

语音能力来自 MiniMax，到它的[开放平台](https://platform.minimaxi.com/)注册并创建 API Key，配置后应用获得语音播报、预设音色和录音克隆三项能力。
