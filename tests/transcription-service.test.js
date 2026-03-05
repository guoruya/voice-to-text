import {
  transcribeWithWhisper,
  WHISPER_API_URL,
} from '../src/transcription-service';

const createAudioBuffer = () => new Uint8Array([1, 2, 3, 4]).buffer;

describe('transcription service', () => {
  it('applies language option for cloud mode', async () => {
    const fetchFn = vi.fn(async (_url, request) => {
      expect(_url).toBe(WHISPER_API_URL);
      expect(request.body.get('language')).toBe('en');
      return new Response(JSON.stringify({ text: 'hello world' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const text = await transcribeWithWhisper(
      createAudioBuffer(),
      { mode: 'cloud', language: 'en', apiKey: 'sk-test' },
      { fetchFn, env: {}, configPaths: [] },
    );

    expect(text).toBe('hello world');
  });

  it('omits language when set to auto', async () => {
    const fetchFn = vi.fn(async (_url, request) => {
      expect(request.body.get('language')).toBeNull();
      return new Response(JSON.stringify({ text: 'auto text' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const text = await transcribeWithWhisper(
      createAudioBuffer(),
      { mode: 'cloud', language: 'auto', apiKey: 'sk-test' },
      { fetchFn, env: {}, configPaths: [] },
    );

    expect(text).toBe('auto text');
  });

  it('rejects local mode explicitly', async () => {
    await expect(
      transcribeWithWhisper(
        createAudioBuffer(),
        { mode: 'local', language: 'zh', apiKey: 'sk-test' },
        { fetchFn: vi.fn(), env: {}, configPaths: [] },
      ),
    ).rejects.toThrow('本地模型模式暂未实现');
  });

  it('handles 401 response', async () => {
    const fetchFn = vi.fn(async () => new Response('invalid key', { status: 401 }));

    await expect(
      transcribeWithWhisper(
        createAudioBuffer(),
        { mode: 'cloud', language: 'zh', apiKey: 'bad-key' },
        { fetchFn, env: {}, configPaths: [] },
      ),
    ).rejects.toThrow('401');
  });

  it('handles 429 response', async () => {
    const fetchFn = vi.fn(async () => new Response('too many requests', { status: 429 }));

    await expect(
      transcribeWithWhisper(
        createAudioBuffer(),
        { mode: 'cloud', language: 'zh', apiKey: 'sk-test' },
        { fetchFn, env: {}, configPaths: [] },
      ),
    ).rejects.toThrow('429');
  });

  it('handles timeout as user-facing error', async () => {
    const fetchFn = vi.fn((_url, request) => {
      return new Promise((_, reject) => {
        request.signal.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    });

    await expect(
      transcribeWithWhisper(
        createAudioBuffer(),
        { mode: 'cloud', language: 'zh', apiKey: 'sk-test', timeoutMs: 1 },
        { fetchFn, env: {}, configPaths: [] },
      ),
    ).rejects.toThrow('超时');
  });

  it('handles non-json response payload', async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response('plain text response', {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        }),
    );

    await expect(
      transcribeWithWhisper(
        createAudioBuffer(),
        { mode: 'cloud', language: 'zh', apiKey: 'sk-test' },
        { fetchFn, env: {}, configPaths: [] },
      ),
    ).rejects.toThrow('非 JSON');
  });
});
