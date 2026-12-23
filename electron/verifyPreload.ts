import { ipcRenderer } from 'electron';

window.addEventListener('message', (event) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (
    data.type === '__CK_TURNSTILE__' ||
    data.type === '__CK_TURNSTILE_EXPIRED__' ||
    data.type === '__CK_TURNSTILE_ERROR__'
  ) {
    ipcRenderer.sendToHost('ck-turnstile', data);
  }
});
