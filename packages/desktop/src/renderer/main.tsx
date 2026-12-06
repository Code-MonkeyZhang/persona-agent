/**
 * @file src/renderer/main.tsx
 * @description 渲染进程入口，按窗口身份决定挂什么到 DOM。主窗口是 App，小窗是 MiniApp，两边共用同一个 bundle
 */

import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { MiniApp } from './mini/MiniApp';
import { WINDOW_KIND } from './lib/window-kind';
import {
  bindCrossWindowStorageSync,
  bindMiniWindowSync,
} from './lib/cross-window-storage';
import { setupGlobalErrorLogging } from './lib/logger';
import { useUpdateStore } from './stores/updateStore';
import { useSettingsStore } from './stores/settingsStore';
import 'highlight.js/styles/github.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import './assets/styles/index.css';
import './i18n';

setupGlobalErrorLogging();
/** 小窗的回复气泡是深色玻璃，浅色高亮主题里的字符串和关键字在上面看不清，小窗页面只多加载一份深色主题盖过去 */
if (WINDOW_KIND === 'mini') {
  void import('highlight.js/styles/github-dark.css');
}
/** 两个窗口都读的持久化设置靠 storage 事件互相同步 */
bindCrossWindowStorageSync();
/** 小窗的开关、悬停显示和小窗置顶的事实在主进程，托盘菜单改了两个窗口都要跟上 */
bindMiniWindowSync();
/** 主进程建小窗时按当前档位算大小，它不存档位，每次启动推一次 */
void window.api?.miniWindow.setScale(useSettingsStore.getState().miniScale);
/** 小窗里没有更新提示的界面，更新模块只在主窗口初始化 */
if (WINDOW_KIND === 'main') {
  useUpdateStore.getState().init();
}
/** 身份挂到根元素上，只对小窗生效的样式靠它选中 */
document.documentElement.dataset.window = WINDOW_KIND;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {WINDOW_KIND === 'mini' ? <MiniApp /> : <App />}
  </React.StrictMode>
);
