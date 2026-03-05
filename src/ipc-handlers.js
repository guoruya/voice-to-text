export const AUDIO_TRANSCRIBE_CHANNEL = 'audio:transcribe';
export const CLIPBOARD_WRITE_CHANNEL = 'clipboard:write';

export const registerAudioIpcHandlers = ({
  ipcMain,
  transcribeAudio,
  writeClipboard,
}) => {
  if (!ipcMain || typeof ipcMain.handle !== 'function') {
    throw new Error('ipcMain 不可用，无法注册音频转写通道。');
  }

  if (typeof transcribeAudio !== 'function') {
    throw new Error('transcribeAudio 必须是函数。');
  }

  ipcMain.removeHandler(AUDIO_TRANSCRIBE_CHANNEL);
  ipcMain.handle(
    AUDIO_TRANSCRIBE_CHANNEL,
    async (_event, audioArrayBuffer, options = {}) => {
      const text = await transcribeAudio(audioArrayBuffer, options);
      return { text };
    },
  );

  if (typeof writeClipboard === 'function') {
    ipcMain.removeHandler(CLIPBOARD_WRITE_CHANNEL);
    ipcMain.handle(CLIPBOARD_WRITE_CHANNEL, async (_event, text) =>
      writeClipboard(text),
    );
  }
};
