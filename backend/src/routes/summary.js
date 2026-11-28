import { Router } from 'express';
export function routes(controller) {
  const router = Router();
  router.get('/summary', controller.get);
  return router;
}
