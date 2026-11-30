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

export async function probeUnpaidChallenge(routePath, request = fetch) {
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
  return validateTestnetChallenge(decodePaymentRequired(header));
}

const directlyInvoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (directlyInvoked) {
  try {
    if (process.argv.length !== 2 &&
        !(process.argv.length === 4 && process.argv[2] === '--challenge-path')) {
      throw new Error('Usage: node scripts/probe-sluzen-testnet.mjs [--challenge-path /disposable-route]');
    }
    const testnet = await probeHealth('testnet');
    const mainnet = await probeHealth('mainnet');
    const result = { checkedAt: new Date().toISOString(), mode: 'read-only', testnet, mainnet };
    if (process.argv[2] === '--challenge-path') {
      result.challenge = await probeUnpaidChallenge(process.argv[3]);
    }
    console.log(JSON.stringify(result));
    console.log('PASS: read-only network checks; no invite claim, SDK invocation, signing or settlement.');
  } catch (error) {
    console.error('HOLD: ' + error.message);
    process.exitCode = 1;
  }
}
