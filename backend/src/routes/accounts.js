import { Router } from 'express';
export function routes(controller, requireRole) {
  const router = Router();
  router.get('/accounts', controller.list);
  router.post('/accounts', controller.create);
  router.patch('/accounts/:id', controller.update);
  return router;
}
