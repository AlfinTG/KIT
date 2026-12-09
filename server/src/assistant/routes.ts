import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { assistantConfirmSchema, assistantMessageSchema } from '@kit/shared';
import { parse } from '../lib/validate.js';
import { authenticate } from '../plugins/auth.js';
import { stt } from '../providers/stt/index.js';
import { prisma } from '../db.js';
import { confirmActions, conversationHistory, discardActions, runAssistant } from './agent.js';

export async function assistantRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  // The expensive endpoint: rate-limited per user so one device cannot burn the budget.
  app.post(
    '/assistant/message',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: (req) => req.userId } } },
    async (req) => {
      const body = parse(assistantMessageSchema, req.body);
      return runAssistant({
        userId: req.userId,
        text: body.text,
        conversationId: body.conversationId ?? null,
        preview: body.preview,
        timezone: body.timezone,
      });
    },
  );

  app.post('/assistant/confirm', async (req) => {
    const body = parse(assistantConfirmSchema, req.body);
    return confirmActions(req.userId, body.conversationId, body.actionIds);
  });

  app.post('/assistant/discard', async (req) => {
    const body = parse(z.object({ conversationId: z.string().min(1) }), req.body);
    await discardActions(req.userId, body.conversationId);
    return { ok: true };
  });

  app.get<{ Querystring: { conversationId?: string } }>('/assistant/history', async (req) =>
    conversationHistory(req.userId, req.query.conversationId),
  );

  app.get('/assistant/conversations', async (req) => {
    const rows = await prisma.conversation.findMany({
      where: { userId: req.userId },
      orderBy: { updatedAt: 'desc' },
      take: 30,
      include: { messages: { orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    return {
      conversations: rows.map((c) => ({
        id: c.id,
        updatedAt: c.updatedAt.toISOString(),
        preview: c.messages[0]?.content.slice(0, 120) ?? null,
      })),
    };
  });

  /**
   * Optional server-side transcription. The app prefers on-device recognition and
   * only falls back here, so audio is never uploaded by default.
   */
  app.post('/assistant/transcribe', async (req) => {
    const file = await req.file();
    if (!file) throw new Error('No audio uploaded');
    const buffer = await file.toBuffer();
    const result = await stt().transcribe(buffer, { filename: file.filename || 'audio.m4a' });
    return { text: result.text, language: result.language };
  });
}
