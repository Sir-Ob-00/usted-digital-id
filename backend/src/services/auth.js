import { fail, passwordHash, passwordMatches, digest } from './core.js';
import { randomBytes } from 'node:crypto';
export function authService({ db, clock }, { sessionId }) {
  const accounts = db.collection('accounts');
  const sessions = db.collection('sessions');
  return {
    async login(input) {
      const { username, password } = input.body ?? {};
      if (typeof username !== 'string' || username.length > 100 || typeof password !== 'string' || password.length > 128) {
        fail(400, 'Enter a valid username and password.');
    }
    const account = await accounts.findOne({ username: username.trim().toLowerCase() });
    if (!await passwordMatches(password, account?.passwordHash) || !account?.enabled) fail(401, 'Sign-in failed.');
    const raw = randomBytes(32).toString('hex');
    const old = sessionId(input);
    if (old) await sessions.deleteOne({ _id: old });
    const maxAge = 8 * 60 * 60 * 1000;
    await sessions.insertOne({ _id: digest(raw), accountId: account._id, version: account.version, expiresAt: new Date(clock() + maxAge) });
    return { raw, maxAge, role: account.role };
    },
    logout: input => sessions.deleteOne({ _id: input.sessionId })
  };
}
