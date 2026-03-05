import { createElectronAPI } from '../src/electron-api';
import {
  AUDIO_TRANSCRIBE_CHANNEL,
  registerAudioIpcHandlers,
} from '../src/ipc-handlers';

describe('renderer -> preload -> main IPC integration', () => {
  it('forwards audio and options through IPC channel', async () => {
    let handler = null;
    const ipcMain = {
      removeHandler: vi.fn(),
      handle: vi.fn((channel, callback) => {
        if (channel === AUDIO_TRANSCRIBE_CHANNEL) {
          handler = callback;
        }
      }),
    };

    const transcribeAudio = vi.fn(async (_audio, options) => {
      return `mode=${options.mode};language=${options.language}`;
    });

    registerAudioIpcHandlers({ ipcMain, transcribeAudio });

    const invoke = vi.fn(async (channel, ...args) => {
      if (channel !== AUDIO_TRANSCRIBE_CHANNEL) {
        throw new Error('unexpected channel');
      }

      return handler({}, ...args);
    });

    const api = createElectronAPI(invoke);
    const audioBuffer = new Uint8Array([1, 2, 3]).buffer;
    const options = {
      mode: 'cloud',
      language: 'en',
      apiKey: 'sk-test',
      apiKeyEnvName: 'OPENAI_API_KEY',
    };

    const result = await api.sendAudio(audioBuffer, options);

    expect(ipcMain.removeHandler).toHaveBeenCalledWith(
      AUDIO_TRANSCRIBE_CHANNEL,
    );
    expect(invoke).toHaveBeenCalledWith(
      AUDIO_TRANSCRIBE_CHANNEL,
      audioBuffer,
      options,
    );
    expect(transcribeAudio).toHaveBeenCalledWith(audioBuffer, options);
    expect(result).toEqual({ text: 'mode=cloud;language=en' });
  });
});
