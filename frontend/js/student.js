import { api, errorText } from './api.js';
import { $, notice } from './ui.js';
export function studentPortal(show) {
  let timer, reconnect, deadline = 0, pending = false, closed = false;
  const image = $('qr');
  const countdown = $('countdown');
  const retry = $('retry-qr');
  const ring = $('expiry-ring');
  const progress = $('expiry-progress');
  const seconds = $('remaining-seconds');
  const placeholder = $('qr-placeholder');
  const credential = $('credential');
  let profileLoaded = false, profilePending = false;

  function renderCard(student) {
    const enrolment = $('student-enrolment');
    const statusLabel = document.createElement('span');
    statusLabel.textContent = 'Enrolment status';
    const statusValue = document.createElement('strong');
    statusValue.className = 'enrolment-status ' + (student.status === 'Active' ? 'is-active' : 'is-inactive');
    statusValue.textContent = student.status || 'Not specified';
    enrolment.replaceChildren(statusLabel, statusValue);
    enrolment.hidden = false;
    const details = $('student-details');
    const photoArea = document.createElement('div');
    photoArea.className = 'student-photo-area';
    const missingPhoto = () => {
      const missing = document.createElement('p');
      missing.className = 'student-photo-missing';
      missing.textContent = 'Photo unavailable';
      photoArea.replaceChildren(missing);
    };
    if (student.hasPhoto) {
      const photo = document.createElement('img');
      photo.className = 'student-photo';
      photo.alt = 'Student photograph';
      photo.src = '/api/student/photo';
      photo.addEventListener('error', missingPhoto, { once: true });
      photoArea.append(photo);
    } else missingPhoto();
    const portraitColumn = document.createElement('div');
    portraitColumn.className = 'student-portrait-column';
    const number = document.createElement('p');
    number.className = 'student-id-number';
    number.textContent = 'Student ID: ' + (student.number || 'Not specified');
    portraitColumn.append(photoArea, number);
    const info = document.createElement('div');
    info.className = 'student-card-info';
    const nameLabel = document.createElement('p');
    nameLabel.className = 'student-name-label';
    nameLabel.textContent = 'Name';
    const name = document.createElement('h2');
    name.textContent = student.name;
    const fields = document.createElement('dl');
    for (const [label, value] of [['Programme / department', student.programme], ['Hall', student.hall], ['Campus', student.campus], ['Nationality', student.nationality], ['Validity', student.validityStartYear && student.validityEndYear ? student.validityStartYear + '\u2013' + student.validityEndYear : null]]) {
      const term = document.createElement('dt');
      term.textContent = label;
      const description = document.createElement('dd');
      description.textContent = value || 'Not specified';
      fields.append(term, description);
    }
    info.append(nameLabel, name, fields);
    details.replaceChildren(info, portraitColumn);
  }
  function waiting(message) {
    deadline = 0;
    image.hidden = true;
    image.removeAttribute('src');
    ring.hidden = true;
    seconds.textContent = '0';
    progress.setAttribute('stroke-dashoffset', '30');
    placeholder.hidden = false;
    placeholder.textContent = message;
  }
  function sessionEnded(error) {
    if (error.status !== 401) return false;
    show('login');
    notice('Your session has ended. Sign in again.');
    return true;
  }
  $('student-details').replaceChildren();
  $('student-enrolment').replaceChildren();
  $('student-enrolment').hidden = true;
  async function refresh() {
    if (pending || closed) return;
    pending = true;
    clearTimeout(reconnect);
    waiting('Loading a fresh QR code...');
    credential.setAttribute('aria-busy', 'true');
    retry.hidden = true;
    countdown.textContent = 'Loading a fresh QR code...';
    try {
      const started = performance.now();
      const { image: source, expiresAt, serverTime } = await api('/student/credential', { method: 'POST' });
      if (closed) return;
      deadline = performance.now() + Math.max(0, expiresAt - serverTime - (performance.now() - started));
      if (deadline <= performance.now()) throw new Error('Stale credential');
      image.src = source;
      image.hidden = false;
      placeholder.hidden = true;
      ring.hidden = false;
      tick();
    } catch (error) {
      if (closed) return;
      waiting('QR code unavailable');
      if (sessionEnded(error)) return;
      countdown.textContent = errorText(error);
      retry.hidden = false;
      if (!error.status || error.status >= 500) reconnect = setTimeout(refresh, 5000);
    } finally {
      pending = false;
      if (!closed) credential.setAttribute('aria-busy', 'false');
    }
  }
  function tick() {
    if (!deadline) return;
    const remaining = Math.ceil((deadline - performance.now()) / 1000);
    if (remaining <= 0) void refresh();
    else {
      const visible = Math.min(30, remaining);
      countdown.textContent = 'Refreshes in ' + visible + ' s';
      seconds.textContent = String(visible);
      progress.setAttribute('stroke-dashoffset', String(30 - visible));
    }
  }
  retry.onclick = () => profileLoaded ? refresh() : loadProfile();
  document.addEventListener('visibilitychange', tick);
  timer = setInterval(tick, 100);
  async function loadProfile() {
    if (profilePending || closed) return;
    profilePending = true;
    waiting('Loading your digital ID...');
    countdown.textContent = 'Loading your digital ID...';
    retry.hidden = true;
    $('student-details').textContent = 'Loading student details...';
    try {
      const student = await api('/student/card');
      if (closed) return;
      renderCard(student);
      profileLoaded = true;
      void refresh();
    } catch (error) {
      if (closed || sessionEnded(error)) return;
      $('student-details').textContent = 'Student details unavailable.';
      waiting('Digital ID unavailable');
      countdown.textContent = errorText(error);
      retry.hidden = false;
    } finally {
      profilePending = false;
    }
  }
  void loadProfile();
  return () => {
    closed = true;
    clearInterval(timer);
    clearTimeout(reconnect);
    $('student-details').replaceChildren();
  $('student-enrolment').replaceChildren();
  $('student-enrolment').hidden = true;
    document.removeEventListener('visibilitychange', tick);
    retry.onclick = null;
    retry.hidden = true;
    waiting('Digital ID closed');
    credential.setAttribute('aria-busy', 'false');
  };
}

