import { Router } from 'express';
export function routes(controller, requireRole) {
  const router = Router();
  router.get('/card', requireRole('student'), controller.card);
  router.get('/photo', requireRole('student'), controller.photo);
  router.post('/credential', requireRole('student'), controller.credential);
  return router;
}
