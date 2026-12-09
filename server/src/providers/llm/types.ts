export interface ToolCall {
  id: string;
  name: string;
  /** Parsed JSON arguments */
  arguments: Record<string, unknown>;
}

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  toolCalls?: ToolCall[];
  /** For role=tool: the call this result answers */
  toolCallId?: string;
  name?: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON Schema object */
  parameters: Record<string, unknown>;
}

export interface LLMChatRequest {
  messages: LLMMessage[];
  tools: ToolDefinition[];
  temperature?: number;
  maxTokens?: number;
}

export interface LLMUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface LLMChatResult {
  content: string | null;
  toolCalls: ToolCall[];
  usage: LLMUsage;
  finishReason: string | null;
}

/**
 * The only surface the agent loop knows. Swapping models (or going fully local)
 * is a config change: implement this, register it in providers/llm/index.ts.
 */
export interface LLMProvider {
  readonly id: string;
  readonly model: string;
  chat(request: LLMChatRequest): Promise<LLMChatResult>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly retryable: boolean,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}
