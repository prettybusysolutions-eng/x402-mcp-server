/**
 * Sluzen testnet SDK pre-execution gate. This file intentionally DOES NOT
 * launch `pay`, sign a payment, access any wallet or import the SDK.
 *
 * Safe commands:
 *   node scripts/sluzen-testnet-pay-gate.mjs --verify-tarball /path/sdk-2.0.1.tgz
 *   SLUZEN_API_URL=https://api-testnet.sluzen.network \
 *   XRPL_NODE=wss://s.altnet.rippletest.net:51233 \
 *   SLUZEN_HANDSHAKE_PATH=/disposable-route \
 *     node scripts/sluzen-testnet-pay-gate.mjs --check-only
 *
 * Any invocation with --pay is categorically refused until source provenance,
 * executable audit, an isolated runner and egress control have been validated.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { validateRoutePath } from './probe-sluzen-testnet.mjs';

export const SDK_PIN = Object.freeze({
  name: '@sluzen/sdk',
  version: '2.0.1',
  integrity: 'sha512-6Kuz2cehAoEhgTLe09y/neNiHo8tVMAk3mkbblaIf5vn3MqqMkUZug2O622/Qj/VVc6glNrgdRDU3QwD4vMMCg==',
});

export function verifySdkTarball(bytes, expected = SDK_PIN.integrity) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > 10 * 1024 * 1024) {
    throw new Error('HOLD: SDK tarball missing or unexpectedly large');
  }
  const actual = 'sha512-' + createHash('sha512').update(bytes).digest('base64');
  if (actual !== expected) {
    throw new Error('HOLD: SDK archive SHA-512 does not match pinned npm integrity');
  }
  return { version: SDK_PIN.version, sha512Matched: true };
}

export function assertPayConfig(env) {
  if (!env || typeof env !== 'object') throw new Error('HOLD: no environment');
  if (env.SLUZEN_API_URL !== 'https://api-testnet.sluzen.network') {
    throw new Error('HOLD: SLUZEN_API_URL must be the exact testnet API origin');
  }
  if (env.XRPL_NODE !== 'wss://s.altnet.rippletest.net:51233') {
    throw new Error('HOLD: XRPL_NODE must be the pinned XRPL testnet endpoint');
  }
  validateRoutePath(env.SLUZEN_HANDSHAKE_PATH);
  for (const [name, value] of Object.entries(env)) {
    if (!value) continue;
    if (name === 'NODE_OPTIONS' || /(?:SEED|PRIVATE_KEY|SECRET|API_KEY|ACCESS_TOKEN|AUTH_TOKEN)/i.test(name)) {
      throw new Error('HOLD: sensitive host credential variable present; use a fresh faucet wallet only in a restricted disposable container');
    }
  }
  return { apiOrigin: env.SLUZEN_API_URL, xrplNode: env.XRPL_NODE, path: env.SLUZEN_HANDSHAKE_PATH, mode: 'check-only' };
}

const directlyInvoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (directlyInvoked) {
  try {
    if (process.argv[2] === '--verify-tarball' && process.argv.length === 4) {
      const bytes = readFileSync(process.argv[3]);
      console.log(JSON.stringify(verifySdkTarball(bytes)));
      console.log('PASS: exact SDK bytes matched; provenance and safety remain UNVERIFIED.');
    } else if (process.argv[2] === '--check-only' && process.argv.length === 3) {
      console.log(JSON.stringify(assertPayConfig(process.env)));
      console.log('PASS: testnet configuration shape only; payment remains DISABLED.');
    } else {
      throw new Error('HOLD: payment execution not implemented or authorized; use --check-only or --verify-tarball');
    }
  } catch (error) {
    console.error('HOLD: ' + error.message);
    process.exitCode = 1;
  }
}
