import { api, errorText } from './api.js';
import { $, notice } from './ui.js';
export function initializeAuth(show) {
  $('login-form').addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter;
    button.disabled = true;
    notice('');
    try {
      const user = await api('/login', { method: 'POST', body: Object.fromEntries(new FormData(event.currentTarget)) });
      $('login-form').reset();
      show(user.role);
    } catch (error) {
      notice(errorText(error));
    } finally {
      button.disabled = false;
    }
  });
  $('logout').addEventListener('click', async () => {
    try {
      await api('/logout', { method: 'POST' });
      show('login');
    } catch (error) {
      if (error.status === 401) show('login');
      else notice(errorText(error));
    }
  });
}
