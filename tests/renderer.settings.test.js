const STORAGE_KEY = 'voice-to-text.settings.v1';

const mountRendererDom = () => {
  document.body.innerHTML = `
    <div id="recordShell"></div>
    <button id="recordButton" type="button">开始录音</button>
    <div id="resultText"></div>
    <div id="statusText"></div>
    <button id="copyButton" type="button">复制</button>
    <button id="clearButton" type="button">清空</button>

    <button id="settingsButton" type="button" aria-expanded="false">设置</button>
    <div id="settingsPanel" hidden>
      <label><input type="radio" name="recognitionMode" value="cloud" checked />云端</label>
      <label><input type="radio" name="recognitionMode" value="local" />本地</label>
      <div id="apiKeyRow">
        <input id="apiKeyInput" />
      </div>
      <select id="languageSelect">
        <option value="zh">中文</option>
        <option value="en">英文</option>
        <option value="auto">自动检测</option>
      </select>
      <button id="saveSettingsButton" type="button">保存设置</button>
    </div>

    <span id="modeLabel"></span>

    <div id="voiceMeter" data-speaking="false">
      <span class="voice-bar"></span>
      <span class="voice-bar"></span>
      <span class="voice-bar"></span>
      <span class="voice-bar"></span>
      <span class="voice-bar"></span>
      <span class="voice-bar"></span>
      <span class="voice-bar"></span>
    </div>
  `;
};

const loadRenderer = async () => {
  vi.resetModules();
  await import('../src/renderer.js');
};

describe('settings panel behavior', () => {
  beforeEach(() => {
    localStorage.clear();
    mountRendererDom();
  });

  it('toggles settings panel by clicking settings button', async () => {
    await loadRenderer();

    const settingsButton = document.querySelector('#settingsButton');
    const settingsPanel = document.querySelector('#settingsPanel');

    expect(settingsPanel.hidden).toBe(true);

    settingsButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(settingsPanel.hidden).toBe(false);

    settingsButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(settingsPanel.hidden).toBe(true);
  });

  it('closes panel when clicking outside', async () => {
    await loadRenderer();

    const settingsButton = document.querySelector('#settingsButton');
    const settingsPanel = document.querySelector('#settingsPanel');

    settingsButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(settingsPanel.hidden).toBe(false);

    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(settingsPanel.hidden).toBe(true);
  });

  it('persists settings and restores after reload', async () => {
    await loadRenderer();

    const settingsButton = document.querySelector('#settingsButton');
    const localMode = document.querySelector(
      'input[name="recognitionMode"][value="local"]',
    );
    const languageSelect = document.querySelector('#languageSelect');
    const apiKeyInput = document.querySelector('#apiKeyInput');
    const saveButton = document.querySelector('#saveSettingsButton');

    settingsButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    localMode.checked = true;
    localMode.dispatchEvent(new Event('change', { bubbles: true }));

    languageSelect.value = 'en';
    languageSelect.dispatchEvent(new Event('change', { bubbles: true }));

    apiKeyInput.value = 'sk-test-local';
    apiKeyInput.dispatchEvent(new Event('input', { bubbles: true }));
    saveButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    const savedRaw = localStorage.getItem(STORAGE_KEY);
    expect(savedRaw).toBeTruthy();
    expect(JSON.parse(savedRaw)).toEqual({
      mode: 'local',
      language: 'en',
      apiKey: 'sk-test-local',
    });

    mountRendererDom();
    localStorage.setItem(STORAGE_KEY, savedRaw);
    await loadRenderer();

    expect(document.querySelector('#modeLabel').textContent).toBe('本地');
    expect(document.querySelector('#languageSelect').value).toBe('en');
    expect(document.querySelector('#apiKeyInput').value).toBe('sk-test-local');
    expect(document.querySelector('#apiKeyRow').hidden).toBe(true);
  });
});
