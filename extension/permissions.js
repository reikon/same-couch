const btnGrantBoth = document.getElementById('btn-grant-both');
const btnGrantAudio = document.getElementById('btn-grant-audio');
const statusEl = document.getElementById('perm-status');

function setStatus(text, isError = false) {
  statusEl.hidden = false;
  statusEl.textContent = text;
  statusEl.style.color = isError ? 'var(--danger-text)' : 'var(--status-connected)';
}

function setButtonsDisabled(disabled) {
  btnGrantBoth.disabled = disabled;
  btnGrantAudio.disabled = disabled;
}

async function requestPermission(constraints, label) {
  setButtonsDisabled(true);
  setStatus(`Requesting ${label}...`);

  try {
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    // Stop tracks immediately — sidebar.js will re-acquire when joining the room.
    for (const track of stream.getTracks()) {
      track.stop();
    }

    const grantedAt = Date.now();
    try {
      await chrome.storage.local.set({ permissionsGrantedAt: grantedAt });
    } catch {
      // Ignore if storage unavailable.
    }

    if (typeof BroadcastChannel === 'function') {
      const channel = new BroadcastChannel('same-couch-permissions');
      channel.postMessage({ granted: true, grantedAt });
      channel.close();
    }

    setStatus('All set! You can close this tab and return to Plex — Same Couch will retry automatically.');
  } catch (err) {
    setButtonsDisabled(false);
    const name = err?.name || 'Error';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      setStatus(
        'Permission was blocked. Check the camera icon in Chrome’s address bar, allow access, and click again.',
        true
      );
    } else if (name === 'NotFoundError') {
      setStatus('No matching camera or microphone device was found.', true);
    } else {
      setStatus(`Could not enable access (${name}). Please try again.`, true);
    }
  }
}

btnGrantBoth.addEventListener('click', () => {
  requestPermission({ video: true, audio: true }, 'camera and microphone');
});

btnGrantAudio.addEventListener('click', () => {
  requestPermission({ video: false, audio: true }, 'microphone');
});
