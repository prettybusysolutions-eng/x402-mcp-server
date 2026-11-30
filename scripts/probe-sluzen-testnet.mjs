/**
 * Read-only Sluzen network separation preflight.
 * No SDK install, invite, credentials, signing, settlement, or route registration.
 * A passing health check is NOT proof of correct settlement, SDK safety, or demand.
 *
 * Run: node scripts/probe-sluzen-testnet.mjs
 */
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const HEALTH = Object.freeze({
  testnet: Object.freeze({
    url: 'https://api-testnet.sluzen.network/health',
    environment: 'testnet',
    network: 'xrpl:1',
  }),
  mainnet: Object.freeze({
    url: 'https://api.sluzen.network/health',
    environment: 'mainnet',
    network: 'xrpl:0',
  }),
});

export function validateHealth(which, data) {
  const expected = HEALTH[which];
  if (!expected) throw new Error('Unknown network (fail closed)');
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`${which} returned a non-object health response`);
  }
  if (data.status !== 'ok' || data.environment !== expected.environment || data.network !== expected.network) {
    throw new Error(`${which} health mismatch: expected status=ok, environment=${expected.environment}, network=${expected.network}`);
  }
  return { environment: data.environment, network: data.network, status: data.status };
}

export async function probeHealth(which, request = fetch) {
  const expected = HEALTH[which];
  if (!expected) throw new Error('Unknown network (fail closed)');
  const response = await request(expected.url, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers: { Accept: 'application/json' },
  });
  if (response.status !== 200) throw new Error(`${which} health HTTP ${response.status}; no further action`);
  if (response.url && response.url !== expected.url) throw new Error(`${which} health unexpected response origin`);
  const raw = await response.text();
  if (Buffer.byteLength(raw, 'utf8') > 4096) throw new Error(`${which} health response too large`);
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error(`${which} health returned invalid JSON`); }
  return validateHealth(which, data);
}

/**
 * An unpaid challenge is not a payment. No payment key is imported or used.
 * Refuse all origins except the hard-coded Sluzen TESTNET API, and accept only
 * a single, explicitly provided, query-free GET route.
 */
export function validateRoutePath(path) {
  if (typeof path !== 'string' || path.length < 2 || path.length > 256) {
    throw new Error('Require an explicit short route path');
  }
  if (!/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(path)) {
    throw new Error('Refuse route paths with query, encoding, dot segments or ambiguous URL syntax');
  }
  if (path === '/health' || path.startsWith('/trial') || path.startsWith('/app')) {
    throw new Error('Require a disposable unpaid API route, not console or health');
  }
  return path;
}

export function decodePaymentRequired(encoded) {
  if (typeof encoded !== 'string' || encoded.length === 0 || encoded.length > 8192 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 === 1) {
    throw new Error('Missing or invalid PAYMENT-REQUIRED base64');
  }
  const raw = Buffer.from(encoded, 'base64');
  if (raw.length > 4096 || raw.toString('base64').replace(/=+$/, '') !== encoded.replace(/=+$/, '')) {
    throw new Error('Noncanonical or oversized PAYMENT-REQUIRED');
  }
  try {
    const obj = JSON.parse(raw.toString('utf8'));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('not an object');
    return obj;
  } catch {
    throw new Error('Invalid PAYMENT-REQUIRED JSON');
  }
}

export function validateTestnetChallenge(challenge) {
  if (!challenge || typeof challenge !== 'object' || Array.isArray(challenge) ||
      challenge.network !== 'xrpl:1') {
    throw new Error('HOLD: HTTP 402 challenge is not explicitly XRPL testnet (xrpl:1)');
  }
  if (challenge.currency !== undefined && challenge.currency !== 'XRP') {
    throw new Error('HOLD: testnet PoC only permits XRP-denominated challenges');
  }
  if (challenge.scheme !== undefined && challenge.scheme !== 'exact') {
    throw new Error('HOLD: unexpected challenge payment scheme');
  }
  if (challenge.accepts !== undefined) {
    if (!Array.isArray(challenge.accepts) || challenge.accepts.length === 0 ||
        challenge.accepts.some(a => !a || typeof a !== 'object' || a.network !== 'xrpl:1' ||
          (a.currency !== undefined && a.currency !== 'XRP') ||
          (a.scheme !== undefined && a.scheme !== 'exact'))) {
      throw new Error('HOLD: at least one accepted payment method is not XRPL testnet XRP');
    }
  }
  return { network: 'xrpl:1', currency: challenge.currency ?? null, scheme: challenge.scheme ?? null };
}

/**
 * Match the 402 payment terms to terms independently confirmed with the route
 * owner; NEVER learn the "expected" price/recipient from the same 402 header.
 * This is quote inspection, NOT authorization to sign or transmit payment.
 */
export function validateExpectedQuote(expected) {
  if (!expected || typeof expected !== 'object' || Array.isArray(expected)) {
    throw new Error('HOLD: independent payment policy required');
  }
  const { payTo, amountDrops } = expected;
  if (typeof payTo !== 'string' || !/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(payTo)) {
    throw new Error('HOLD: expected classic XRPL receiving address must be provided');
  }
  if (typeof amountDrops !== 'string' || !/^[1-9]\d{0,4}$/.test(amountDrops) ||
      BigInt(amountDrops) > 10000n) {
    throw new Error('HOLD: expected drops must be a positive integer string, capped at 10000 (0.01 XRP)');
  }
  return {payTo, amountDrops};
}

/**
 * SDK 2.0.1 signing path consumes TOP-LEVEL destination + numeric amount.
 * Accepts[] is auxiliary, never the authority for signed destination or amount.
 * No signing is performed here.
 */
function sameDrops(value, required) {
  return (typeof value === 'string' || Number.isSafeInteger(value)) &&
    String(value) === required;
}

function challengeExpirationMs(value) {
  // Strictly accept epoch seconds, epoch milliseconds, or an offset-aware ISO
  // time. Reject ambiguous timezone-free strings, fractions and bad dates.
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return value < 1e11 ? value * 1000 : value;
  }
  if (typeof value === 'string' &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) {
    return Date.parse(value);
  }
  return NaN;
}

export function validateQuotedPayment(challenge, expected, nowMs = Date.now()) {
  const {payTo, amountDrops} = validateExpectedQuote(expected);
  validateTestnetChallenge(challenge);
  if (typeof challenge.nonce !== 'string' || challenge.nonce.length === 0 ||
      challenge.nonce.length > 256 || !/^[\x21-\x7e]+$/.test(challenge.nonce)) {
    throw new Error('HOLD: nonce missing or invalid');
  }
  const expiresAt = challengeExpirationMs(challenge.expiration);
  if (!Number.isFinite(expiresAt) || !Number.isFinite(nowMs) ||
      expiresAt <= nowMs || expiresAt > nowMs + 24 * 60 * 60 * 1000) {
    throw new Error('HOLD: challenge expiration missing, expired or outside 24h safety window');
  }
  if (challenge.currency !== 'XRP') {
    throw new Error('HOLD: top-level currency must be XRP');
  }
  if (challenge.destination !== payTo) {
    throw new Error('HOLD: signed destination differs from independently verified recipient');
  }
  if (!Number.isSafeInteger(challenge.amount) || challenge.amount < 1 ||
      String(challenge.amount) !== amountDrops) {
    throw new Error('HOLD: signed top-level amount differs from exact expected XRP drops');
  }
  if (!Array.isArray(challenge.accepts) || challenge.accepts.length !== 1) {
    throw new Error('HOLD: exactly one XRPL testnet payment option is required');
  }
  const payment = challenge.accepts[0];
  if (payment.scheme !== 'exact' || payment.network !== 'xrpl:1' || payment.asset !== 'XRP') {
    throw new Error('HOLD: payment option must be exact/XRP/xrpl:1');
  }
  if (payment.payTo !== payTo) {
    throw new Error('HOLD: accepts recipient differs from independently verified address');
  }
  if (!sameDrops(payment.maxAmountRequired, amountDrops)) {
    throw new Error('HOLD: accepts maxAmountRequired differs from expected drops');
  }
  if (payment.amount !== undefined && !sameDrops(payment.amount, amountDrops)) {
    throw new Error('HOLD: accepts amount differs from expected drops');
  }
  // Optional aliases must agree; signed fields above are always mandatory.
  for (const [name, required] of Object.entries({
    payTo, recipient: payTo, asset: 'XRP',
  })) {
    if (Object.hasOwn(challenge, name) && challenge[name] !== required) {
      throw new Error('HOLD: conflicting top-level payment field ' + name);
    }
  }
  return { network:'xrpl:1', asset:'XRP', payTo, amountDrops, result:'matched-unpaid-quote-only' };
}

export async function probeUnpaidChallenge(routePath, expected, request = fetch) {
  // Refuse invalid independent policy before any HTTP request.
  validateExpectedQuote(expected);
  const path = validateRoutePath(routePath);
  const url = 'https://api-testnet.sluzen.network' + path;
  const response = await request(url, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers: { Accept: 'application/json' },
  });
  if (response.status !== 402) throw new Error('HOLD: expected unpaid HTTP 402; got ' + response.status);
  if (response.url && response.url !== url) throw new Error('HOLD: challenge origin/URL changed');
  const header = response.headers?.get?.('payment-required');
  return validateQuotedPayment(decodePaymentRequired(header), expected);
}

const directlyInvoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (directlyInvoked) {
  try {
    const challengeMode = process.argv.length === 8 &&
      process.argv[2] === '--challenge-path' &&
      process.argv[4] === '--expected-pay-to' &&
      process.argv[6] === '--expected-drops';
    if (process.argv.length !== 2 && !challengeMode) {
      throw new Error('Usage: node scripts/probe-sluzen-testnet.mjs [--challenge-path /disposable-route --expected-pay-to r... --expected-drops 1000]');
    }
    const expected = challengeMode ? { payTo:process.argv[5], amountDrops:process.argv[7] } : null;
    const testnet = await probeHealth('testnet');
    const mainnet = await probeHealth('mainnet');
    const result = { checkedAt: new Date().toISOString(), mode: 'read-only', testnet, mainnet };
    if (challengeMode) {
      result.challenge = await probeUnpaidChallenge(process.argv[3], expected);
    }
    console.log(JSON.stringify(result));
    console.log('PASS: read-only network checks; no invite claim, SDK invocation, signing or settlement.');
  } catch (error) {
    console.error('HOLD: ' + error.message);
    process.exitCode = 1;
  }
}
