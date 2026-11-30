import test from 'node:test';
import assert from 'node:assert/strict';
import { probeHealth, validateHealth } from '../scripts/probe-sluzen-testnet.mjs';

const ok = (network) => ({ status: 'ok', environment: network, network: network === 'testnet' ? 'xrpl:1' : 'xrpl:0' });
const fakeResponse = (value, status = 200) => ({ status, text: async () => typeof value === 'string' ? value : JSON.stringify(value) });

test('matches the revised XRPL CAIP mapping without signing anything', () => {
  assert.deepEqual(validateHealth('testnet', ok('testnet')), ok('testnet'));
  assert.deepEqual(validateHealth('mainnet', ok('mainnet')), ok('mainnet'));
});

test('rejects testnet pointing at mainnet, including the old inverted labels', () => {
  assert.throws(() => validateHealth('testnet', ok('mainnet')), /health mismatch/);
  assert.throws(() => validateHealth('mainnet', ok('testnet')), /health mismatch/);
  assert.throws(() => validateHealth('testnet', { ...ok('testnet'), network: 'xrpl:0' }), /health mismatch/);
});

test('fails closed on wrong status, missing fields and unexpected network name', () => {
  assert.throws(() => validateHealth('testnet', { ...ok('testnet'), status: 'degraded' }), /health mismatch/);
  assert.throws(() => validateHealth('testnet', { status: 'ok' }), /health mismatch/);
  assert.throws(() => validateHealth('production', ok('mainnet')), /Unknown network/);
  assert.throws(() => validateHealth('testnet', null), /non-object/);
});

test('uses a fixed GET-only testnet health endpoint with redirects blocked', async () => {
  const calls = [];
  const response = await probeHealth('testnet', async (url, init) => {
    calls.push({ url, init });
    return fakeResponse(ok('testnet'));
  });
  assert.equal(response.network, 'xrpl:1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api-testnet.sluzen.network/health');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[0].init.body, undefined);
});

test('rejects redirect responses, invalid JSON, unexpected origin and oversized data', async () => {
  await assert.rejects(probeHealth('testnet', async () => fakeResponse('', 302)), /HTTP 302/);
  await assert.rejects(probeHealth('testnet', async () => fakeResponse('{invalid')), /invalid JSON/);
  await assert.rejects(probeHealth('testnet', async () => ({...fakeResponse(ok('testnet')), url:'https://api.sluzen.network/health'})), /unexpected response origin/);
  await assert.rejects(probeHealth('testnet', async () => fakeResponse('x'.repeat(5000))), /too large/);
});
