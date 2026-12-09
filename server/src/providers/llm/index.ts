import { env } from '../../env.js';
import { OpenAICompatibleProvider } from './openai-compatible.js';
import { ProviderError, type LLMChatRequest, type LLMChatResult, type LLMProvider } from './types.js';

/**
 * Deterministic provider for tests and for running the app with no model at all.
 * It never invents events: it answers with a plain reply unless the request
 * carries a scripted tool call (used by integration tests).
 */
export class MockProvider implements LLMProvider {
  readonly id = 'mock';
  readonly model = 'mock';

  /** Queue of scripted results consumed in order. */
  private script: LLMChatResult[] = [];
  lastRequest: LLMChatRequest | null = null;

  scriptNext(result: LLMChatResult): void {
    this.script.push(result);
  }

  async chat(request: LLMChatRequest): Promise<LLMChatResult> {
    this.lastRequest = request;
    const next = this.script.shift();
    if (next) return next;
    const lastUser = [...request.messages].reverse().find((m) => m.role === 'user');
    return {
      content: lastUser
        ? "I'm running in offline mode, so I can't change anything yet. Here's what I heard: " +
          (lastUser.content ?? '').slice(0, 120)
        : 'Offline mode.',
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      finishReason: 'stop',
    };
  }
}

class FallbackProvider implements LLMProvider {
  readonly id = 'fallback';
  readonly model = 'fallback';
  async chat(): Promise<LLMChatResult> {
    throw new ProviderError('No language model is configured', false);
  }
}

const mock = new MockProvider();

export function getMockProvider(): MockProvider {
  return mock;
}

/** Builds the provider named by env.LLM_PROVIDER. Called once at boot. */
export function createLLMProvider(): LLMProvider {
  switch (env.LLM_PROVIDER) {
    case 'ollama':
      // Ollama's OpenAI-compatible shim ignores the key but requires the path.
      return new OpenAICompatibleProvider(env.LLM_MODEL, env.LLM_BASE_URL, env.LLM_API_KEY, 'ollama');
    case 'openai-compatible':
      return new OpenAICompatibleProvider(env.LLM_MODEL, env.LLM_BASE_URL, env.LLM_API_KEY);
    case 'mock':
      return mock;
    default:
      return new FallbackProvider();
  }
}

let active: LLMProvider | null = null;

export function llm(): LLMProvider {
  active ??= createLLMProvider();
  return active;
}

/** Test seam: replaces the process-wide provider. */
export function setLLMProvider(provider: LLMProvider): void {
  active = provider;
}
