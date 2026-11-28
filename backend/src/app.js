import express, { Router } from 'express';
import helmet from 'helmet';
import { fileURLToPath } from 'node:url';
import { credentials } from './services/core.js';
import { authentication } from './middleware/auth.js';
import { controllers as authControllers } from './controllers/auth.js';
import { routes as authRoutes } from './routes/auth.js';
import { controllers as studentControllers } from './controllers/student.js';
import { routes as studentRoutes } from './routes/student.js';
import { controllers as verificationControllers } from './controllers/verification.js';
import { routes as verificationRoutes } from './routes/verification.js';
import { controllers as adminStudentsControllers } from './controllers/admin-students.js';
import { routes as adminStudentsRoutes } from './routes/admin-students.js';
import { controllers as accountsControllers } from './controllers/accounts.js';
import { routes as accountsRoutes } from './routes/accounts.js';
import { controllers as logsControllers } from './controllers/logs.js';
import { routes as logsRoutes } from './routes/logs.js';
import { authService } from './services/auth.js';
import { studentService } from './services/student.js';
import { verificationService } from './services/verification.js';
import { adminStudentsService } from './services/admin-students.js';
import { accountsService } from './services/accounts.js';
import { logsService } from './services/logs.js';
import { summaryService } from './services/summary.js';
import { controllers as summaryControllers } from './controllers/summary.js';
import { routes as summaryRoutes } from './routes/summary.js';

export function application({ db, client, privateKey, publicKey, origin, checkpoints, secure = false, trustProxy = 0, clock = Date.now }) {
  const app = express();
  const context = { db, client, checkpoints, clock, qr: credentials(privateKey, publicKey, clock) };
  const auth = authentication({ db, secure, clock });
  const { requireRole } = auth;
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy || false);
  app.use(helmet({
    strictTransportSecurity: secure,
    contentSecurityPolicy: { directives: {
      'img-src': ["'self'", 'data:', 'blob:'],
      'upgrade-insecure-requests': secure ? [] : null
    } }
  }));
  app.use((req, res, next) => {
    if (secure && !req.secure) return res.status(400).send('HTTPS required.');
    res.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    next();
  });
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD'].includes(req.method) && req.get('Origin') !== origin) {
      return next(Object.assign(new Error('Request origin rejected.'), { status: 403 }));
    }
    next();
  });

  app.use('/api', authRoutes(authControllers(authService(context, auth), auth), requireRole));
  app.use('/api/student', studentRoutes(studentControllers(studentService(context)), requireRole));
  app.use('/api/verifier', verificationRoutes(verificationControllers(verificationService(context)), requireRole));
  const admin = Router();
  admin.use(requireRole('admin'), express.json({ limit: '3mb' }));
  admin.use(summaryRoutes(summaryControllers(summaryService(context))));
  admin.use(adminStudentsRoutes(adminStudentsControllers(adminStudentsService(context)), requireRole));
  admin.use(accountsRoutes(accountsControllers(accountsService(context)), requireRole));
  admin.use(logsRoutes(logsControllers(logsService(context)), requireRole));
  app.use('/api/admin', admin);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint unavailable.' }));
  app.get('/vendor/jsqr.js', (_req, res) => res.sendFile(fileURLToPath(new URL('../../node_modules/jsqr/dist/jsQR.js', import.meta.url))));
  app.use(express.static(fileURLToPath(new URL('../../frontend/', import.meta.url))));
  app.use((error, _req, res, _next) => {
    if (!error.status) console.error('Request failed:', error.name, error.code ?? '');
    if (error.code === 11000) return res.status(409).json({ error: 'A record with that identifier already exists.' });
    res.status(error.status ?? 503).json({
      error: error.status && error.status < 500 && !error.type ? error.message :
        error.type ? 'Invalid request body.' : 'Service unavailable. Try again.'
    });
  });
  return app;
}
