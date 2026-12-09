import type { MemoryFactDTO } from '@kit/shared';
import type { z } from 'zod';
import type { memoryFactCreateSchema, memoryFactUpdateSchema } from '@kit/shared';
import { prisma } from '../../db.js';
import { notFound } from '../../lib/errors.js';

function toDTO(f: {
  id: string;
  userId: string;
  key: string;
  value: string;
  source: string;
  createdAt: Date;
}): MemoryFactDTO {
  return {
    id: f.id,
    userId: f.userId,
    key: f.key,
    value: f.value,
    source: f.source as MemoryFactDTO['source'],
    createdAt: f.createdAt.toISOString(),
  };
}

export async function listMemory(userId: string): Promise<MemoryFactDTO[]> {
  const rows = await prisma.memoryFact.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
  return rows.map(toDTO);
}

/** Keyed facts: storing the same key again overwrites it, so memory stays a set, not a log. */
export async function upsertMemory(
  userId: string,
  input: z.infer<typeof memoryFactCreateSchema>,
): Promise<MemoryFactDTO> {
  const fact = await prisma.memoryFact.upsert({
    where: { userId_key: { userId, key: input.key } },
    update: { value: input.value, source: input.source },
    create: { userId, key: input.key, value: input.value, source: input.source },
  });
  return toDTO(fact);
}

export async function updateMemory(
  userId: string,
  id: string,
  input: z.infer<typeof memoryFactUpdateSchema>,
): Promise<MemoryFactDTO> {
  const existing = await prisma.memoryFact.findFirst({ where: { id, userId } });
  if (!existing) throw notFound('Memory fact not found');
  const fact = await prisma.memoryFact.update({
    where: { id },
    data: { ...(input.key !== undefined ? { key: input.key } : {}), ...(input.value !== undefined ? { value: input.value } : {}) },
  });
  return toDTO(fact);
}

export async function deleteMemory(userId: string, id: string): Promise<void> {
  const res = await prisma.memoryFact.deleteMany({ where: { id, userId } });
  if (res.count === 0) throw notFound('Memory fact not found');
}
