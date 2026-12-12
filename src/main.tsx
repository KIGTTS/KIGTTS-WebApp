import React from 'react';
import ReactDOM from 'react-dom/client';
import 'material-icons/iconfont/filled.css';
import './styles/theme.css';
import { App } from './App';
import { initPwaInstallListener } from './utils/pwaInstall';
import { initIconFontReadiness } from './utils/iconFontReady';

initIconFontReadiness();
initPwaInstallListener();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  });
}
