import bcrypt from 'bcryptjs';
import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { createAuthToken, toPublicUser } from './auth.token.js';

export async function createUser({ name, email, password }) {
  try {
    const user = await prisma.user.create({
      data: { name, email, passwordHash: await bcrypt.hash(password, 12), role: 'FAN' },
      select: { id: true, name: true, email: true, role: true },
    });
    return { token: createAuthToken(user.id), user: toPublicUser(user) };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const duplicate = new Error('Email is already registered');
      duplicate.status = 409;
      throw duplicate;
    }
    throw error;
  }
}

export async function loginUser({ email, password }) {
  const user = await prisma.user.findUnique({ where: { email } });
  const passwordMatches = user ? await bcrypt.compare(password, user.passwordHash) : false;
  if (!passwordMatches) {
    const error = new Error('Invalid email or password');
    error.status = 401;
    throw error;
  }
  return { token: createAuthToken(user.id), user: toPublicUser(user) };
}
