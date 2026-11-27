import { Router } from 'express';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
export function routes(controller, requireRole) {
  const router = Router();
  router.post('/login', rateLimit({ windowMs: 60_000, limit: 12, handler: (_req, res) => res.status(429).json({ error: 'Too many sign-in attempts. Try again in a minute.' }) }), express.json({ limit: '4kb' }), controller.login);
  router.get('/me', requireRole(), controller.me);
  router.post('/logout', requireRole(), controller.logout);
  return router;
}
