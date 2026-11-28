import { api, errorText } from './api.js';
import { $, identity } from './ui.js';
export function verifier() {
  const video = $('video');
  const result = $('scan-result');
  const start = $('start-camera');
  const stopButton = $('stop-camera');
  const torch = $('torch');
  const next = $('scan-next');
  const idle = $('camera-idle');
  const stage = idle.parentElement;
  const status = $('scan-status');
  const checkpoint = $('checkpoint');
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  let stream, generation = 0, frame, torchOn = false, closed = false, clearResult;
  let torchTrack, torchPending = false, phase = 'idle';

  function resetTorch() {
    torchTrack = undefined;
    torchPending = false;
    torchOn = false;
    torch.hidden = true;
    torch.disabled = false;
    torch.setAttribute('aria-pressed', 'false');
    torch.textContent = 'Turn on torch';
  }

  function configureTorch(track) {
    resetTorch();
    try {
      const capability = track.getCapabilities?.()?.torch;
      // Older implementations expose a boolean; the specification uses a list
      // of supported values. A toggle needs both on and off to be available.
      const supported = capability === true ||
        (Array.isArray(capability) && capability.includes(true) && capability.includes(false));
      if (track.readyState !== 'live' || !supported || typeof track.applyConstraints !== 'function') return;
      torchOn = track.getSettings?.()?.torch === true;
      torchTrack = track;
      torch.hidden = false;
      torch.setAttribute('aria-pressed', String(torchOn));
      torch.textContent = torchOn ? 'Turn off torch' : 'Turn on torch';
    } catch {
      // Optional camera capabilities must never prevent QR scanning.
      resetTorch();
    }
  }
  resetTorch();
  checkpoint.replaceChildren();
  start.disabled = true;
  result.hidden = true;
  next.hidden = true;
  stopButton.hidden = true;
  start.hidden = false;
  idle.hidden = false;
  checkpoint.disabled = true;
  status.textContent = 'Loading checkpoints...';
  api('/verifier/checkpoints').then(values => {
    if (closed) return;
    for (const value of values) checkpoint.add(new Option(value, value));
    start.disabled = !values.length;
    checkpoint.disabled = !values.length;
    status.textContent = values.length ? '' : 'No checkpoints are configured.';
  }).catch(error => { if (!closed) status.textContent = errorText(error); });

  function stopCamera() {
    generation++;
    phase = 'idle';
    checkpoint.disabled = !checkpoint.options.length;
    idle.hidden = false;
    stage.hidden = false;
    cancelAnimationFrame(frame);
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    video.srcObject = null;
    $('viewfinder').hidden = true;
    stopButton.hidden = true;
    resetTorch();
    start.hidden = false;
  }
  async function verify(token) {
    if (phase !== 'scanning' || closed) return;
    const selectedCheckpoint = checkpoint.value;
    stopCamera();
    phase = 'verifying';
    stage.hidden = true;
    checkpoint.disabled = true;
    next.hidden = true;
    next.disabled = true;
    start.disabled = true;
    status.textContent = 'Checking credential...';
    try {
      const data = await api('/verifier/scan', { method: 'POST', body: { token, checkpoint: selectedCheckpoint } });
      if (closed) return;
      const outcomes = {
        accepted: ['Access granted', 'Compare the photograph and details below with the student before granting entry.'],
        expired: ['Expired code', 'This QR code has expired. Ask the student to display a fresh code.'],
        invalid: ['Invalid token', 'This code could not be verified. Ask for a valid digital student ID.'],
        already_used: ['Already used', 'This code has already been scanned. Ask the student for a fresh code.'],
        inactive: ['Student account inactive', 'The student is not currently active. Do not grant entry using this code.'],
        suspended: ['Account suspended', 'The student record is suspended. Refer the student to the campus administrator.']
      };
      const [title, message] = outcomes[data.outcome] ?? ['Unable to verify', 'Ask for a fresh code and try again.'];
      const heading = document.createElement('h2');
      heading.textContent = title;
      const description = document.createElement('p');
      description.textContent = message;
      const location = document.createElement('p');
      location.className = 'result-checkpoint';
      location.textContent = 'Checkpoint: ' + selectedCheckpoint;
      result.replaceChildren(heading, description, location);
      result.className = data.outcome === 'accepted' ? 'accepted' : 'denied';
      result.hidden = false;
      if (data.outcome === 'accepted' && data.student) {
        const details = document.createElement('div');
        details.className = 'identity';
        identity(details, data.student, '/api/verifier/photo/' + encodeURIComponent(data.attemptId));
        result.append(details);
      }
      clearResult = setTimeout(() => {
        result.replaceChildren(); result.hidden = true;
        status.textContent = 'Previous result cleared for privacy. Ready for the next student.';
      }, 60_000);
      status.textContent = '';
    } catch (error) {
      if (!closed) status.textContent = errorText(error) + ' Ask for a fresh code before scanning again.';
    } finally {
      if (!closed) {
        phase = 'idle';
        checkpoint.disabled = !checkpoint.options.length;
        start.disabled = !checkpoint.options.length;
        next.disabled = !checkpoint.options.length;
        next.hidden = false;
        (result.hidden ? status : result).scrollIntoView({ block: 'nearest' });
      }
    }
  }
  function scan() {
    if (!stream) return;
    if (video.readyState >= 2 && video.videoWidth) {
      const scale = Math.min(1, 900 / video.videoWidth);
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = window.jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'dontInvert' });
      if (decoded) {
        void verify(decoded.data);
        return;
      }
    }
    frame = requestAnimationFrame(scan);
  }
  async function startCamera() {
    if (closed || phase !== 'idle' || !checkpoint.value) return;
    phase = 'starting';
    stage.hidden = false;
    checkpoint.disabled = true;
    next.hidden = true;
    clearTimeout(clearResult);
    result.replaceChildren();
    result.hidden = true;
    status.textContent = 'Requesting camera access...';
    start.hidden = true;
    stopButton.hidden = false;
    const current = ++generation;
    try {
      if (!window.isSecureContext) throw Object.assign(new Error(), { name: 'InsecureContext' });
      if (!navigator.mediaDevices?.getUserMedia || !window.jsQR) throw Object.assign(new Error(), { name: 'UnsupportedCamera' });
      const media = await navigator.mediaDevices.getUserMedia({ video: {
        facingMode: { ideal: 'environment' }, width: { ideal: 1280 }
      }, audio: false });
      if (current !== generation || closed) {
        media.getTracks().forEach(track => track.stop());
        return;
      }
      stream = media;
      video.srcObject = stream;
      $('viewfinder').hidden = false;
      await video.play();
      if (current !== generation || closed) return;
      const track = stream.getVideoTracks()[0];
      configureTorch(track);
      track.addEventListener('ended', () => {
        if (current !== generation) return;
        stopCamera();
        status.textContent = 'Camera disconnected. Start it again to continue.';
      });
      phase = 'scanning';
      idle.hidden = true;
      status.textContent = 'Align the QR code inside the camera view.';
      scan();
    } catch (error) {
      if (current !== generation || closed) return;
      stopCamera();
      const errors = {
        NotAllowedError: 'Camera permission was denied. Allow access in your browser and try again.',
        NotFoundError: 'No camera is available.',
        NotReadableError: 'The camera is unavailable or in use.',
        InsecureContext: 'Open this page over HTTPS to use the camera.',
        UnsupportedCamera: 'Browser camera scanning is unavailable.',
        NotSupportedError: 'Browser camera scanning is unavailable.',
      };
      status.textContent = errors[error.name] ?? 'Could not start the camera. Try again.';
    }
  }
  start.onclick = startCamera;
  next.onclick = startCamera;
  stopButton.onclick = () => { stopCamera(); status.textContent = 'Camera stopped.'; };
  torch.onclick = async () => {
    const track = torchTrack;
    const current = generation;
    if (!track || track.readyState !== 'live' || torchPending) return;
    const requested = !torchOn;
    torchPending = true;
    torch.disabled = true;
    try {
      await track.applyConstraints({ advanced: [{ torch: requested }] });
      if (current !== generation || track !== torchTrack || track.readyState !== 'live' || closed) return;
      const actual = track.getSettings?.()?.torch;
      if (typeof actual === 'boolean' && actual !== requested) throw new Error('Torch constraint was not applied.');
      torchOn = requested;
      torch.setAttribute('aria-pressed', String(torchOn));
      torch.textContent = torchOn ? 'Turn off torch' : 'Turn on torch';
    } catch {
      if (current === generation && track === torchTrack && !closed) status.textContent = 'The camera torch is unavailable.';
    } finally {
      if (current === generation && track === torchTrack && !closed) {
        torchPending = false;
        torch.disabled = false;
      }
    }
  };
  return () => {
    closed = true;
    clearTimeout(clearResult);
    result.replaceChildren();
    next.hidden = true;
    start.onclick = next.onclick = stopButton.onclick = torch.onclick = null;
    stopCamera();
  };
}

