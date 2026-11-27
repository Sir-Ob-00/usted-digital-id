import { Router } from 'express';
export function routes(controller, requireRole) {
  const router = Router();
  router.get('/logs', controller.list);
  return router;
}
