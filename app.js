// 対応するBLE UARTサービスUUID
const HM10_SERVICE_UUID = '0000ffe0-0000-1000-8000-00805f9b34fb';
const HM10_CHAR_UUID    = '0000ffe1-0000-1000-8000-00805f9b34fb';

const NUS_SERVICE_UUID  = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_RX_CHAR_UUID  = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_TX_CHAR_UUID  = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';

let bleDevice = null;
let writeCharacteristic = null;
let isAutoMode = false;
let rxBuffer = '';

// 閾値（ローカルでも表示判定に使用）
let photoThreshold = 1500;
let distThreshold = 25;

const connectBtn = document.getElementById('connectBtn');
const statusBadge = document.getElementById('statusBadge');
const autoModeToggle = document.getElementById('autoModeToggle');
const modeText = document.getElementById('modeText');
const autoOverlay = document.getElementById('autoOverlay');
const manualControls = document.getElementById('manualControls');
const speedSlider = document.getElementById('speedSlider');
const speedValue = document.getElementById('speedValue');
const emergencyStopBtn = document.getElementById('emergencyStopBtn');
const motionBadge = document.getElementById('motionBadge');
const logBox = document.getElementById('logBox');
const clearLogBtn = document.getElementById('clearLogBtn');

const photoThresholdInput = document.getElementById('photoThresholdInput');
const distThresholdInput = document.getElementById('distThresholdInput');
const sendPhotoThBtn = document.getElementById('sendPhotoThBtn');
const sendDistThBtn = document.getElementById('sendDistThBtn');

function addLog(message, type = 'info') {
  const line = document.createElement('div');
  const time = new Date().toLocaleTimeString('ja-JP', { hour12: false });
  line.textContent = `[${time}] ${message}`;
  if (type === 'tx') line.style.color = '#60a5fa';
  if (type === 'rx') line.style.color = '#4ade80';
  if (type === 'err') line.style.color = '#f87171';
  logBox.appendChild(line);
  logBox.scrollTop = logBox.scrollHeight;
}

clearLogBtn.addEventListener('click', () => {
  logBox.innerHTML = '';
});

function setConnectedUI(connected) {
  if (connected) {
    statusBadge.textContent = `接続中: ${bleDevice.name || 'Arduino'}`;
    statusBadge.className = 'badge connected';
    connectBtn.textContent = '切断';
    emergencyStopBtn.disabled = false;
    sendPhotoThBtn.disabled = false;
    sendDistThBtn.disabled = false;
  } else {
    statusBadge.textContent = '未接続';
    statusBadge.className = 'badge disconnected';
    connectBtn.textContent = 'Bluetooth接続';
    emergencyStopBtn.disabled = true;
    sendPhotoThBtn.disabled = true;
    sendDistThBtn.disabled = true;
  }
}

function setAutoModeUI(auto) {
  isAutoMode = auto;
  if (auto) {
    modeText.textContent = '自律 (AUTO)';
    modeText.style.color = '#4ade80';
    autoOverlay.classList.remove('hidden');
    manualControls.classList.add('disabled');
  } else {
    modeText.textContent = '手動 (MANUAL)';
    modeText.style.color = '#f8fafc';
    autoOverlay.classList.add('hidden');
    manualControls.classList.remove('disabled');
  }
}

async function connectBLE() {
  if (!navigator.bluetooth) {
    alert('このブラウザはWeb Bluetoothに対応していません。iOSの場合はBluefy、PC/Androidの場合はChromeをご利用ください。');
    return;
  }

  try {
    addLog('Bluetoothデバイスを検索中...');
    bleDevice = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: [HM10_SERVICE_UUID, NUS_SERVICE_UUID]
    });

    bleDevice.addEventListener('gattserverdisconnected', onDisconnected);
    addLog(`接続中: ${bleDevice.name || '名称未設定'}`);

    const server = await bleDevice.gatt.connect();

    let service = null;
    try {
      service = await server.getPrimaryService(HM10_SERVICE_UUID);
      writeCharacteristic = await service.getCharacteristic(HM10_CHAR_UUID);
      await startNotifications(writeCharacteristic);
      addLog('HM-10互換サービスで接続しました');
    } catch {
      service = await server.getPrimaryService(NUS_SERVICE_UUID);
      writeCharacteristic = await service.getCharacteristic(NUS_RX_CHAR_UUID);
      try {
        const txChar = await service.getCharacteristic(NUS_TX_CHAR_UUID);
        await startNotifications(txChar);
      } catch {}
      addLog('Nordic UARTサービスで接続しました');
    }

    setConnectedUI(true);
    await sendCommand(isAutoMode ? 'A' : 'M');
    await sendCommand(`V${speedSlider.value}`);
    await sendCommand(`TP${photoThreshold}`);
    await sendCommand(`TD${distThreshold}`);
  } catch (error) {
    addLog(`接続エラー: ${error.message}`, 'err');
    setConnectedUI(false);
  }
}

async function startNotifications(characteristic) {
  try {
    await characteristic.startNotifications();
    characteristic.addEventListener('characteristicvaluechanged', (event) => {
      rxBuffer += new TextDecoder().decode(event.target.value);
      const lines = rxBuffer.split('\n');
      rxBuffer = lines.pop(); // 未完了の末尾は保持
      lines.forEach((line) => handleIncomingLine(line.trim()));
    });
  } catch {}
}

function handleIncomingLine(line) {
  if (!line) return;
  // センサーデータ形式: S:<p1>,<p2>,<p3>,<d1>,<d2>
  if (line.startsWith('S:')) {
    const parts = line.substring(2).split(',').map(Number);
    if (parts.length === 5 && parts.every((n) => !Number.isNaN(n))) {
      updateSensorDisplay(parts[0], parts[1], parts[2], parts[3], parts[4]);
    }
    return;
  }
  addLog(`RX: ${line}`, 'rx');
}

function updateSensorDisplay(p1, p2, p3, d1, d2) {
  updatePhotoCard('cardP1', 'valP1', 'stateP1', p1);
  updatePhotoCard('cardP2', 'valP2', 'stateP2', p2);
  updatePhotoCard('cardP3', 'valP3', 'stateP3', p3);
  updateDistCard('cardD1', 'valD1', 'stateD1', d1);
  updateDistCard('cardD2', 'valD2', 'stateD2', d2);
}

function updatePhotoCard(cardId, valId, stateId, val) {
  const card = document.getElementById(cardId);
  document.getElementById(valId).textContent = val;
  const triggered = val >= photoThreshold;
  card.classList.toggle('triggered', triggered);
  document.getElementById(stateId).textContent = triggered ? '白線反応' : '黒床';
}

function updateDistCard(cardId, valId, stateId, val) {
  const card = document.getElementById(cardId);
  document.getElementById(valId).textContent = `${val} cm`;
  const triggered = val > 0 && val <= distThreshold;
  card.classList.toggle('triggered', triggered);
  document.getElementById(stateId).textContent = triggered ? '障害物!' : 'クリア';
}

function onDisconnected() {
  addLog('Bluetoothが切断されました', 'err');
  writeCharacteristic = null;
  setConnectedUI(false);
}

connectBtn.addEventListener('click', () => {
  if (bleDevice && bleDevice.gatt.connected) {
    bleDevice.gatt.disconnect();
  } else {
    connectBLE();
  }
});

const cmdLabels = {
  F: '前進中',
  B: '後退中',
  L: '左折中',
  R: '右折中',
  S: '停止中'
};

function updateMotionBadge(cmd) {
  if (!motionBadge) return;
  if (cmd === 'S' || !cmd) {
    motionBadge.textContent = '停止中';
    motionBadge.classList.remove('moving');
  } else if (cmdLabels[cmd]) {
    motionBadge.textContent = cmdLabels[cmd];
    motionBadge.classList.add('moving');
  }
}

async function sendCommand(cmd) {
  if (!writeCharacteristic) return;
  try {
    const encoder = new TextEncoder();
    await writeCharacteristic.writeValue(encoder.encode(cmd + '\n'));
    addLog(`TX: ${cmd}`, 'tx');
    if (cmdLabels[cmd]) updateMotionBadge(cmd);
  } catch (error) {
    addLog(`送信エラー: ${error.message}`, 'err');
  }
}

// 閾値送信
sendPhotoThBtn.addEventListener('click', () => {
  const val = parseInt(photoThresholdInput.value, 10);
  if (Number.isNaN(val)) return;
  photoThreshold = val;
  sendCommand(`TP${val}`);
});

sendDistThBtn.addEventListener('click', () => {
  const val = parseInt(distThresholdInput.value, 10);
  if (Number.isNaN(val)) return;
  distThreshold = val;
  sendCommand(`TD${val}`);
});

// 自律モード切替
autoModeToggle.addEventListener('change', async (e) => {
  const auto = e.target.checked;
  setAutoModeUI(auto);
  await sendCommand(auto ? 'A' : 'M');
});

// 十字キー操作
document.querySelectorAll('.d-btn').forEach((btn) => {
  const cmd = btn.dataset.cmd;

  const startMove = (e) => {
    e.preventDefault();
    if (isAutoMode) return;
    btn.classList.add('active');
    updateMotionBadge(cmd);
    sendCommand(cmd);
  };

  const stopMove = (e) => {
    e.preventDefault();
    btn.classList.remove('active');
    if (isAutoMode || cmd === 'S') return;
    updateMotionBadge('S');
    sendCommand('S');
  };

  btn.addEventListener('mousedown', startMove);
  btn.addEventListener('touchstart', startMove, { passive: false });
  btn.addEventListener('mouseup', stopMove);
  btn.addEventListener('mouseleave', stopMove);
  btn.addEventListener('touchend', stopMove, { passive: false });
  btn.addEventListener('touchcancel', stopMove, { passive: false });
});

// WASD キーボード操作
const keyMap = {
  w: 'F',
  a: 'L',
  s: 'B',
  d: 'R',
  ' ': 'S'
};
let activeKey = null;

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  const key = e.key.toLowerCase();
  const cmd = keyMap[key];
  if (!cmd || e.repeat || isAutoMode) return;

  if (key === ' ') e.preventDefault();
  activeKey = key;
  const btn = document.querySelector(`.d-btn[data-cmd="${cmd}"]`);
  if (btn) btn.classList.add('active');
  updateMotionBadge(cmd);
  sendCommand(cmd);
});

window.addEventListener('keyup', (e) => {
  const key = e.key.toLowerCase();
  const cmd = keyMap[key];
  if (!cmd) return;

  const btn = document.querySelector(`.d-btn[data-cmd="${cmd}"]`);
  if (btn) btn.classList.remove('active');

  if (activeKey === key && cmd !== 'S' && !isAutoMode) {
    activeKey = null;
    updateMotionBadge('S');
    sendCommand('S');
  }
});

// 画面からフォーカスが外れたら安全のため自動停止
window.addEventListener('blur', () => {
  if (activeKey && !isAutoMode) {
    activeKey = null;
    document.querySelectorAll('.d-btn.active').forEach((b) => b.classList.remove('active'));
    updateMotionBadge('S');
    sendCommand('S');
  }
});

// 速度変更
speedSlider.addEventListener('input', (e) => {
  speedValue.textContent = e.target.value;
});

speedSlider.addEventListener('change', (e) => {
  sendCommand(`V${e.target.value}`);
});

// 緊急停止
emergencyStopBtn.addEventListener('click', async () => {
  if (isAutoMode) {
    autoModeToggle.checked = false;
    setAutoModeUI(false);
    await sendCommand('M');
  }
  await sendCommand('S');
});
