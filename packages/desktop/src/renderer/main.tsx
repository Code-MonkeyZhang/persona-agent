/**
 * @file src/renderer/main.tsx
 * @description 渲染进程入口，挂载 React 根组件到 DOM
 */

import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { setupGlobalErrorLogging } from './lib/logger';
import { useUpdateStore } from './stores/updateStore';
import 'highlight.js/styles/github.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import './assets/styles/index.css';
import './i18n';

setupGlobalErrorLogging();
useUpdateStore.getState().init();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
