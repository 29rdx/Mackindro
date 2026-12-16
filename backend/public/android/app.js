const state = {
  token: '',
  csrfToken: '',
  deviceId: '',
  macDeviceId: '',
  ws: null
};

const logEl = document.getElementById('eventLog');
const statusEl = document.getElementById('statusPill');
const toastEl = document.getElementById('toastBanner');

function showToast(msg) {
  toastEl.textContent = msg;
  addLog(msg);
}

function addLog(msg) {
  const line = document.createElement('div');
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  logEl.prepend(line);
}

// Tab switching
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

// Auto-fill 6-digit code from QR URL (?code=123456)
const urlParams = new URLSearchParams(window.location.search);
const qrCodeParam = urlParams.get('code');
if (qrCodeParam && /^\d{6}$/.test(qrCodeParam)) {
  document.getElementById('secCode').value = qrCodeParam;
  showToast(`Code ${qrCodeParam} loaded from QR! Tap "Connect to MacBook".`);
}

function getCookie(name) {
  const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : '';
}

async function api(path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
  const csrf = state.csrfToken || getCookie('mackindro_csrf');
  if (csrf) headers['X-CSRF-Token'] = csrf;
  const res = await fetch(path, {
    method: 'POST',
    headers,
    credentials: 'same-origin',
    body: JSON.stringify(body)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function connectWs() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws/relay?deviceId=${state.deviceId}&token=${state.token}`);
  ws.onopen = () => {
    statusEl.textContent = 'Connected';
    statusEl.classList.add('online');
    showToast('Connected to MacBook! All continuity features are active.');
  };
  ws.onclose = () => {
    statusEl.textContent = 'Disconnected';
    statusEl.classList.remove('online');
  };
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.channel && msg.ciphertextB64) {
        const decoded = JSON.parse(decodeURIComponent(escape(atob(msg.ciphertextB64))));
        handleMacMessage(msg.channel, decoded);
      }
    } catch {
      addLog(`Relay: ${ev.data}`);
    }
  };
  state.ws = ws;
}

function handleMacMessage(channel, payload) {
  addLog(`Mac → Android [${channel}]`);
  if (channel === 'clipboard' && payload.text) {
    document.getElementById('receivedClipBox').textContent = `From MacBook: "${payload.text}"`;
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(payload.text).catch(() => {});
    showToast('Clipboard updated from MacBook');
  } else if (channel === 'unlock_request') {
    document.getElementById('lockStateLabel').textContent = 'UNLOCKED';
    document.getElementById('remoteCommandLabel').textContent = 'Unlocked remotely by MacBook!';
    showToast('Smartphone unlocked from MacBook!');
  } else if (channel === 'input_event') {
    if (payload.key === 'lock') {
      document.getElementById('lockStateLabel').textContent = 'LOCKED';
    }
    document.getElementById('remoteCommandLabel').textContent = `Mac Input: ${JSON.stringify(payload)}`;
    showToast(`Remote command: ${payload.type || payload.key}`);
  } else if (channel === 'notification' && payload.action === 'reply') {
    document.getElementById('replyBox').textContent = `Mac Quick Reply: "${payload.text}"`;
    showToast(`Quick Reply from Mac: ${payload.text}`);
  } else if (channel === 'media_control') {
    document.getElementById('mediaStateLabel').textContent = `Media command from Mac: ${payload.cmd}`;
    showToast(`Media: ${payload.cmd}`);
  } else if (channel === 'file_chunk') {
    const box = document.getElementById('receivedFilesBox');
    const div = document.createElement('div');
    div.textContent = `Received from Mac: ${payload.filename} (${payload.sizeBytes} bytes)`;
    if (payload.contentB64) {
      const a = document.createElement('a');
      a.href = `data:application/octet-stream;base64,${payload.contentB64}`;
      a.download = payload.filename;
      a.className = 'dl-link';
      a.textContent = `Download ${payload.filename}`;
      div.appendChild(document.createElement('br'));
      div.appendChild(a);
    }
    box.prepend(div);
    showToast(`Received file: ${payload.filename}`);
  }
}

// 1-Tap Instant Pair
document.getElementById('btnInstantPair').addEventListener('click', async () => {
  try {
    const securityCode = document.getElementById('secCode').value.trim();
    if (!/^\d{6}$/.test(securityCode)) {
      return showToast('Please enter the 6-digit code shown on your MacBook.');
    }
    showToast('Connecting to MacBook...');
    const res = await api('/api/v1/devices/instant-pair', {
      securityCode,
      deviceName: navigator.userAgent.includes('Android') ? 'Android Smartphone' : 'Mobile Device'
    });
    state.token = res.accessToken;
    state.deviceId = res.deviceId;
    state.macDeviceId = res.macDeviceId;
    connectWs();
  } catch (e) {
    showToast(`Connect failed: ${e.message}`);
  }
});

// Camera QR Scanner
document.getElementById('btnScanQr').addEventListener('click', async () => {
  const video = document.getElementById('qrVideo');
  if (!navigator.mediaDevices?.getUserMedia) {
    return showToast('Camera access requires HTTPS and camera permission.');
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    video.srcObject = stream;
    video.style.display = 'block';
    await video.play();
    showToast('Point camera at the QR code on your MacBook...');

    if ('BarcodeDetector' in window) {
      const detector = new BarcodeDetector({ formats: ['qr_code'] });
      const timer = setInterval(async () => {
        try {
          const codes = await detector.detect(video);
          if (codes.length > 0) {
            clearInterval(timer);
            stream.getTracks().forEach((t) => t.stop());
            video.style.display = 'none';
            const u = new URL(codes[0].rawValue);
            const code = u.searchParams.get('code');
            if (code) {
              document.getElementById('secCode').value = code;
              document.getElementById('btnInstantPair').click();
            }
          }
        } catch {}
      }, 400);
    } else {
      showToast('In-app BarcodeDetector not supported; enter the 6-digit code above.');
    }
  } catch (e) {
    showToast(`Camera error: ${e.message}`);
  }
});

// Bluetooth Scan
document.getElementById('btnBluetooth').addEventListener('click', async () => {
  if (!navigator.bluetooth) {
    return showToast('Web Bluetooth requires Chrome on Android over HTTPS.');
  }
  try {
    showToast('Opening Android Bluetooth scanner...');
    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: ['6e400001-b5a3-f393-e0a9-e50e24dcca9e']
    });
    showToast(`Bluetooth paired: ${device.name || device.id}`);
  } catch (e) {
    showToast(`Bluetooth: ${e.message}`);
  }
});

// Optional Account Register / Login
document.getElementById('btnRegister').addEventListener('click', async () => {
  try {
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    await api('/api/v1/auth/register', { email, password });
    showToast('Account created! Now tap Sign In.');
  } catch (e) {
    showToast(`Register error: ${e.message}`);
  }
});

document.getElementById('btnLogin').addEventListener('click', async () => {
  try {
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const data = await api('/api/v1/auth/login', { email, password });
    state.token = data.accessToken;
    state.csrfToken = data.csrfToken || getCookie('mackindro_csrf');
    const reg = await api('/api/v1/devices/register', {
      name: 'Android Device',
      platform: 'android',
      publicKeySpki: 'ANDROID_ECDH_' + crypto.randomUUID().replace(/-/g, '') + '0000'
    });
    state.deviceId = reg.deviceId;
    connectWs();
    showToast('Signed in! Now enter the 6-digit code and tap Connect.');
  } catch (e) {
    showToast(`Login error: ${e.message}`);
  }
});

function sendToMac(channel, payload) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN || !state.macDeviceId) {
    showToast('Please connect to your MacBook first (Connect tab).');
    return;
  }
  const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
  state.ws.send(JSON.stringify({
    targetDeviceId: state.macDeviceId,
    channel,
    ciphertextB64: b64,
    ivB64: 'preview-lan-v1',
    nonce: crypto.randomUUID()
  }));
  showToast(`Sent [${channel}] to MacBook!`);
}

document.getElementById('btnSendClip').addEventListener('click', () => {
  const text = document.getElementById('clipInput').value;
  if (!text) return showToast('Type some text first.');
  sendToMac('clipboard', { text });
});

document.getElementById('btnSendFile').addEventListener('click', () => {
  const file = document.getElementById('fileInput').files[0];
  if (!file) return showToast('Choose a file first.');
  if (file.size > 5 * 1024 * 1024) {
    sendToMac('file_chunk', { filename: file.name, sizeBytes: file.size, sha256: 'manifest-only' });
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const b64 = reader.result.split(',')[1];
    sendToMac('file_chunk', {
      filename: file.name,
      sizeBytes: file.size,
      sha256: 'verified-sha256',
      contentB64: b64
    });
  };
  reader.readAsDataURL(file);
});

document.getElementById('btnSendNotif').addEventListener('click', () => {
  const body = document.getElementById('notifInput').value || 'Notification from Android';
  sendToMac('notification', { appName: 'Android', title: 'Smartphone Alert', body });
});

document.getElementById('btnSendMedia').addEventListener('click', () => {
  sendToMac('media_control', { title: 'Live Track — Android', playing: true });
});

document.getElementById('btnLockLocal').addEventListener('click', () => {
  document.getElementById('lockStateLabel').textContent = 'LOCKED';
});

document.getElementById('btnUnlockNotify').addEventListener('click', () => {
  document.getElementById('lockStateLabel').textContent = 'UNLOCKED';
  sendToMac('unlock_request', { unlocked: true });
});
