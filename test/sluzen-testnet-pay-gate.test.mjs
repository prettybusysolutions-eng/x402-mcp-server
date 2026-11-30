import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifySdkTarball, assertPayConfig, SDK_PIN } from '../scripts/sluzen-testnet-pay-gate.mjs';

const clean = {
  SLUZEN_API_URL: 'https://api-testnet.sluzen.network',
  XRPL_NODE: 'wss://s.altnet.rippletest.net:51233',
  SLUZEN_HANDSHAKE_PATH: '/disposable-route',
};

test('configuration is pinned to exact testnet only', () => {
  assert.equal(assertPayConfig(clean).mode, 'check-only');
  for (const api of ['https://api.sluzen.network', 'https://api-testnet.sluzen.network.evil.com', 'http://api-testnet.sluzen.network', 'https://api-testnet.sluzen.network/']) {
    assert.throws(() => assertPayConfig({ ...clean, SLUZEN_API_URL: api }), /exact testnet API/);
  }
  for (const node of ['wss://s1.ripple.com', 'wss://s.altnet.rippletest.net:51233.evil', 'https://s.altnet.rippletest.net:51233']) {
    assert.throws(() => assertPayConfig({ ...clean, XRPL_NODE: node }), /pinned XRPL testnet/);
  }
});

test('only three named variables are permitted; ALL other names are refused', () => {
  for (const name of [
    'CLIENT_WALLET_SEED', 'BASE_PRIVATE_KEY', 'CDP_API_KEY', 'MY_AUTH_TOKEN',
    'GH_TOKEN', 'NPM_TOKEN', 'MNEMONIC', 'GITHUB_TOKEN', 'PASSWORD', 'WALLET_KEY',
    'PATH', 'HOME', 'NODE_OPTIONS', 'RANDOM_UNRECOGNIZED_NAME',
  ]) {
    assert.throws(() => assertPayConfig({ ...clean, [name]:'do-not-use' }), /unexpected environment key/);
  }
  assert.throws(() => assertPayConfig({ ...clean, GH_TOKEN:'' }), /unexpected environment key/);
  assert.throws(() => assertPayConfig({...clean, SLUZEN_HANDSHAKE_PATH:'/trial?invite=abc'}), /route paths/);
  assert.throws(() => assertPayConfig({...clean, XRPL_NODE:undefined}), /pinned XRPL testnet/);
  assert.throws(() => assertPayConfig({SLUZEN_API_URL:clean.SLUZEN_API_URL,XRPL_NODE:clean.XRPL_NODE}), /exactly three/);
});

test('CLI --check-only succeeds in sanitized env and refuses inherited host env', () => {
  const script=fileURLToPath(new URL('../scripts/sluzen-testnet-pay-gate.mjs',import.meta.url));
  const ok=spawnSync(process.execPath,[script,'--check-only'],{
    env:clean,encoding:'utf8',timeout:5000
  });
  assert.equal(ok.status,0,ok.stderr);
  assert.match(ok.stdout, /payment remains DISABLED/);
  const bad=spawnSync(process.execPath,[script,'--check-only'],{
    env:{...clean,GH_TOKEN:'danger'},encoding:'utf8',timeout:5000
  });
  assert.notEqual(bad.status,0);
  assert.match(bad.stderr,/unexpected environment key/);
});

test('tarball must match the precise SHA-512, which does not establish provenance', () => {
  const bytes=Buffer.from('known-test-tarball');
  assert.equal(SDK_PIN.version,'2.0.1');
  assert.throws(() => verifySdkTarball(bytes), /does not match/);
  const testHash='sha512-'+createHash('sha512').update(bytes).digest('base64');
  assert.deepEqual(verifySdkTarball(bytes,testHash),{version:'2.0.1',sha512Matched:true});
  assert.throws(() => verifySdkTarball(Buffer.alloc(0)), /missing/);
});

test('the wrapper refuses --pay unconditionally and runs no external command', () => {
  const script=fileURLToPath(new URL('../scripts/sluzen-testnet-pay-gate.mjs',import.meta.url));
  const r=spawnSync(process.execPath,[script,'--pay'],{
    env:{PATH:process.env.PATH || ''},encoding:'utf8',timeout:5000
  });
  assert.notEqual(r.status,0);
  assert.match(r.stderr,/payment execution not implemented or authorized/);
});
