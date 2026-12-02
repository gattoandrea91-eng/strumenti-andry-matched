const assert = require('node:assert/strict');
const { test } = require('node:test');
const { generateKeyPairSync, sign } = require('node:crypto');
const { githubScheduler } = require('../lib/lfa-scheduler-auth');

test('accepts only signed scheduler tokens from the main-branch BetMatrix workflow', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const now = 1796234400;
  const claims = {
    iss: 'https://token.actions.githubusercontent.com', aud: 'betmatrix-live-collector',
    repository_id: '1182551483', ref: 'refs/heads/main',
    workflow_ref: 'gattoandrea91-eng/strumenti-andry-matched/.github/workflows/betmatrix-live-collector.yml@refs/heads/main',
    event_name: 'schedule', exp: now + 240, nbf: now - 1, iat: now - 1
  };
  const enc = x => Buffer.from(JSON.stringify(x)).toString('base64url');
  function token(values) {
    const input = enc({ alg:'RS256', kid:'test' })+'.'+enc(values);
    return 'Bearer '+input+'.'+sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url');
  }
  const keys = async () => [{ ...publicKey.export({ format:'jwk' }), kid:'test' }];
  assert.equal(await githubScheduler(token(claims), keys, now), true);
  assert.equal(await githubScheduler(token({ ...claims, ref:'refs/heads/another' }), keys, now), false);
  assert.equal(await githubScheduler(token({ ...claims, exp:now }), keys, now), false);
  assert.equal(await githubScheduler(token(claims)+'A', keys, now), false);
});
