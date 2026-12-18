/* =========================================================
   PWA: регистрация service worker и кнопка «Установить»
   Service worker работает только по http(s):// или localhost —
   при открытии index.html как файла приложение просто работает онлайн.
   ========================================================= */
'use strict';

(function initPWA() {
  const installBtns = document.querySelectorAll('.install-btn');
  let deferredPrompt = null;

  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const setInstallVisible = (visible) => installBtns.forEach((b) => { b.hidden = !visible || isStandalone; });

  // 1. Service worker — для работы без интернета
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker не зарегистрирован:', err));
    });
  }

  // 2. Браузер готов предложить установку (Chrome, Edge, Android)
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    setInstallVisible(true);
  });

  installBtns.forEach((btn) => btn.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    deferredPrompt = null;
    setInstallVisible(false);
    if (outcome === 'accepted') showToast('Приложение устанавливается');
  }));

  window.addEventListener('appinstalled', () => {
    setInstallVisible(false);
    showToast('Готово! КБЖУ теперь на главном экране');
  });
})();
