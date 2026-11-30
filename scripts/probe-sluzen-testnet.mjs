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

const directlyInvoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (directlyInvoked) {
  try {
    const testnet = await probeHealth('testnet');
    const mainnet = await probeHealth('mainnet');
    console.log(JSON.stringify({ checkedAt: new Date().toISOString(), mode: 'read-only-health', testnet, mainnet }));
    console.log('PASS: network separation verified. No invite claimed, key created, payment signed, or settlement tested.');
  } catch (error) {
    console.error(`HOLD: ${error.message}`);
    process.exitCode = 1;
  }
}
