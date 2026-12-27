import { Router } from 'express';
import { requireRole } from '../../middleware/role.middleware.js';

export function createSimulationRoutes({ authenticate, controller }) {
  if (typeof authenticate !== 'function') throw new TypeError('authenticate must be a function');
  if (!controller || typeof controller.simulate !== 'function') throw new TypeError('controller must provide simulate');
  const router = Router();
  router.post('/:id/simulate', authenticate, requireRole('ADMIN'), controller.simulate);
  return router;
}
