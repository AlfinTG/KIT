import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MockProvider, setLLMProvider } from '../src/providers/llm/index.js';
import { confirmActions, runAssistant } from '../src/assistant/agent.js';
import { createItem } from './helpers.js';
import { cleanupUser, createTestUser, prisma } from './helpers.js';

const created: string[] = [];
let provider: MockProvider;

beforeEach(() => {
  provider = new MockProvider();
  setLLMProvider(provider);
});

afterEach(async () => {
  for (const id of created.splice(0)) await cleanupUser(id);
});

const toolTurn = (name: string, args: Record<string, unknown>, id = 'call_1') => ({
  content: null,
  toolCalls: [{ id, name, arguments: args }],
  usage: { inputTokens: 10, outputTokens: 10 },
  finishReason: 'tool_calls',
});

const textTurn = (content: string) => ({
  content,
  toolCalls: [],
  usage: { inputTokens: 10, outputTokens: 10 },
  finishReason: 'stop',
});

describe('assistant endpoint (mocked LLM)', () => {
  it('stages a change in preview mode and applies it on confirm', async () => {
    const user = await createTestUser();
    created.push(user.id);

    provider.scriptNext(
      toolTurn('create_event', {
        title: 'Client call',
        start_datetime: '2026-12-10T15:00:00+00:00',
        end_datetime: '2026-12-10T16:00:00+00:00',
      }),
    );
    provider.scriptNext(textTurn('Added your client call for Thursday at 3.'));

    const res = await runAssistant({ userId: user.id, text: 'Client call Thursday at 3' });

    expect(res.requiresConfirmation).toBe(true);
    expect(res.proposedActions.length).toBeGreaterThan(0);
    // Nothing written yet.
    expect(await prisma.item.count({ where: { userId: user.id } })).toBe(0);

    await confirmActions(user.id, res.conversationId);

    const items = await prisma.item.findMany({ where: { userId: user.id } });
    expect(items).toHaveLength(1);
    expect(items[0]!.title).toBe('Client call');
    expect(items[0]!.createdBy).toBe('ai');
  });

  it('applies directly when auto-confirm is on', async () => {
    const user = await createTestUser({ autoConfirm: true });
    created.push(user.id);

    provider.scriptNext(toolTurn('create_task', { title: 'Pay rent', estimated_minutes: 10 }));
    provider.scriptNext(textTurn('Added paying rent.'));

    const res = await runAssistant({ userId: user.id, text: 'remind me to pay rent' });

    expect(res.requiresConfirmation).toBe(false);
    expect(await prisma.item.count({ where: { userId: user.id } })).toBe(1);
  });

  it('refuses to create a conflicting event and hands the model the conflict', async () => {
    const user = await createTestUser();
    created.push(user.id);

    await createItem(user.id, {
      type: 'event',
      title: 'Dentist',
      startUtc: '2026-12-10T14:30:00.000Z',
      endUtc: '2026-12-10T15:30:00.000Z',
    });

    provider.scriptNext(
      toolTurn('create_event', {
        title: 'Client call',
        start_datetime: '2026-12-10T15:00:00+00:00',
        end_datetime: '2026-12-10T16:00:00+00:00',
      }),
    );
    provider.scriptNext(textTurn('That overlaps your dentist — shall I move it to 4:30?'));

    const res = await runAssistant({ userId: user.id, text: 'Client call Thursday at 3' });

    expect(res.reply).toContain('4:30');
    // Still only the dentist.
    expect(await prisma.item.count({ where: { userId: user.id } })).toBe(1);

    const toolMessage = provider.lastRequest?.messages.find((m) => m.role === 'tool');
    expect(toolMessage?.content).toContain('Conflicts with');
  });

  it('surfaces a validation error to the model instead of crashing', async () => {
    const user = await createTestUser();
    created.push(user.id);

    provider.scriptNext(
      toolTurn('create_event', {
        title: 'Bad block',
        start_datetime: '2026-12-10T16:00:00+00:00',
        end_datetime: '2026-12-10T15:00:00+00:00',
      }),
    );
    provider.scriptNext(textTurn('Sorry, those times were the wrong way round.'));

    const res = await runAssistant({ userId: user.id, text: 'meeting from 4 to 3' });

    expect(res.reply).toContain('Sorry');
    const toolMessage = provider.lastRequest?.messages.find((m) => m.role === 'tool');
    expect(toolMessage?.content).toMatch(/after start/i);
  });

  it('rejects a datetime without an offset so the model must localise it', async () => {
    const user = await createTestUser();
    created.push(user.id);

    provider.scriptNext(
      toolTurn('create_event', { title: 'Floating', start_datetime: '2026-12-10T15:00:00', end_datetime: '2026-12-10T16:00:00' }),
    );
    provider.scriptNext(textTurn('Which timezone did you mean?'));

    await runAssistant({ userId: user.id, text: 'a floating meeting' });

    const toolMessage = provider.lastRequest?.messages.find((m) => m.role === 'tool');
    expect(toolMessage?.content).toContain('offset');
  });

  it('injects the current date and timezone into the system prompt', async () => {
    const user = await createTestUser({ timezone: 'Europe/London' });
    created.push(user.id);

    provider.scriptNext(textTurn('Nothing on today.'));

    await runAssistant({ userId: user.id, text: 'what is on today?' });

    const system = provider.lastRequest?.messages[0];
    expect(system?.role).toBe('system');
    expect(system?.content).toContain('Europe/London');
    expect(system?.content).toMatch(/Local time:/);
  });

  it('undoes the last change through the assistant', async () => {
    const user = await createTestUser({ autoConfirm: true });
    created.push(user.id);

    provider.scriptNext(toolTurn('create_task', { title: 'Temporary' }));
    provider.scriptNext(textTurn('Added it.'));
    await runAssistant({ userId: user.id, text: 'add temporary' });
    expect(await prisma.item.count({ where: { userId: user.id } })).toBe(1);

    provider.scriptNext(toolTurn('undo_last_change', {}, 'call_2'));
    provider.scriptNext(textTurn('Undone.'));

    const res = await runAssistant({ userId: user.id, text: 'undo that' });
    expect(res.reply).toBe('Undone.');
    expect(await prisma.item.count({ where: { userId: user.id } })).toBe(0);
  });

  it('remembers a preference through the tool', async () => {
    const user = await createTestUser({ autoConfirm: true });
    created.push(user.id);

    provider.scriptNext(toolTurn('save_user_preference', { key: 'no_meetings_before', value: '11:00' }));
    provider.scriptNext(textTurn('Noted — nothing before 11.'));

    await runAssistant({ userId: user.id, text: "I don't take meetings before 11" });

    const facts = await prisma.memoryFact.findMany({ where: { userId: user.id } });
    expect(facts).toHaveLength(1);
    expect(facts[0]!.value).toBe('11:00');
    expect(facts[0]!.source).toBe('conversation');
  });

  it('persists both sides of the conversation', async () => {
    const user = await createTestUser();
    created.push(user.id);

    provider.scriptNext(textTurn('You are free after 2.'));

    const res = await runAssistant({ userId: user.id, text: 'am I free Thursday?' });

    const messages = await prisma.message.findMany({ where: { conversationId: res.conversationId } });
    expect(messages.some((m) => m.role === 'user')).toBe(true);
    expect(messages.some((m) => m.role === 'assistant')).toBe(true);
  });

  it('rejects an empty message before calling the model', async () => {
    const user = await createTestUser();
    created.push(user.id);
    await expect(runAssistant({ userId: user.id, text: '' })).rejects.toThrow();
  });
});
