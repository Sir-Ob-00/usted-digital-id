import { randomBytes, randomUUID, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { ObjectId } from 'mongodb';
import { SignJWT, compactVerify } from 'jose';

export const roles = ['student', 'verifier', 'admin'];
export const statuses = ['Active', 'Suspended', 'Deferred', 'Graduated'];
export const outcomes = ['accepted', 'expired', 'invalid', 'already_used', 'inactive', 'suspended'];
export const ttl = 30_000;
export const digest = value => createHash('sha256').update(value).digest('hex');
export const objectId = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value) ? new ObjectId(value) : null;
const derive = promisify(scrypt);

export async function passwordHash(password, salt = randomBytes(16).toString('hex')) {
  const hash = await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
  return salt + ':' + hash.toString('hex');
}

export async function passwordMatches(password, stored) {
  const expected = stored ?? ('0'.repeat(32) + ':' + '0'.repeat(128));
  const actual = await passwordHash(password, expected.split(':')[0]);
  return timingSafeEqual(Buffer.from(expected), Buffer.from(actual)) && Boolean(stored);
}

export function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function field(value, name, max, minimum = 1) {
  if (typeof value !== 'string' || value.trim().length < minimum || value.trim().length > max) {
    fail(400, name + ' must have ' + minimum + '–' + max + ' characters.');
  }
  return value.trim();
}

export function card(student) {
  const { _id, number, name, programme, status, photo } = student;
  return { id: _id, number, name, programme, status, hasPhoto: Boolean(photo),
    hall: student.hall ?? null, campus: student.campus ?? null, nationality: student.nationality ?? null,
    validityStartYear: student.validityStartYear ?? null, validityEndYear: student.validityEndYear ?? null };
}

export function credentials(privateKey, publicKey, clock = Date.now) {
  const type = 'usted-id+jwt';
  const issuer = 'usted-digital-id';
  return {
    async issue(subject) {
      const now = clock();
      const expiresAt = now + ttl;
      const token = await new SignJWT({})
        .setProtectedHeader({ alg: 'ES256', typ: type })
        .setIssuer(issuer).setSubject(String(subject)).setJti(randomUUID())
        .setIssuedAt(now / 1000).setExpirationTime(expiresAt / 1000).sign(privateKey);
      return { token, expiresAt };
    },
    async inspect(token) {
      if (typeof token !== 'string' || token.length > 1024) return null;
      try {
        const { payload, protectedHeader } = await compactVerify(token, publicKey, { algorithms: ['ES256'] });
        const claims = JSON.parse(new TextDecoder().decode(payload));
        const studentId = objectId(claims.sub);
        const issuedAt = Math.round(claims.iat * 1000);
        const expiresAt = Math.round(claims.exp * 1000);
        if (protectedHeader.typ !== type || claims.iss !== issuer || !studentId ||
            typeof claims.jti !== 'string' || !/^[a-f0-9-]{36}$/.test(claims.jti) ||
            typeof claims.iat !== 'number' || typeof claims.exp !== 'number' ||
            expiresAt - issuedAt !== ttl) return null;
        return { studentId, jti: claims.jti, issuedAt, expiresAt };
      } catch {
        return null;
      }
    }
  };
}
