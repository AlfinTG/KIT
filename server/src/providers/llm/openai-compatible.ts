import { env } from '../../env.js';
import { ProviderError, type LLMChatRequest, type LLMChatResult, type LLMProvider, type ToolCall } from './types.js';

interface OpenAIToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

interface OpenAIResponse {
  choices?: {
    message?: { content?: string | null; tool_calls?: OpenAIToolCall[] };
    finish_reason?: string | null;
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
}

/**
 * Works against any OpenAI-compatible endpoint: OpenAI, Groq, Together,
 * OpenRouter, vLLM, LM Studio and Ollama's /v1 shim. Provider-specific quirks
 * stay here so the agent loop never learns about them.
 */
export class OpenAICompatibleProvider implements LLMProvider {
  readonly id: string;

  constructor(
    readonly model: string,
    private readonly baseUrl: string,
    private readonly apiKey: string,
    id = 'openai-compatible',
  ) {
    this.id = id;
  }

  async chat(request: LLMChatRequest): Promise<LLMChatResult> {
    const body = {
      model: this.model,
      messages: request.messages.map((m) => {
        if (m.role === 'tool') {
          return { role: 'tool', tool_call_id: m.toolCallId, content: m.content ?? '' };
        }
        if (m.role === 'assistant' && m.toolCalls?.length) {
          return {
            role: 'assistant',
            content: m.content ?? '',
            tool_calls: m.toolCalls.map((c) => ({
              id: c.id,
              type: 'function',
              function: { name: c.name, arguments: JSON.stringify(c.arguments) },
            })),
          };
        }
        return { role: m.role, content: m.content ?? '' };
      }),
      tools: request.tools.map((t) => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.parameters },
      })),
      tool_choice: request.tools.length > 0 ? 'auto' : undefined,
      temperature: request.temperature ?? 0.2,
      max_tokens: request.maxTokens ?? 1500,
    };

    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(env.LLM_TIMEOUT_MS),
    });

    const text = await res.text();
    if (!res.ok) {
      const retryable = res.status === 429 || res.status >= 500;
      throw new ProviderError(`LLM request failed (${res.status}): ${text.slice(0, 300)}`, retryable, res.status);
    }

    let json: OpenAIResponse;
    try {
      json = JSON.parse(text) as OpenAIResponse;
    } catch {
      throw new ProviderError('LLM returned malformed JSON', true);
    }
    if (json.error) throw new ProviderError(json.error.message ?? 'LLM error', false);

    const choice = json.choices?.[0];
    if (!choice) throw new ProviderError('LLM returned no choices', true);

    const toolCalls: ToolCall[] = (choice.message?.tool_calls ?? []).map((c) => ({
      id: c.id,
      name: c.function.name,
      arguments: safeParseArgs(c.function.arguments),
    }));

    return {
      content: choice.message?.content ?? null,
      toolCalls,
      usage: {
        inputTokens: json.usage?.prompt_tokens ?? 0,
        outputTokens: json.usage?.completion_tokens ?? 0,
      },
      finishReason: choice.finish_reason ?? null,
    };
  }
}

/**
 * Models occasionally emit invalid JSON or a bare string. Returning `{}` plus an
 * `_raw` marker lets the tool executor reply with a corrective error instead of
 * crashing the whole turn.
 */
function safeParseArgs(raw: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    return { _raw: parsed };
  } catch {
    return { _raw: raw };
  }
}
