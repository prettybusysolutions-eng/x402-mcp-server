import test from 'node:test';
import assert from 'node:assert/strict';
import { probeHealth, validateHealth, probeUnpaidChallenge, validateTestnetChallenge, decodePaymentRequired, validateRoutePath, validateQuotedPayment } from '../scripts/probe-sluzen-testnet.mjs';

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



const payTo = 'rN7n3473SaZBCG4dFL83w7a1RXtXtbk2D9';
const expected = {payTo, amountDrops:'1000'};
const payment = (change = {}) => ({
  scheme: 'exact', network: 'xrpl:1', asset: 'XRP', payTo, amount: '1000', ...change
});
const challenge = (change = {}) => ({
  network: 'xrpl:1', currency: 'XRP', scheme: 'exact',
  accepts: [payment()], ...change
});
const header = (data) => Buffer.from(JSON.stringify(data)).toString('base64');
const challengeResponse = (value, status = 402) => ({
  status, headers: { get: (name) => name.toLowerCase() === 'payment-required' ? value : null }
});

test('unpaid probe checks exact independently confirmed quote using one GET and no keys', async () => {
  const calls = [];
  const data = await probeUnpaidChallenge('/demo-evaluation', expected, async (url, opts) => {
    calls.push({ url, opts });
    return challengeResponse(header(challenge({nonce:'test-secret-not-to-print'})));
  });
  assert.deepEqual(data, {
    network:'xrpl:1', asset:'XRP', payTo, amountDrops:'1000', result:'matched-unpaid-quote-only'
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api-testnet.sluzen.network/demo-evaluation');
  assert.equal(calls[0].opts.method, 'GET');
  assert.equal(calls[0].opts.redirect, 'error');
  assert.equal(calls[0].opts.body, undefined);
  assert.equal(calls[0].opts.headers.Authorization, undefined);
});

test('challenge refuses production, missing and inverted network labels', () => {
  assert.throws(() => validateTestnetChallenge(challenge({network:'xrpl:0'})), /not explicitly XRPL testnet/);
  assert.throws(() => validateTestnetChallenge(challenge({network:undefined})), /not explicitly XRPL testnet/);
  assert.throws(() => validateTestnetChallenge(null), /not explicitly XRPL testnet/);
  assert.throws(() => validateTestnetChallenge(challenge({accepts:[{network:'xrpl:0'}]})), /accepted payment method/);
  assert.throws(() => validateTestnetChallenge(challenge({accepts:[]})), /accepted payment method/);
});

test('challenge rejects mismatched currency, scheme and nested Base methods', () => {
  assert.throws(() => validateTestnetChallenge(challenge({currency:'USDC'})), /XRP-denominated/);
  assert.throws(() => validateTestnetChallenge(challenge({scheme:'paychan'})), /scheme/);
  assert.throws(() => validateTestnetChallenge(challenge({accepts:[payment(), {network:'eip155:8453',currency:'USDC'}]})), /accepted payment method/);
});

test('payment-required parser rejects missing, malformed, oversized and noncanonical base64', () => {
  for (const bad of [null, '', '@@@', 'YQ====', header({}).repeat(2000)]) {
    assert.throws(() => decodePaymentRequired(bad), /PAYMENT-REQUIRED/);
  }
  assert.throws(() => decodePaymentRequired(Buffer.from('not-json').toString('base64')), /JSON/);
  assert.deepEqual(decodePaymentRequired(header(challenge())), challenge());
});

test('route path rejects query strings, scheme swaps, traversal and encoded URLs', () => {
  for (const bad of ['/trial?invite=private', '/abc?x=1', 'https://api.sluzen.network/health', '//evil.com/x', '/a/../b', '/a%2Fb', '/a#x', '/health', '/app', '']) {
    assert.throws(() => validateRoutePath(bad), /route|Refuse|Require/);
  }
  assert.equal(validateRoutePath('/test-route_01'), '/test-route_01');
});

test('probe refuses unexpected status, redirect URL and missing challenge header', async () => {
  await assert.rejects(probeUnpaidChallenge('/demo', expected, async () => challengeResponse(header(challenge()), 200)), /expected unpaid HTTP 402/);
  await assert.rejects(probeUnpaidChallenge('/demo', expected, async () => ({
    ...challengeResponse(header(challenge())), url:'https://api.sluzen.network/demo'
  })), /URL changed/);
  await assert.rejects(probeUnpaidChallenge('/demo', expected, async () => challengeResponse(null)), /PAYMENT-REQUIRED/);
});

test('quote must pin recipient and exact drops, with no alternate pay option', () => {
  assert.deepEqual(validateQuotedPayment(challenge(),expected).amountDrops,'1000');
  assert.throws(() => validateQuotedPayment(challenge({accepts:[payment({payTo:'rUnexpectedRecipient'})]}),expected), /recipient differs/);
  assert.throws(() => validateQuotedPayment(challenge({accepts:[payment({amount:'1001'})]}),expected), /amount differs/);
  assert.throws(() => validateQuotedPayment(challenge({accepts:[payment({amount:'0'})]}),expected), /amount differs/);
  assert.throws(() => validateQuotedPayment(challenge({accepts:[payment({amount:1000})]}),expected), /amount differs/);
  assert.throws(() => validateQuotedPayment(challenge({accepts:[payment({asset:'USDC'})]}),expected), /exact\/XRP/);
  assert.throws(() => validateQuotedPayment(challenge({accepts:[payment(),payment()]}),expected), /exactly one/);
  assert.throws(() => validateQuotedPayment(challenge({accepts:[]}),expected), /accepted payment method/);
});

test('unexpected top-level recipient or amount alias blocks the quote', () => {
  for(const variant of [{payTo:'rAttacker'}, {recipient:'rAttacker'}, {asset:'RLUSD'}, {amount:'10000'}]) {
    assert.throws(() => validateQuotedPayment(challenge(variant),expected), /conflicting top-level/);
  }
});

test('policy must be independently supplied, valid and under strict 0.01 XRP ceiling', async () => {
  for (const policy of [undefined, {}, {payTo:'bad',amountDrops:'1000'}, {payTo,amountDrops:'0'},
    {payTo,amountDrops:'10001'}, {payTo,amountDrops:'1.0'}, {payTo,amountDrops:1000},
    {payTo,amountDrops:'01'}]) {
    assert.throws(() => validateQuotedPayment(challenge(),policy), /HOLD:/);
    await assert.rejects(probeUnpaidChallenge('/demo',policy,async()=>{throw Error('must not request');}), /HOLD:/);
  }
});
