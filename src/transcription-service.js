import fs from 'node:fs';
import path from 'node:path';

export const WHISPER_API_URL = 'https://api.openai.com/v1/audio/transcriptions';
export const DEFAULT_API_ENV_NAME = 'OPENAI_API_KEY';
export const DEFAULT_CONFIG_FILE_NAME = 'voice-to-text.config.json';

export const normalizeRecognitionOptions = (options = {}) => {
  const mode = options?.mode === 'local' ? 'local' : 'cloud';
  const languageOptions = ['zh', 'en', 'auto'];
  const language = languageOptions.includes(options?.language)
    ? options.language
    : 'zh';
  const apiKey = typeof options?.apiKey === 'string' ? options.apiKey.trim() : '';
  const apiKeyEnvName =
    typeof options?.apiKeyEnvName === 'string' && options.apiKeyEnvName.trim()
      ? options.apiKeyEnvName.trim()
      : DEFAULT_API_ENV_NAME;
  const timeoutMs =
    Number.isFinite(options?.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : 45000;

  return {
    mode,
    language,
    apiKey,
    apiKeyEnvName,
    timeoutMs,
  };
};

const normalizeAudioBuffer = (audioInput) => {
  if (audioInput instanceof ArrayBuffer) {
    return audioInput;
  }

  if (ArrayBuffer.isView(audioInput)) {
    return audioInput.buffer.slice(
      audioInput.byteOffset,
      audioInput.byteOffset + audioInput.byteLength,
    );
  }

  if (Buffer.isBuffer(audioInput)) {
    return audioInput.buffer.slice(
      audioInput.byteOffset,
      audioInput.byteOffset + audioInput.byteLength,
    );
  }

  throw new Error('音频数据格式不正确，必须是 ArrayBuffer 或可转换的二进制类型。');
};

const readKeyFromConfigFile = ({ filePath, envName, fsModule }) => {
  if (!fsModule.existsSync(filePath)) {
    return '';
  }

  try {
    const rawConfig = fsModule.readFileSync(filePath, 'utf8');
    const config = JSON.parse(rawConfig);
    const candidate =
      config[envName] ??
      config.OPENAI_API_KEY ??
      config.openaiApiKey ??
      config.apiKey;

    return typeof candidate === 'string' ? candidate.trim() : '';
  } catch (error) {
    console.warn(`读取配置文件失败 (${filePath}):`, error);
    return '';
  }
};

const resolveApiKey = ({
  options,
  env,
  configPaths,
  fsModule,
}) => {
  if (options.apiKey) {
    return options.apiKey;
  }

  const keyFromEnv = env?.[options.apiKeyEnvName];
  if (typeof keyFromEnv === 'string' && keyFromEnv.trim()) {
    return keyFromEnv.trim();
  }

  for (const configPath of configPaths) {
    const keyFromConfig = readKeyFromConfigFile({
      filePath: configPath,
      envName: options.apiKeyEnvName,
      fsModule,
    });

    if (keyFromConfig) {
      return keyFromConfig;
    }
  }

  throw new Error(
    `未找到 API Key。请设置环境变量 ${options.apiKeyEnvName} 或在配置文件中提供。`,
  );
};

const readErrorBody = async (response) => {
  try {
    return await response.text();
  } catch {
    return '';
  }
};

const mapHttpError = (status, body) => {
  if (status === 401) {
    return `Whisper API 认证失败 (401): ${body || '请检查 API Key'}`;
  }

  if (status === 429) {
    return `Whisper API 触发限流 (429): ${body || '请稍后重试'}`;
  }

  return `Whisper API 请求失败 (${status}): ${body || '未知错误'}`;
};

export const transcribeWithWhisper = async (
  audioInput,
  recognitionOptions = {},
  runtimeOptions = {},
) => {
  const options = normalizeRecognitionOptions(recognitionOptions);
  const fetchFn = runtimeOptions.fetchFn ?? fetch;
  const fsModule = runtimeOptions.fsModule ?? fs;
  const env = runtimeOptions.env ?? process.env;
  const configPaths =
    runtimeOptions.configPaths ??
    [
      path.join(process.cwd(), DEFAULT_CONFIG_FILE_NAME),
    ];

  if (options.mode === 'local') {
    throw new Error('本地模型模式暂未实现，请切换到云端 API。');
  }

  if (typeof fetchFn !== 'function') {
    throw new Error('当前 Node 运行时不支持 fetch。');
  }

  const apiKey = resolveApiKey({
    options,
    env,
    configPaths,
    fsModule,
  });

  const audioArrayBuffer = normalizeAudioBuffer(audioInput);
  const formData = new FormData();
  const audioBlob = new Blob([audioArrayBuffer], { type: 'audio/webm' });

  formData.append('file', audioBlob, 'recording.webm');
  formData.append('model', 'whisper-1');

  if (options.language !== 'auto') {
    formData.append('language', options.language);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs);

  let response;
  try {
    response = await fetchFn(WHISPER_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: formData,
      signal: controller.signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new Error('Whisper API 请求超时，请稍后重试。');
    }

    throw error;
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    const body = await readErrorBody(response);
    throw new Error(mapHttpError(response.status, body));
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error('Whisper API 返回异常：非 JSON 内容。');
  }

  if (!data || typeof data.text !== 'string') {
    throw new Error('Whisper API 返回格式异常，未包含 text 字段。');
  }

  return data.text.trim();
};
