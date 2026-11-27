import { createPrivateKey, createPublicKey } from 'node:crypto';
export function configuration() {
  const { APP_ORIGIN, MONGO_URI, QR_PRIVATE_KEY_BASE64, NODE_ENV, TRUST_PROXY_HOPS } = process.env;
  if (!APP_ORIGIN || !MONGO_URI || !QR_PRIVATE_KEY_BASE64) throw new Error('Configure APP_ORIGIN, MONGO_URI and QR_PRIVATE_KEY_BASE64.');
  const origin = new URL(APP_ORIGIN);
  if (origin.origin !== APP_ORIGIN || (NODE_ENV === 'production' && origin.protocol !== 'https:')) {
    throw new Error('Configure an exact APP_ORIGIN. Production requires HTTPS.');
  }
  const privateKey = createPrivateKey(Buffer.from(QR_PRIVATE_KEY_BASE64, 'base64'));
  if (privateKey.asymmetricKeyType !== 'ec' || privateKey.asymmetricKeyDetails.namedCurve !== 'prime256v1') {
    throw new Error('QR_PRIVATE_KEY_BASE64 must contain a P-256 private key.');
  }
  const publicKey = createPublicKey(privateKey);
  const checkpoints = (process.env.CHECKPOINTS || 'Main Gate,Library,Exam Hall').split(',').map(value => value.trim()).filter(Boolean);
  return { privateKey, publicKey, origin: origin.origin, secure: origin.protocol === 'https:', checkpoints, trustProxy: Number(TRUST_PROXY_HOPS || 0), mongoUri: MONGO_URI, database: process.env.MONGO_DB || 'usted_id', port: Number(process.env.PORT || 3000), host: process.env.BIND_HOST || '127.0.0.1' };
}
