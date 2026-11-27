import { admin } from './admin.js';
import { studentPortal } from './student.js';
import { verifier } from './verifier.js';
import { initializeAuth } from './auth.js';
import { api, errorText } from './api.js';
import { $, notice } from './ui.js';
let stop = () => {};
function show(role) {
  stop();
  stop = () => {};
  for (const section of ['login', 'student', 'verifier', 'admin']) $(section).hidden = role !== section;
  $('logout').hidden = role === 'login';
  notice('');
  if (role === 'student') stop = studentPortal(show);
  if (role === 'verifier') stop = verifier();
  if (role === 'admin') stop = admin($('admin-content'), api, errorText, notice);
}

initializeAuth(show);
window.addEventListener('pagehide', () => stop());
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });

api('/me').then(user => show(user.role)).catch(error => {
  show('login');
  if (error.status !== 401) notice(errorText(error));
});
