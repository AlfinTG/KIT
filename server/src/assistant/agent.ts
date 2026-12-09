import type { AssistantChange, AssistantResponse, ProposedAction } from '@kit/shared';
import { DateTime } from 'luxon';
import { prisma } from '../db.js';
import { badRequest } from '../lib/errors.js';
import { humanFormat } from '../lib/dates.js';
import { getPreferences } from '../modules/preferences/service.js';
import { busyBlocks } from '../planning/conflicts.js';
import { TOOL_DEFINITIONS } from '../tools/definitions.js';
import { applyPendingActions, executeTool, type ToolContext } from '../tools/executor.js';
import { llm } from '../providers/llm/index.js';
import { ProviderError, type LLMMessage, type LLMProvider, type ToolCall } from '../providers/llm/types.js';
import { buildSystemPrompt } from './system-prompt.js';

const MAX_TOOL_ROUNDS = 6;
const HISTORY_MESSAGES = 12;

/** Retries only transient provider failures; a 400 will just fail again. */
async function chatWithRetry(provider: LLMProvider, req: Parameters<LLMProvider['chat']>[0]) {
  const max = Number(process.env.LLM_MAX_RETRIES ?? 3);
  let lastErr: unknown;
  for (let attempt = 0; attempt < max; attempt++) {
    try {
      return await provider.chat(req);
    } catch (err) {
      lastErr = err;
      const retryable = err instanceof ProviderError ? err.retryable : true;
      if (!retryable || attempt === max - 1) break;
      await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
    }
  }
  throw lastErr;
}

async function scheduleDigest(userId: string, zone: string, now: DateTime): Promise<string> {
  const from = now.minus({ days: 1 }).startOf('day').toUTC().toJSDate();
  const to = now.plus({ days: 7 }).endOf('day').toUTC().toJSDate();
  const blocks = await busyBlocks(userId, from, to, zone);
  const tasks = await prisma.item.findMany({
    where: { userId, status: 'pending', type: 'task' },
    orderBy: [{ priority: 'asc' }, { deadlineUtc: 'asc' }],
    take: 25,
  });

  const lines: string[] = [];
  if (blocks.length === 0) {
    lines.push('No fixed blocks in the next week.');
  } else {
    for (const b of blocks.slice(0, 30)) {
      const s = DateTime.fromJSDate(b.start, { zone });
      const e = DateTime.fromJSDate(b.end, { zone });
      lines.push(
        `- ${humanFormat(s)}–${e.toLocaleString(DateTime.TIME_SIMPLE)}  ${b.title} [${b.itemId}]${b.recurring ? ' (recurring)' : ''}`,
      );
    }
  }
  if (tasks.length > 0) {
    lines.push('', 'Pending tasks:');
    for (const t of tasks) {
      const due = t.deadlineUtc ? ` due ${humanFormat(DateTime.fromJSDate(t.deadlineUtc, { zone }))}` : '';
      const est = t.estimatedMinutes ? `, ${t.estimatedMinutes}m` : '';
      lines.push(`- ${t.title} [${t.id}] (${t.priority}${est}${due})`);
    }
  }
  return lines.join('\n');
}

function toLLMHistory(messages: { role: string; content: string; toolCallsJson: string | null }[]): LLMMessage[] {
  return messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    }));
}

export interface RunAssistantArgs {
  userId: string;
  text: string;
  conversationId?: string | null;
  preview?: boolean;
  timezone?: string;
}

export async function runAssistant(args: RunAssistantArgs): Promise<AssistantResponse> {
  const started = Date.now();
  if (!args.text || args.text.trim() === '') throw badRequest('Say something to Kit first');
  const user = await prisma.user.findUnique({ where: { id: args.userId } });
  if (!user) throw badRequest('User not found');

  const zone = args.timezone ?? user.timezone;
  const now = DateTime.now().setZone(zone);
  if (!now.isValid) throw badRequest(`Unknown timezone: ${zone}`);

  const [prefs, memory] = await Promise.all([
    getPreferences(args.userId),
    prisma.memoryFact.findMany({ where: { userId: args.userId }, orderBy: { createdAt: 'asc' } }),
  ]);

  const conversation = args.conversationId
    ? await prisma.conversation.findFirst({ where: { id: args.conversationId, userId: args.userId } })
    : null;
  const conv = conversation ?? (await prisma.conversation.create({ data: { userId: args.userId } }));

  const recent = await prisma.message.findMany({
    where: { conversationId: conv.id },
    orderBy: { createdAt: 'desc' },
    take: HISTORY_MESSAGES,
  });

  const digest = await scheduleDigest(args.userId, zone, now);

  const messages: LLMMessage[] = [
    {
      role: 'system',
      content: buildSystemPrompt({
        now,
        zone,
        locale: user.locale,
        userName: user.name.split(' ')[0] ?? user.name,
        preferences: prefs,
        memory: memory.map((m) => ({ key: m.key, value: m.value })),
        scheduleDigest: digest,
      }),
    },
    ...toLLMHistory(recent.reverse()),
    { role: 'user', content: args.text },
  ];

  await prisma.message.create({ data: { conversationId: conv.id, role: 'user', content: args.text } });

  const preview = args.preview ?? !prefs.autoConfirm;
  const ctx: ToolContext = { userId: args.userId, zone, conversationId: conv.id, preview };

  const provider = llm();
  const changes: AssistantChange[] = [];
  const proposedActions: ProposedAction[] = [];
  let reply = '';
  let rounds = 0;

  while (rounds < MAX_TOOL_ROUNDS) {
    rounds++;
    const result = await chatWithRetry(provider, {
      messages,
      tools: TOOL_DEFINITIONS,
      temperature: 0.2,
    });

    if (result.toolCalls.length === 0) {
      reply = (result.content ?? '').trim();
      break;
    }

    // Record the assistant's intent so the next round has a valid tool_call pairing.
    messages.push({ role: 'assistant', content: result.content, toolCalls: result.toolCalls });

    for (const call of result.toolCalls) {
      const outcome = await executeTool(ctx, call);
      const payload = outcome.error ? { error: outcome.error, ...(outcome.data as object) } : outcome.data;
      messages.push({
        role: 'tool',
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify(payload ?? { ok: true }).slice(0, 8000),
      });

      if (outcome.stagedActionId) {
        changes.push({ itemId: null, action: 'propose', summary: outcome.summary ?? 'Proposed change' });
        proposedActions.push({
          kind: call.name.includes('delete') ? 'delete' : call.name.includes('update') ? 'update' : 'create',
          type: 'event',
          title: outcome.summary ?? 'Proposed change',
        } as ProposedAction);
      } else if (outcome.summary) {
        changes.push({ itemId: null, action: 'apply', summary: outcome.summary });
      }
    }

    if (result.content && reply === '') reply = result.content;
    if (rounds === MAX_TOOL_ROUNDS) {
      reply = reply || 'I completed that, but I stopped short of finishing everything. Want me to continue?';
    }
  }

  if (!reply) reply = 'Done.';

  // Auto-confirm: only when the user asked for it and the turn produced exactly one change.
  let requiresConfirmation = preview && proposedActions.length > 0;
  if (requiresConfirmation && prefs.autoConfirm && proposedActions.length === 1) {
    await applyPendingActions(args.userId, conv.id);
    requiresConfirmation = false;
    reply = reply.replace(/^\s*Shall I\??\s*/i, '');
  }

  const message = await prisma.message.create({
    data: {
      conversationId: conv.id,
      role: 'assistant',
      content: reply,
      toolCallsJson: changes.length > 0 ? JSON.stringify(changes) : null,
    },
  });
  await prisma.conversation.update({ where: { id: conv.id }, data: { updatedAt: new Date() } });

  const undoable = await prisma.changeLog.count({ where: { userId: args.userId, undone: false, source: 'voice' } });

  // Deliberately no content in logs: ids and timings only.
  console.info(
    JSON.stringify({
      evt: 'assistant.turn',
      userId: args.userId,
      conversationId: conv.id,
      rounds,
      latencyMs: Date.now() - started,
      proposed: proposedActions.length,
      provider: provider.id,
      model: provider.model,
    }),
  );

  return {
    conversationId: conv.id,
    messageId: message.id,
    reply,
    requiresConfirmation,
    changes,
    proposedActions,
    undoAvailable: undoable > 0,
  };
}

export async function confirmActions(
  userId: string,
  conversationId: string,
  actionIds?: string[],
): Promise<{ applied: number; summaries: string[]; itemIds: string[] }> {
  return applyPendingActions(userId, conversationId, actionIds);
}

export async function discardActions(userId: string, conversationId: string): Promise<void> {
  await prisma.pendingAction.deleteMany({ where: { userId, conversationId } });
}

export async function conversationHistory(userId: string, conversationId?: string) {
  const conv = conversationId
    ? await prisma.conversation.findFirst({ where: { id: conversationId, userId } })
    : await prisma.conversation.findFirst({ where: { userId }, orderBy: { updatedAt: 'desc' } });
  if (!conv) return { conversationId: null, messages: [] };

  const messages = await prisma.message.findMany({ where: { conversationId: conv.id }, orderBy: { createdAt: 'asc' } });
  const pending = await prisma.pendingAction.findMany({ where: { userId, conversationId: conv.id } });
  return {
    conversationId: conv.id,
    messages: messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      createdAt: m.createdAt.toISOString(),
    })),
    pendingActions: pending.map((p) => ({ id: p.id, tool: p.toolName, summary: p.summary })),
  };
}

export type { ToolCall };
