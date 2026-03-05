import { defineConfig } from 'vite';

// https://vitejs.dev/config
export default defineConfig({
  build: {
    rollupOptions: {
      // Keep native/exec-dependent modules external for main process runtime resolution.
      external: ['ffmpeg-static', 'nodejs-whisper', 'shelljs'],
    },
  },
});
