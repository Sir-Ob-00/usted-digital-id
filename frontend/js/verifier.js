import { api, errorText } from './api.js';
import { $, identity } from './ui.js';
export function verifier() {
  const video = $('video');
  const result = $('scan-result');
  const start = $('start-camera');
  const stopButton = $('stop-camera');
  const torch = $('torch');
  const status = $('scan-status');
  const checkpoint = $('checkpoint');
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  let stream, generation = 0, frame, torchOn = false, closed = false, clearResult;
  let torchTrack, torchPending = false;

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
  status.textContent = 'Loading checkpointsâ€¦';
  api('/verifier/checkpoints').then(values => {
    if (closed) return;
    for (const value of values) checkpoint.add(new Option(value, value));
    start.disabled = !values.length;
    status.textContent = values.length ? '' : 'No checkpoints are configured.';
  }).catch(error => { if (!closed) status.textContent = errorText(error); });

  function stopCamera() {
    generation++;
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
    stopCamera();
    start.disabled = true;
    status.textContent = 'Checking credentialâ€¦';
    try {
      const data = await api('/verifier/scan', { method: 'POST', body: { token, checkpoint: checkpoint.value } });
      if (closed) return;
      const labels = {
        accepted: 'Access granted', expired: 'Expired code', invalid: 'Invalid token',
        already_used: 'Credential already used', inactive: 'Student account inactive', suspended: 'Account suspended'
      };
      const heading = document.createElement('h2');
      heading.textContent = labels[data.outcome];
      result.replaceChildren(heading);
      result.className = data.outcome === 'accepted' ? 'accepted' : 'denied';
      result.hidden = false;
      if (data.student) {
        const details = document.createElement('div');
        details.className = 'identity';
        identity(details, data.student, '/api/verifier/photo/' + data.attemptId);
        result.append(details);
      }
      clearResult = setTimeout(() => { result.replaceChildren(); result.hidden = true; }, 60_000);
      status.textContent = '';
    } catch (error) {
      if (!closed) status.textContent = errorText(error) + ' Ask for a fresh code before scanning again.';
    } finally {
      if (!closed) start.disabled = false;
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
  start.onclick = async () => {
    clearTimeout(clearResult);
    result.replaceChildren();
    result.hidden = true;
    status.textContent = 'Requesting camera accessâ€¦';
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
  };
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
    stopCamera();
  };
}

