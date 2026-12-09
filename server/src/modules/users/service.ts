import type { UserDTO } from '@kit/shared';
import { prisma } from '../../db.js';
import { notFound } from '../../lib/errors.js';

function toUserDTO(u: {
  id: string;
  email: string;
  name: string;
  timezone: string;
  locale: string;
  createdAt: Date;
}): UserDTO {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    timezone: u.timezone,
    locale: u.locale,
    createdAt: u.createdAt.toISOString(),
  };
}

export async function getUser(userId: string): Promise<UserDTO> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw notFound('User not found');
  return toUserDTO(user);
}

export async function updateUser(
  userId: string,
  input: { name?: string; timezone?: string; locale?: string; onboardingCompleted?: boolean },
): Promise<UserDTO> {
  const user = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
      ...(input.locale !== undefined ? { locale: input.locale } : {}),
      ...(input.onboardingCompleted !== undefined ? { onboardingCompleted: input.onboardingCompleted } : {}),
    },
  });
  return toUserDTO(user);
}
