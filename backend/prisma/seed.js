import bcrypt from 'bcryptjs';
import { prisma } from '../src/lib/prisma.js';
import { env } from '../src/config/env.js';

try {
  if (env.ADMIN_NAME && env.ADMIN_EMAIL && env.ADMIN_PASSWORD) {
    const email = env.ADMIN_EMAIL.trim().toLowerCase();
    const existing = await prisma.user.findUnique({ where: { email } });
    if (!existing) {
      await prisma.user.create({ data: { name: env.ADMIN_NAME.trim(), email, passwordHash: await bcrypt.hash(env.ADMIN_PASSWORD, 12), role: 'ADMIN' } });
      console.log('Admin account created.');
    } else {
      console.log('Configured admin email already exists; account left unchanged.');
    }
  } else {
    console.log('Admin bootstrap skipped; set ADMIN_NAME, ADMIN_EMAIL, and ADMIN_PASSWORD to create an admin.');
  }

  await prisma.match.upsert({
    where: { id: 'demo' },
    update: {},
    create: { id: 'demo', homeTeam: 'India', awayTeam: 'Australia', status: 'LIVE' },
  });
  console.log('Demo match is ready.');
} finally {
  await prisma.$disconnect();
}
