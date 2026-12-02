const { createPublicKey, verify } = require('node:crypto');

const issuer = 'https://token.actions.githubusercontent.com';
const audience = 'betmatrix-live-collector';
const workflow = 'gattoandrea91-eng/strumenti-andry-matched/.github/workflows/betmatrix-live-collector.yml@refs/heads/main';
let cached;

async function githubKeys() {
  if (cached?.expires > Date.now()) return cached.keys;
  const response = await fetch(issuer + '/.well-known/jwks', { redirect: 'error', signal: AbortSignal.timeout(3500) });
  if (!response.ok) throw Error('OIDC unavailable');
  const { keys } = await response.json();
  cached = { keys, expires: Date.now() + 300000 };
  return keys;
}

async function githubScheduler(header, loadKeys = githubKeys, now = Math.floor(Date.now() / 1000)) {
  if (typeof header !== 'string' || header.length > 12000 || !header.startsWith('Bearer ')) return false;
  const parts = header.slice(7).split('.');
  if (parts.length !== 3 || !parts.every(part => /^[\w-]+$/.test(part))) return false;
  try {
    const [encoding, payload, signature] = parts;
    const decode = part => JSON.parse(Buffer.from(part, 'base64url'));
    const alg = decode(encoding);
    const claims = decode(payload);
    if (alg.alg !== 'RS256' || typeof alg.kid !== 'string' ||
      claims.iss !== issuer || claims.aud !== audience || claims.repository_id !== '1182551483' ||
      claims.workflow_ref !== workflow || claims.ref !== 'refs/heads/main' ||
      !['schedule', 'workflow_dispatch'].includes(claims.event_name) ||
      !Number.isInteger(claims.exp) || claims.exp <= now ||
      !Number.isInteger(claims.nbf) || claims.nbf > now + 15 ||
      !Number.isInteger(claims.iat) || claims.iat < now - 360 || claims.iat > now + 15) return false;
    const key = (await loadKeys()).find(key => key.kid === alg.kid && key.kty === 'RSA');
    return !!key && verify('RSA-SHA256', Buffer.from(encoding+'.'+payload),
      createPublicKey({ key, format:'jwk' }), Buffer.from(signature,'base64url'));
  } catch {
    return false;
  }
}

module.exports = { githubScheduler };
