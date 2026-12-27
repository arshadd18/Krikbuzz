import { existsSync, lstatSync, realpathSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rootClient = path.join(projectRoot, 'node_modules', '@prisma', 'client');
const backendScope = path.join(projectRoot, 'backend', 'node_modules', '@prisma');
const backendClient = path.join(backendScope, 'client');

if (!existsSync(rootClient)) {
  console.log('Prisma client setup skipped: root @prisma/client package is not installed.');
  process.exit(0);
}

if (existsSync(backendClient)) {
  const entry = lstatSync(backendClient);
  if (entry.isSymbolicLink()) {
    try {
      if (realpathSync(backendClient) === realpathSync(rootClient)) {
        console.log('Prisma client junction already points to the root package.');
        process.exit(0);
      }
    } catch {
      // Do not replace a broken or unrelated junction.
    }
    console.warn('Prisma client setup skipped: backend client path is an existing junction.');
    process.exit(0);
  }

  console.log('Prisma client setup skipped: backend client path already exists.');
  process.exit(0);
}

if (existsSync(backendScope)) {
  const scope = lstatSync(backendScope);
  if (!scope.isDirectory() || scope.isSymbolicLink()) {
    console.warn('Prisma client setup skipped: backend @prisma path is not a regular directory.');
    process.exit(0);
  }
} else {
  // Create only the missing package scope under the backend workspace.
  const { mkdirSync } = await import('node:fs');
  mkdirSync(backendScope, { recursive: true });
}

symlinkSync(rootClient, backendClient, 'junction');
console.log('Created backend Prisma client junction to the root package.');
