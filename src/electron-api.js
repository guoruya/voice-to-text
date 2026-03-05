import { AUDIO_TRANSCRIBE_CHANNEL, CLIPBOARD_WRITE_CHANNEL } from './ipc-handlers';

export const createElectronAPI = (invoke) => {
  if (typeof invoke !== 'function') {
    throw new Error('invoke 必须是函数。');
  }

  return {
    sendAudio: (audioBuffer, options = {}) =>
      invoke(AUDIO_TRANSCRIBE_CHANNEL, audioBuffer, options),
    copyText: (text) => invoke(CLIPBOARD_WRITE_CHANNEL, text),
  };
};
