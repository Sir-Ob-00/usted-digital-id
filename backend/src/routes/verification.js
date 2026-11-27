import { Router } from 'express';
import express from 'express';
export function routes(controller, requireRole) {
  const router = Router();
  router.get('/checkpoints', requireRole('verifier'), controller.checkpoints);
  router.post('/scan', requireRole('verifier'), (req, res, next) => express.json({ limit: '4kb' })(req, res, error => { req.badScanBody = Boolean(error); next(); }), controller.scan);
  router.get('/photo/:id', requireRole('verifier'), controller.photo);
  return router;
}
