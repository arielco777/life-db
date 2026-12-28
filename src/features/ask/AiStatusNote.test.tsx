import { statusText } from './AiStatusNote';

// The status in words names the chosen program (V1.4.2, task 81.4, AI-22).

describe('statusText by program', () => {
  it('keeps Ollama’s own texts', () => {
    expect(statusText({ kind: 'ready', model: 'qwen2.5:7b' })).toBe('Ollama is running with qwen2.5:7b.');
    expect(statusText({ kind: 'no_ollama' })).toMatch(/^Ollama isn't running on this computer/);
    expect(statusText({ kind: 'no_model' }, 'ollama')).toBe('Ollama is running but has no chat models yet.');
  });

  it('names llama.cpp, and its port when nothing answers', () => {
    expect(statusText({ kind: 'ready', model: 'qwen2.5-7b-instruct' }, 'llama_cpp', 9931)).toBe(
      'llama.cpp is running with qwen2.5-7b-instruct.',
    );
    expect(statusText({ kind: 'no_ollama' }, 'llama_cpp', 9931)).toBe(
      "Nothing is answering on port 9931. Start llama.cpp's server, then check again.",
    );
    expect(statusText({ kind: 'no_model' }, 'llama_cpp', 9931)).toBe(
      'llama.cpp is running but offers no chat model. Load one, then check again.',
    );
    expect(statusText({ kind: 'model_missing', model: 'x' }, 'llama_cpp')).toBe(
      "x isn't in llama.cpp any more. Choose another model.",
    );
    expect(statusText({ kind: 'checking' }, 'llama_cpp')).toBe('Looking for llama.cpp…');
  });

  it('calls any other program "your AI program"', () => {
    expect(statusText({ kind: 'ready', model: 'm' }, 'openai', 8080)).toBe(
      'Your AI program is running with m.',
    );
    expect(statusText({ kind: 'no_ollama' }, 'openai', 8080)).toBe(
      "Nothing is answering on port 8080. Start your AI program's server, then check again.",
    );
    expect(statusText({ kind: 'checking' }, 'openai')).toBe('Looking for your AI program…');
  });
});
