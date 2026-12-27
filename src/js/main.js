// Точка входа.
import { initStore } from './store.js';
import { applyTheme } from './theme.js';
import { initLibrary, renderLibrary } from './ui-library.js';

async function boot() {
  await initStore();
  applyTheme();
  await initLibrary();
  await renderLibrary();
  if (!__PREVIEW__ && 'serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Офлайн-режим не включился', e));
  }
}

boot().catch((err) => {
  console.error(err);
  const host = document.getElementById('library');
  host.innerHTML = '<div class="empty"><h2>Не получилось запустить «Чтец»</h2><p>Закройте приложение и откройте его снова. Если не помогло — обновите страницу.</p></div>';
});
