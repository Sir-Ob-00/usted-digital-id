import { api, errorText } from './api.js';
import { $, notice, identity } from './ui.js';
export function studentPortal(show) {
  let timer, reconnect, deadline = 0, pending = false, closed = false;
  const image = $('qr');
  const countdown = $('countdown');
  const retry = $('retry-qr');
  $('student-details').replaceChildren();
  async function refresh() {
    if (pending || closed) return;
    pending = true;
    clearTimeout(reconnect);
    deadline = 0;
    image.hidden = true;
    image.removeAttribute('src');
    retry.hidden = true;
    countdown.textContent = 'Loading a fresh QR code…';
    try {
      const started = performance.now();
      const { image: source, expiresAt, serverTime } = await api('/student/credential', { method: 'POST' });
      if (closed) return;
      deadline = performance.now() + Math.max(0, expiresAt - serverTime - (performance.now() - started));
      if (deadline <= performance.now()) throw new Error('Stale credential');
      image.src = source;
      image.hidden = false;
      tick();
    } catch (error) {
      if (closed) return;
      if (error.status === 401) {
        show('login');
        notice('Your session has ended. Sign in again.');
        return;
      }
      countdown.textContent = errorText(error);
      retry.hidden = false;
      if (!error.status || error.status >= 500) reconnect = setTimeout(refresh, 5000);
    } finally {
      pending = false;
    }
  }
  function tick() {
    if (!deadline) return;
    const remaining = Math.ceil((deadline - performance.now()) / 1000);
    if (remaining <= 0) void refresh();
    else countdown.textContent = 'Refreshes in ' + remaining + ' s';
  }
  retry.onclick = refresh;
  document.addEventListener('visibilitychange', tick);
  timer = setInterval(tick, 100);
  (async () => {
    countdown.textContent = 'Loading your digital ID…';
    try {
      const student = await api('/student/card');
      if (closed) return;
      identity($('student-details'), student, '/api/student/photo');
      void refresh();
    } catch (error) {
      if (!closed) notice(errorText(error));
    }
  })();
  return () => {
    closed = true;
    clearInterval(timer);
    clearTimeout(reconnect);
    $('student-details').replaceChildren();
    document.removeEventListener('visibilitychange', tick);
    image.removeAttribute('src');
    image.hidden = true;
  };
}

