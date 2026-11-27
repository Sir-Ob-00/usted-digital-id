import { Router } from 'express';
export function routes(controller, requireRole) {
  const router = Router();
  router.get('/students', controller.list);
  router.post('/students', controller.create);
  router.patch('/students/:id', controller.update);
  router.get('/students/:id/photo', controller.photo);
  router.put('/students/:id/photo', controller.savePhoto);
  router.post('/import', controller.importCsv);
  return router;
}
