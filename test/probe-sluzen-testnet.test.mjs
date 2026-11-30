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
  scheme: 'exact', network: 'xrpl:1', asset: 'XRP',
  payTo, maxAmountRequired: '1000', ...change
});
const challenge = (change = {}) => ({
  network: 'xrpl:1', currency: 'XRP', scheme: 'exact',
  destination: payTo, amount: 1000,
  nonce: 'fresh-one-time-test-nonce',
  expiration: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  accepts: [payment()], ...change
});
const header = (data) => Buffer.from(JSON.stringify(data)).toString('base64');
const challengeResponse = (value, status = 402) => ({
  status, headers: { get: (name) => name.toLowerCase() === 'payment-required' ? value : null }
});

test('unpaid probe checks SDK-signed destination/number plus independent quote with one GET', async () => {
  const calls = [];
  const data = await probeUnpaidChallenge('/demo-evaluation', expected, async (url, opts) => {
    calls.push({ url, opts });
    return challengeResponse(header(challenge()));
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
  const fixed = challenge();
  assert.deepEqual(decodePaymentRequired(header(fixed)), fixed);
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

test('honest SDK-shaped challenge passes; accepts amount is optional and may be numeric', () => {
  assert.equal(validateQuotedPayment(challenge(),expected).amountDrops,'1000');
  assert.equal(validateQuotedPayment(challenge({accepts:[payment({maxAmountRequired:1000, amount:1000})]}),expected).amountDrops,'1000');
  assert.equal(validateQuotedPayment(challenge({accepts:[payment({amount:'1000'})]}),expected).amountDrops,'1000');
});

test('swapping signed destination is refused even if accepts payTo is correct', () => {
  const malicious=challenge({destination:'rAttackerAddressButNotTheRecipient'});
  assert.equal(malicious.accepts[0].payTo,payTo);
  assert.throws(() => validateQuotedPayment(malicious,expected), /signed destination differs/);
  assert.throws(() => validateQuotedPayment(challenge({destination:undefined}),expected), /signed destination differs/);
  assert.throws(() => validateQuotedPayment(challenge({accepts:[payment({payTo:'rAttacker'})]}),expected), /accepts recipient differs/);
});

test('signed top-level amount is mandatory safe integer and exact drops', () => {
  for(const v of [1001, '1001', '1000', 0, -1, 1.1, 2**53, null, undefined]) {
    assert.throws(() => validateQuotedPayment(challenge({amount:v}),expected), /signed top-level amount/);
  }
  assert.throws(() => validateQuotedPayment(challenge({accepts:[payment({maxAmountRequired:'1001'})]}),expected), /maxAmountRequired/);
  assert.throws(() => validateQuotedPayment(challenge({accepts:[payment({maxAmountRequired:undefined})]}),expected), /maxAmountRequired/);
  assert.throws(() => validateQuotedPayment(challenge({accepts:[payment({amount:1001})]}),expected), /accepts amount/);
  assert.throws(() => validateQuotedPayment(challenge({accepts:[payment({amount:'01000'})]}),expected), /accepts amount/);
});

test('challenge requires XRP, a nonempty printable nonce and future expiration', () => {
  for(const variant of [{currency:undefined},{currency:'USDC'},{nonce:''},{nonce:undefined},{nonce:'bad\nnonce'},{expiration:null},{expiration:'not-a-date'}, {expiration:'2026-11-30T18:00:00'}, {expiration:new Date(Date.now()-1000).toISOString()}, {expiration:new Date(Date.now()+25*3600000).toISOString()}]) {
    assert.throws(() => validateQuotedPayment(challenge(variant),expected), /HOLD:/);
  }
  const epochSeconds=Math.floor((Date.now()+600000)/1000);
  assert.equal(validateQuotedPayment(challenge({expiration:epochSeconds}),expected).amountDrops,'1000');
});

test('multiple, mixed-chain or ambiguous accepts choices are refused', () => {
  assert.throws(() => validateQuotedPayment(challenge({accepts:[payment(),payment()]}),expected), /exactly one/);
  assert.throws(() => validateQuotedPayment(challenge({accepts:[]}),expected), /accepted payment method/);
  assert.throws(() => validateQuotedPayment(challenge({accepts:[payment({asset:'USDC'})]}),expected), /exact\/XRP/);
  assert.throws(() => validateQuotedPayment(challenge({accepts:[payment({network:'xrpl:0'})]}),expected), /accepted payment method/);
});

test('optional top-level aliases cannot contradict signed recipient and currency', () => {
  for(const variant of [{payTo:'rAttacker'}, {recipient:'rAttacker'}, {asset:'RLUSD'}]) {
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
