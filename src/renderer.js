const recordButton = document.querySelector('#recordButton');
const recordShell = document.querySelector('#recordShell');
const resultText = document.querySelector('#resultText');
const statusText = document.querySelector('#statusText');
const copyButton = document.querySelector('#copyButton');
const clearButton = document.querySelector('#clearButton');
const settingsButton = document.querySelector('#settingsButton');
const settingsPanel = document.querySelector('#settingsPanel');
const modeLabel = document.querySelector('#modeLabel');
const modeInputs = document.querySelectorAll('input[name="recognitionMode"]');
const apiKeyRow = document.querySelector('#apiKeyRow');
const apiKeyInput = document.querySelector('#apiKeyInput');
const languageSelect = document.querySelector('#languageSelect');
const saveSettingsButton = document.querySelector('#saveSettingsButton');
const voiceMeter = document.querySelector('#voiceMeter');
const voiceBars = Array.from(document.querySelectorAll('.voice-bar'));

const PLACEHOLDER_TEXT = '点击开始录音后，这里会显示识别文字。';
const SETTINGS_STORAGE_KEY = 'voice-to-text.settings.v1';
const API_KEY_ENV_NAME = 'OPENAI_API_KEY';

let mediaStream = null;
let mediaRecorder = null;
let audioChunks = [];
let isRecording = false;
let isProcessing = false;
let recognitionMode = 'cloud';
let recognitionLanguage = 'zh';
let cloudApiKey = '';
let audioContext = null;
let analyserNode = null;
let analyserData = null;
let sourceNode = null;
let meterAnimationId = 0;

const modeNames = {
  cloud: '云端',
  local: '本地',
};

const languageNames = {
  zh: '中文',
  en: '英文',
  auto: '自动检测',
};

const normalizeMode = (mode) => (mode === 'local' ? 'local' : 'cloud');

const normalizeLanguage = (language) => {
  if (language === 'zh' || language === 'en' || language === 'auto') {
    return language;
  }

  return 'zh';
};

const loadSettings = () => {
  try {
    const settingsRaw = localStorage.getItem(SETTINGS_STORAGE_KEY);

    if (!settingsRaw) {
      return {
        mode: 'cloud',
        language: 'zh',
        apiKey: '',
      };
    }

    const parsed = JSON.parse(settingsRaw);

    return {
      mode: normalizeMode(parsed?.mode),
      language: normalizeLanguage(parsed?.language),
      apiKey: typeof parsed?.apiKey === 'string' ? parsed.apiKey : '',
    };
  } catch (error) {
    console.warn('加载本地设置失败，使用默认配置。', error);
    return {
      mode: 'cloud',
      language: 'zh',
      apiKey: '',
    };
  }
};

const saveSettings = () => {
  try {
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({
        mode: recognitionMode,
        language: recognitionLanguage,
        apiKey: cloudApiKey,
      }),
    );
  } catch (error) {
    console.warn('保存设置到 localStorage 失败。', error);
  }
};

const stopVoiceMeter = async () => {
  if (meterAnimationId) {
    cancelAnimationFrame(meterAnimationId);
    meterAnimationId = 0;
  }

  voiceMeter.classList.remove('is-active');
  voiceMeter.dataset.speaking = 'false';

  voiceBars.forEach((bar) => {
    bar.style.transform = 'scaleY(0.16)';
  });

  if (sourceNode) {
    sourceNode.disconnect();
    sourceNode = null;
  }

  if (analyserNode) {
    analyserNode.disconnect();
    analyserNode = null;
  }

  if (audioContext) {
    try {
      await audioContext.close();
    } catch (error) {
      console.warn('关闭音频分析上下文失败。', error);
    }
    audioContext = null;
  }

  analyserData = null;
};

const animateVoiceMeter = () => {
  if (!analyserNode || !analyserData || !isRecording) {
    return;
  }

  analyserNode.getByteFrequencyData(analyserData);

  const average =
    analyserData.reduce((sum, value) => sum + value, 0) /
    analyserData.length;
  const normalizedLevel = Math.min(1, average / 90);
  const speaking = normalizedLevel > 0.08;

  voiceMeter.dataset.speaking = speaking ? 'true' : 'false';

  const bandSize = Math.floor(analyserData.length / voiceBars.length);

  voiceBars.forEach((bar, index) => {
    const bandStart = index * bandSize;
    const bandEnd = Math.min(analyserData.length, bandStart + bandSize);

    let bandSum = 0;
    for (let i = bandStart; i < bandEnd; i += 1) {
      bandSum += analyserData[i];
    }

    const bandAverage = bandEnd > bandStart ? bandSum / (bandEnd - bandStart) : 0;
    const bandLevel = Math.max(normalizedLevel, Math.min(1, bandAverage / 255));
    const minScale = speaking ? 0.26 : 0.12;
    const scale = Math.min(1, minScale + bandLevel * 1.25);

    bar.style.transform = `scaleY(${scale.toFixed(3)})`;
  });

  meterAnimationId = requestAnimationFrame(animateVoiceMeter);
};

const startVoiceMeter = async () => {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;

  if (!AudioContextClass || !mediaStream) {
    return;
  }

  await stopVoiceMeter();

  audioContext = new AudioContextClass();

  if (audioContext.state === 'suspended') {
    await audioContext.resume();
  }

  analyserNode = audioContext.createAnalyser();
  analyserNode.fftSize = 256;
  analyserNode.smoothingTimeConstant = 0.85;
  analyserData = new Uint8Array(analyserNode.frequencyBinCount);

  sourceNode = audioContext.createMediaStreamSource(mediaStream);
  sourceNode.connect(analyserNode);

  voiceMeter.classList.add('is-active');
  meterAnimationId = requestAnimationFrame(animateVoiceMeter);
};

const getRecorderMimeType = () => {
  if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
    return 'audio/webm;codecs=opus';
  }

  if (MediaRecorder.isTypeSupported('audio/webm')) {
    return 'audio/webm';
  }

  return '';
};

const setStatus = (message, isError = false) => {
  statusText.textContent = message;
  statusText.classList.toggle('is-error', isError);
};

const setResult = (text) => {
  if (!text) {
    resultText.textContent = PLACEHOLDER_TEXT;
    resultText.classList.add('is-placeholder');
    return;
  }

  resultText.textContent = text;
  resultText.classList.remove('is-placeholder');
};

const syncSettingsUI = () => {
  modeLabel.textContent = modeNames[recognitionMode] || recognitionMode;

  modeInputs.forEach((input) => {
    input.checked = input.value === recognitionMode;
  });

  languageSelect.value = recognitionLanguage;
  apiKeyInput.value = cloudApiKey;
  apiKeyRow.hidden = recognitionMode !== 'cloud';
  apiKeyInput.disabled = recognitionMode !== 'cloud';
};

const refreshRecordButton = () => {
  if (isProcessing) {
    recordButton.textContent = '处理中...';
    recordButton.disabled = true;
    recordButton.classList.remove('is-recording');
    recordShell.classList.remove('is-recording');
    return;
  }

  recordButton.disabled = false;

  if (isRecording) {
    recordButton.textContent = '停止录音';
    recordButton.classList.add('is-recording');
    recordShell.classList.add('is-recording');
  } else {
    recordButton.textContent = '开始录音';
    recordButton.classList.remove('is-recording');
    recordShell.classList.remove('is-recording');
  }
};

const setRecognitionMode = (mode, options = {}) => {
  const { persist = false, announce = false } = options;

  recognitionMode = normalizeMode(mode);
  modeLabel.textContent = modeNames[recognitionMode] || recognitionMode;
  modeInputs.forEach((input) => {
    input.checked = input.value === recognitionMode;
  });
  apiKeyRow.hidden = recognitionMode !== 'cloud';
  apiKeyInput.disabled = recognitionMode !== 'cloud';

  if (persist) {
    saveSettings();
  }

  if (announce) {
    setStatus(`识别模式已切换为${modeNames[recognitionMode]}。`);
  }
};

const setLanguage = (language, options = {}) => {
  const { persist = false, announce = false } = options;

  recognitionLanguage = normalizeLanguage(language);
  languageSelect.value = recognitionLanguage;

  if (persist) {
    saveSettings();
  }

  if (announce) {
    setStatus(`识别语言已切换为${languageNames[recognitionLanguage]}。`);
  }
};

const setCloudApiKey = (apiKey, options = {}) => {
  const { persist = false, syncInput = false } = options;

  cloudApiKey = typeof apiKey === 'string' ? apiKey.trim() : '';

  if (syncInput) {
    apiKeyInput.value = cloudApiKey;
  }

  if (persist) {
    saveSettings();
  }
};

const closeSettingsPanel = () => {
  settingsPanel.hidden = true;
  settingsButton.setAttribute('aria-expanded', 'false');
};

const openSettingsPanel = () => {
  settingsPanel.hidden = false;
  settingsButton.setAttribute('aria-expanded', 'true');
};

const stopStreamTracks = () => {
  if (!mediaStream) {
    return;
  }

  mediaStream.getTracks().forEach((track) => track.stop());
  mediaStream = null;
};

const extractRecognizedText = (result) => {
  if (typeof result === 'string') {
    return result.trim();
  }

  if (result && typeof result === 'object') {
    if (typeof result.text === 'string') {
      return result.text.trim();
    }

    if (typeof result.result === 'string') {
      return result.result.trim();
    }

    if (result.data && typeof result.data.text === 'string') {
      return result.data.text.trim();
    }
  }

  return '';
};

const sendAudioForRecognition = async (audioBuffer) => {
  if (!window.electronAPI || typeof window.electronAPI.sendAudio !== 'function') {
    throw new Error('preload 未暴露 window.electronAPI.sendAudio');
  }

  return window.electronAPI.sendAudio(audioBuffer, {
    mode: recognitionMode,
    language: recognitionLanguage,
    apiKey: cloudApiKey || undefined,
    apiKeyEnvName: API_KEY_ENV_NAME,
  });
};

const fallbackCopyText = async (text) => {
  const hiddenTextArea = document.createElement('textarea');
  hiddenTextArea.value = text;
  hiddenTextArea.setAttribute('readonly', 'true');
  hiddenTextArea.style.position = 'fixed';
  hiddenTextArea.style.opacity = '0';
  hiddenTextArea.style.pointerEvents = 'none';
  document.body.appendChild(hiddenTextArea);
  hiddenTextArea.select();
  hiddenTextArea.setSelectionRange(0, hiddenTextArea.value.length);
  const copied = document.execCommand('copy');
  document.body.removeChild(hiddenTextArea);
  return copied;
};

const handleRecordingStop = async () => {
  try {
    if (!audioChunks.length) {
      setStatus('没有采集到音频数据，请重试。', true);
      return;
    }

    const blob = new Blob(audioChunks, { type: 'audio/webm' });
    const audioBuffer = await blob.arrayBuffer();

    setStatus(
      recognitionMode === 'local'
        ? '本地识别处理中（首次可能需要 1-3 分钟，用于模型初始化）...'
        : '识别中，请稍候...',
    );
    const recognitionResult = await sendAudioForRecognition(audioBuffer);
    const recognizedText = extractRecognizedText(recognitionResult);

    if (recognizedText) {
      setResult(recognizedText);
      setStatus(`识别完成（${modeNames[recognitionMode]}模式）`);
    } else {
      setStatus('识别完成，但未返回文本内容。', true);
    }
  } catch (error) {
    console.error(error);
    setStatus(`识别失败：${error.message || '未知错误'}`, true);
  } finally {
    audioChunks = [];
    mediaRecorder = null;
    await stopVoiceMeter();
    stopStreamTracks();
    isProcessing = false;
    refreshRecordButton();
  }
};

const startRecording = async () => {
  if (isRecording || isProcessing) {
    return;
  }

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    setStatus('当前环境不支持麦克风录音。', true);
    return;
  }

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorderMimeType = getRecorderMimeType();
    mediaRecorder = recorderMimeType
      ? new MediaRecorder(mediaStream, { mimeType: recorderMimeType })
      : new MediaRecorder(mediaStream);

    audioChunks = [];

    mediaRecorder.addEventListener('dataavailable', (event) => {
      if (event.data && event.data.size > 0) {
        audioChunks.push(event.data);
      }
    });

    mediaRecorder.addEventListener('stop', handleRecordingStop);

    mediaRecorder.start();

    isRecording = true;
    refreshRecordButton();
    await startVoiceMeter();
    setStatus(`正在录音（${modeNames[recognitionMode]}模式）...`);
  } catch (error) {
    console.error(error);
    setStatus(`无法开始录音：${error.message || '请检查麦克风权限'}`, true);
    await stopVoiceMeter();
    stopStreamTracks();
  }
};

const stopRecording = () => {
  if (!isRecording || !mediaRecorder || mediaRecorder.state === 'inactive') {
    return;
  }

  mediaRecorder.stop();
  isRecording = false;
  isProcessing = true;
  void stopVoiceMeter();
  refreshRecordButton();
  setStatus('录音已停止，正在准备识别...');
};

const toggleRecording = () => {
  if (isRecording) {
    stopRecording();
    return;
  }

  startRecording();
};

recordButton.addEventListener('click', toggleRecording);

settingsButton.addEventListener('click', (event) => {
  event.stopPropagation();

  if (settingsPanel.hidden) {
    openSettingsPanel();
  } else {
    closeSettingsPanel();
  }
});

modeInputs.forEach((input) => {
  input.addEventListener('change', (event) => {
    if (!event.target.checked) {
      return;
    }

    setRecognitionMode(event.target.value, { persist: false, announce: true });
  });
});

languageSelect.addEventListener('change', (event) => {
  setLanguage(event.target.value, { persist: false, announce: true });
});

apiKeyInput.addEventListener('input', (event) => {
  setCloudApiKey(event.target.value, { persist: false, syncInput: false });
});

apiKeyInput.addEventListener('change', () => {
  setStatus(`API Key 已更新，点击“保存设置”后写入本地；留空将使用 ${API_KEY_ENV_NAME}。`);
});

saveSettingsButton.addEventListener('click', () => {
  saveSettings();
  closeSettingsPanel();
  setStatus('识别设置已保存到本地。');
});

document.addEventListener('click', (event) => {
  if (settingsPanel.hidden) {
    return;
  }

  const clickInsidePanel = settingsPanel.contains(event.target);
  const clickOnButton = settingsButton.contains(event.target);

  if (!clickInsidePanel && !clickOnButton) {
    closeSettingsPanel();
  }
});

copyButton.addEventListener('click', async () => {
  const text = resultText.textContent.trim();

  if (!text || text === PLACEHOLDER_TEXT) {
    setStatus('没有可复制的识别内容。', true);
    return;
  }

  try {
    if (
      window.electronAPI &&
      typeof window.electronAPI.copyText === 'function'
    ) {
      const copied = await window.electronAPI.copyText(text);
      if (!copied) {
        throw new Error('主进程剪贴板写入失败。');
      }
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const copied = await fallbackCopyText(text);
      if (!copied) {
        throw new Error('浏览器复制回退失败。');
      }
    }

    setStatus('识别文字已复制到剪贴板。');
  } catch (error) {
    console.error(error);
    setStatus('复制失败，请重试或检查系统剪贴板权限。', true);
  }
});

clearButton.addEventListener('click', () => {
  setResult('');
  setStatus('识别结果已清空。');
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !settingsPanel.hidden) {
    closeSettingsPanel();
  }
});

const initialSettings = loadSettings();
recognitionMode = initialSettings.mode;
recognitionLanguage = initialSettings.language;
cloudApiKey = initialSettings.apiKey;
syncSettingsUI();

refreshRecordButton();
setStatus('准备就绪');
