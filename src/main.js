import { app, BrowserWindow, clipboard, ipcMain, session } from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { promisify } from 'node:util';
import started from 'electron-squirrel-startup';
import ffmpegStatic from 'ffmpeg-static';
import nodejsWhisper from 'nodejs-whisper';
import * as OpenCC from 'opencc-js';
import { registerAudioIpcHandlers } from './ipc-handlers';
import {
  DEFAULT_CONFIG_FILE_NAME,
  normalizeRecognitionOptions,
  transcribeWithWhisper,
} from './transcription-service';

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (started) {
  app.quit();
}

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const { nodewhisper } = nodejsWhisper;
const whisperPackageRoot = path.dirname(
  require.resolve('nodejs-whisper/package.json'),
);
const whisperCppRoot = path.join(whisperPackageRoot, 'cpp', 'whisper.cpp');
const whisperModelsRoot = path.join(whisperCppRoot, 'models');
const whisperCliFileName =
  process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
const bundledFfmpegPath =
  typeof ffmpegStatic === 'string' && ffmpegStatic.trim()
    ? ffmpegStatic
    : '';
const traditionalToSimplified = OpenCC.Converter({ from: 't', to: 'cn' });
const WHISPER_TIMESTAMP_LINE_PATTERN =
  /^\[\d{2}:\d{2}:\d{2}\.\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}\.\d{3}\]\s*/;

const isExistingFile = async (candidatePath) => {
  if (typeof candidatePath !== 'string') {
    return false;
  }

  const normalizedPath = candidatePath.trim();
  if (!normalizedPath) {
    return false;
  }

  try {
    const stats = await fs.stat(normalizedPath);
    return stats.isFile();
  } catch {
    return false;
  }
};

const resolveFfmpegExecutable = async () => {
  const attempts = [];
  const envPath = process.env.FFMPEG_PATH?.trim() || '';

  if (envPath) {
    if (await isExistingFile(envPath)) {
      attempts.push(`FFMPEG_PATH=${envPath} (ok)`);
      return { executable: envPath, attempts };
    }
    attempts.push(`FFMPEG_PATH=${envPath} (not found)`);
  } else {
    attempts.push('FFMPEG_PATH=<unset>');
  }

  const bundledPath = bundledFfmpegPath?.trim() || '';
  if (bundledPath) {
    if (await isExistingFile(bundledPath)) {
      attempts.push(`ffmpeg-static=${bundledPath} (ok)`);
      return { executable: bundledPath, attempts };
    }
    attempts.push(`ffmpeg-static=${bundledPath} (not found)`);
  } else {
    attempts.push('ffmpeg-static=<empty>');
  }

  attempts.push('PATH=ffmpeg');
  return { executable: 'ffmpeg', attempts };
};

const resolveVisualStudioCmakePath = async () => {
  const programFilesX86 =
    process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const vswherePath = path.join(
    programFilesX86,
    'Microsoft Visual Studio',
    'Installer',
    'vswhere.exe',
  );

  if (!(await isExistingFile(vswherePath))) {
    return '';
  }

  try {
    const { stdout } = await execFileAsync(vswherePath, [
      '-latest',
      '-products',
      '*',
      '-property',
      'installationPath',
    ]);
    const installationPath = stdout?.trim();
    if (!installationPath) {
      return '';
    }

    const cmakePath = path.join(
      installationPath,
      'Common7',
      'IDE',
      'CommonExtensions',
      'Microsoft',
      'CMake',
      'CMake',
      'bin',
      process.platform === 'win32' ? 'cmake.exe' : 'cmake',
    );

    if (await isExistingFile(cmakePath)) {
      return cmakePath;
    }
  } catch {
    return '';
  }

  return '';
};

const resolveCmakeExecutable = async () => {
  const attempts = [];
  const envPath =
    process.env.CMAKE_PATH?.trim() || process.env.CMAKE_BIN?.trim() || '';

  if (envPath) {
    if (await isExistingFile(envPath)) {
      attempts.push(`CMAKE_PATH=${envPath} (ok)`);
      return { executable: envPath, attempts };
    }
    attempts.push(`CMAKE_PATH=${envPath} (not found)`);
  } else {
    attempts.push('CMAKE_PATH=<unset>');
  }

  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 =
    process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const staticCandidates = [
    path.join(
      programFiles,
      'CMake',
      'bin',
      process.platform === 'win32' ? 'cmake.exe' : 'cmake',
    ),
    path.join(
      programFilesX86,
      'CMake',
      'bin',
      process.platform === 'win32' ? 'cmake.exe' : 'cmake',
    ),
    path.join(
      programFilesX86,
      'Microsoft Visual Studio',
      '2022',
      'BuildTools',
      'Common7',
      'IDE',
      'CommonExtensions',
      'Microsoft',
      'CMake',
      'CMake',
      'bin',
      'cmake.exe',
    ),
  ];

  for (const candidate of staticCandidates) {
    if (await isExistingFile(candidate)) {
      attempts.push(`candidate=${candidate} (ok)`);
      return { executable: candidate, attempts };
    }
    attempts.push(`candidate=${candidate} (not found)`);
  }

  const vswhereCmakePath = await resolveVisualStudioCmakePath();
  if (vswhereCmakePath) {
    attempts.push(`vswhere=${vswhereCmakePath} (ok)`);
    return { executable: vswhereCmakePath, attempts };
  }
  attempts.push('vswhere=<not found>');

  try {
    await execFileAsync('cmake', ['--version']);
    attempts.push('PATH=cmake (ok)');
    return { executable: 'cmake', attempts };
  } catch {
    attempts.push('PATH=cmake (not found)');
  }

  return { executable: '', attempts };
};

const ensureExecutableDirInPath = (executablePath) => {
  if (!path.isAbsolute(executablePath)) {
    return;
  }

  const executableDir = path.dirname(executablePath);
  const currentPath = process.env.PATH || '';
  const normalizedCurrent = currentPath
    .split(path.delimiter)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

  if (normalizedCurrent.includes(executableDir.toLowerCase())) {
    return;
  }

  process.env.PATH = currentPath
    ? `${executableDir}${path.delimiter}${currentPath}`
    : executableDir;
};

const resolveWhisperCliPath = async () => {
  const candidatePaths = [
    path.join(whisperCppRoot, 'build', 'bin', whisperCliFileName),
    path.join(whisperCppRoot, 'build', 'bin', 'Release', whisperCliFileName),
    path.join(whisperCppRoot, 'build', 'bin', 'Debug', whisperCliFileName),
    path.join(whisperCppRoot, 'build', whisperCliFileName),
    path.join(whisperCppRoot, whisperCliFileName),
  ];

  for (const candidate of candidatePaths) {
    if (await isExistingFile(candidate)) {
      return candidate;
    }
  }

  return '';
};

const ensureWhisperCliReady = async () => {
  const existingWhisperCli = await resolveWhisperCliPath();
  if (existingWhisperCli) {
    return existingWhisperCli;
  }

  const cmakeResolution = await resolveCmakeExecutable();
  const cmakeExecutable = cmakeResolution.executable;
  const cmakeAttempts = cmakeResolution.attempts;

  if (!cmakeExecutable) {
    throw new Error(
      `本地识别依赖 whisper.cpp，但当前进程未找到 CMake。已尝试: ${cmakeAttempts.join(
        ' -> ',
      )}。如果你已安装 VS Build Tools，请设置 CMAKE_PATH 指向 cmake.exe。`,
    );
  }

  ensureExecutableDirInPath(cmakeExecutable);

  try {
    await execFileAsync(cmakeExecutable, ['--version']);
  } catch (error) {
    const detail = error?.stderr || error?.message || '未知错误';
    throw new Error(`检测 CMake 失败: ${detail}`);
  }

  try {
    await execFileAsync(cmakeExecutable, ['-B', 'build'], {
      cwd: whisperCppRoot,
    });
    await execFileAsync(
      cmakeExecutable,
      ['--build', 'build', '--config', 'Release'],
      {
        cwd: whisperCppRoot,
      },
    );
  } catch (error) {
    const detail = error?.stderr || error?.message || '未知错误';
    throw new Error(`自动构建 whisper.cpp 失败: ${detail}`);
  }

  const builtWhisperCli = await resolveWhisperCliPath();
  if (!builtWhisperCli) {
    throw new Error(
      'whisper.cpp 构建完成，但未找到 whisper-cli 可执行文件。请检查本机编译工具链。',
    );
  }

  return builtWhisperCli;
};

const resolveLocalModelName = async () => {
  const envModelName = process.env.WHISPER_LOCAL_MODEL?.trim();
  if (envModelName) {
    return envModelName;
  }

  const baseModel = path.join(whisperModelsRoot, 'ggml-base.bin');
  if (await isExistingFile(baseModel)) {
    return 'base';
  }

  // Prefer base for better Chinese recognition quality; this may trigger one-time model download.
  return 'base';
};

const createWindow = () => {
  const mainWindow = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    );
  }

  mainWindow.webContents.openDevTools();
};

const buildConfigPaths = () => [
  path.join(process.cwd(), DEFAULT_CONFIG_FILE_NAME),
  path.join(app.getPath('userData'), DEFAULT_CONFIG_FILE_NAME),
];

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

const removeFileIfExists = async (filePath) => {
  if (!filePath) {
    return;
  }

  try {
    await fs.unlink(filePath);
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      console.warn(`清理临时文件失败: ${filePath}`, error);
    }
  }
};

const removeDirectoryIfExists = async (dirPath) => {
  if (!dirPath) {
    return;
  }

  try {
    await fs.rm(dirPath, { recursive: true, force: true });
  } catch (error) {
    console.warn(`清理临时目录失败: ${dirPath}`, error);
  }
};

const writeTempWavFile = async (audioInput) => {
  const normalizedArrayBuffer = normalizeAudioBuffer(audioInput);
  const tempRoot = await fs.mkdtemp(
    path.join(app.getPath('temp'), 'voice-to-text-local-'),
  );
  const tempInputPath = path.join(tempRoot, 'input.webm');
  const tempWavPath = path.join(tempRoot, 'input-16k-mono.wav');

  await fs.writeFile(tempInputPath, Buffer.from(normalizedArrayBuffer));

  let ffmpegResolveAttempts = [];
  let ffmpegExecutable = '';
  try {
    const ffmpegResolution = await resolveFfmpegExecutable();
    ffmpegExecutable = ffmpegResolution.executable;
    ffmpegResolveAttempts = ffmpegResolution.attempts;

    await execFileAsync(ffmpegExecutable, [
      '-nostats',
      '-loglevel',
      'error',
      '-y',
      '-i',
      tempInputPath,
      '-ar',
      '16000',
      '-ac',
      '1',
      '-c:a',
      'pcm_s16le',
      tempWavPath,
    ]);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error(
        `未找到 ffmpeg 可执行文件。已尝试: ${ffmpegResolveAttempts.join(
          ' -> ',
        )}。请设置有效的 FFMPEG_PATH，或重新安装依赖以使用内置 ffmpeg-static。`,
      );
    }

    const detail = error?.stderr || error?.message || '未知错误';
    throw new Error(`音频转换为 16kHz 单声道 WAV 失败: ${detail}`);
  }

  return { tempRoot, tempInputPath, tempWavPath, ffmpegExecutable };
};

const extractLocalTranscript = (result) => {
  if (typeof result === 'string') {
    return result.trim();
  }

  if (result && typeof result === 'object') {
    if (typeof result.text === 'string') {
      return result.text.trim();
    }

    if (typeof result.transcript === 'string') {
      return result.transcript.trim();
    }
  }

  return '';
};

const stripWhisperTimestamps = (rawText) =>
  rawText
    .split(/\r?\n/g)
    .map((line) => line.replace(WHISPER_TIMESTAMP_LINE_PATTERN, '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

const containsChinese = (text) => /[\u3400-\u9fff]/.test(text);

const normalizeTranscriptText = (rawText, language) => {
  const strippedText = stripWhisperTimestamps(rawText || '');
  if (!strippedText) {
    return '';
  }

  const shouldConvertToSimplified =
    language === 'zh' || (language === 'auto' && containsChinese(strippedText));

  if (!shouldConvertToSimplified) {
    return strippedText;
  }

  try {
    return traditionalToSimplified(strippedText);
  } catch {
    return strippedText;
  }
};

const transcribeWithLocal = async (audioInput, options = {}) => {
  if (typeof nodewhisper !== 'function') {
    throw new Error('nodejs-whisper 未正确加载。');
  }

  const normalizedOptions = normalizeRecognitionOptions(options);
  const language = normalizedOptions.language;
  const modelName = await resolveLocalModelName();
  let tempRoot = '';
  let tempInputPath = '';
  let tempWavPath = '';

  try {
    await ensureWhisperCliReady();
    const tempFiles = await writeTempWavFile(audioInput);
    tempRoot = tempFiles.tempRoot;
    tempInputPath = tempFiles.tempInputPath;
    tempWavPath = tempFiles.tempWavPath;
    ensureExecutableDirInPath(tempFiles.ffmpegExecutable);

    let localResult;
    try {
      localResult = await nodewhisper(tempWavPath, {
        modelName,
        autoDownloadModelName: modelName,
        removeWavFileAfterTranscription: false,
        withCuda: false,
        logger: console,
        whisperOptions: {
          language,
          outputInCsv: false,
          outputInJson: false,
          outputInJsonFull: false,
          outputInLrc: false,
          outputInSrt: false,
          outputInText: false,
          outputInVtt: false,
          outputInWords: false,
          translateToEnglish: false,
          wordTimestamps: false,
        },
      });
    } catch (error) {
      const message = error?.message || '';
      if (message.includes('whisper-cli executable not found')) {
        throw new Error(
          '本地识别初始化失败：未找到 whisper-cli。请确认已安装 CMake + C++ 编译工具后重试。',
        );
      }

      if (message.includes('Model file does not exist')) {
        throw new Error(
          `本地模型文件缺失（${modelName}）。请联网后重试，或手动下载模型到 nodejs-whisper/models。`,
        );
      }

      throw error;
    }

    const transcriptText = extractLocalTranscript(localResult);
    const normalizedTranscriptText = normalizeTranscriptText(
      transcriptText,
      language,
    );

    if (!normalizedTranscriptText) {
      throw new Error('本地模型未返回可用文本。');
    }

    return normalizedTranscriptText;
  } finally {
    await removeFileIfExists(tempInputPath);
    await removeFileIfExists(tempWavPath);
    await removeDirectoryIfExists(tempRoot);
  }
};

const transcribeAudio = async (audioArrayBuffer, options = {}) => {
  const normalizedOptions = normalizeRecognitionOptions(options);
  const language = normalizedOptions.language;

  if (normalizedOptions.mode === 'local') {
    return transcribeWithLocal(audioArrayBuffer, normalizedOptions);
  }

  const cloudTranscript = await transcribeWithWhisper(
    audioArrayBuffer,
    { ...normalizedOptions, mode: 'cloud' },
    {
      env: process.env,
      configPaths: buildConfigPaths(),
    },
  );

  return normalizeTranscriptText(cloudTranscript, language);
};

app.whenReady().then(() => {
  registerAudioIpcHandlers({
    ipcMain,
    transcribeAudio,
    writeClipboard: (text) => {
      if (typeof text !== 'string') {
        return false;
      }

      clipboard.writeText(text);
      return true;
    },
  });

  session.defaultSession.setPermissionRequestHandler(
    (_webContents, permission, callback) => {
      if (permission === 'media') {
        callback(true);
        return;
      }

      callback(false);
    },
  );

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
