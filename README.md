# voice-to-text

Electron desktop app for voice recording and speech-to-text, supporting:

- Cloud mode: OpenAI Whisper API
- Local mode: whisper.cpp via `nodejs-whisper`

## Features

- One-click start/stop recording with microphone permission handling
- Voice activity animation while recording
- Cloud/Local recognition mode switch
- Language options: Chinese / English / Auto
- Settings panel with localStorage persistence
- Copy/Clear transcription actions
- Local transcription pipeline:
  - `webm` recording
  - convert to 16kHz mono WAV
  - transcribe with local whisper.cpp

## Tech Stack

- Electron Forge + Vite
- Renderer: Vanilla JS + HTML/CSS
- IPC bridge via `preload`
- Cloud transcription: OpenAI Whisper API
- Local transcription: `nodejs-whisper`

## Quick Start

```bash
npm install
npm start
```

## Scripts

```bash
npm start        # run app in dev mode
npm test         # run tests (vitest)
npm run package  # package app
npm run make     # build distributables
```

## Environment Variables

- `OPENAI_API_KEY`: API key for cloud mode
- `FFMPEG_PATH` (optional): absolute path to ffmpeg executable
- `CMAKE_PATH` (optional): absolute path to cmake executable (for local whisper build)
- `WHISPER_LOCAL_MODEL` (optional): override local model name (e.g. `base`, `tiny`)

## Notes

- First local transcription may take longer due one-time whisper.cpp/model initialization.
- For better Chinese accuracy in local mode, `base` model is preferred.

## License

MIT
