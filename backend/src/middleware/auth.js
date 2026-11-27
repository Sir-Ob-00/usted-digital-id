import { digest, fail } from '../services/core.js';
export function authentication({ db, secure, clock }) {
  const cookie = secure ? '__Host-usted' : 'usted';
  const accounts = db.collection('accounts');
  const sessions = db.collection('sessions');
  const cookieOptions = { httpOnly: true, sameSite: 'strict', secure, path: '/' };
  const sessionId = req => {
    const value = req.headers.cookie?.split(';').map(part => part.trim())
      .find(part => part.startsWith(cookie + '='))?.slice(cookie.length + 1);
    return value && /^[a-f0-9]{64}$/.test(value) ? digest(value) : null;
  };
  function requireRole(role) {
    return async (req, _res, next) => {
      const id = sessionId(req);
      const session = id && await sessions.findOne({ _id: id, expiresAt: { $gt: new Date(clock()) } });
      const account = session && await accounts.findOne({ _id: session.accountId, enabled: true, version: session.version },
        { projection: { passwordHash: 0 } });
      if (!account) fail(401, 'Sign in to continue.');
      if (role && account.role !== role) fail(403, 'This account cannot access that feature.');
      req.account = account;
      req.sessionId = id;
      next();
    };
  }

  return { cookie, cookieOptions, sessionId, requireRole };
}
