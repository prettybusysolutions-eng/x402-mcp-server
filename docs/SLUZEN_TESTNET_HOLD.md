# Sluzen isolated-testnet evaluation (HOLD)

Scope: experimental only. The existing USDC-on-Base x402 payment implementation must not be modified. No production issuer account, billing method, mainnet wallet, payment key, or external buyer is needed for the read-only phase.

## Risks observed in externally published @sluzen/sdk 2.0.1

1. The CLI may use Sluzen's **production** API by default if `SLUZEN_API_URL` is absent.
2. The CLI may trust its HTTP 402 challenge's network instead of enforcing testnet.
3. The SDK also contains Base USDC signing capabilities; do not run where Base private keys, CDP secrets or other production credentials are accessible.
4. Publishing as a personal npm account without publicly matching source/provenance means a package-integrity hash is **not** a source-authenticity or safety attestation.

These are grounds for a testnet-only hold, not an accusation of malicious intent.

## Read-only gates implemented in draft PR #43

- Health: exact fixed `GET /health` endpoints, no redirects; require testnet = `environment=testnet/network=xrpl:1` and production = `environment=mainnet/network=xrpl:0`.
- Unpaid challenge: after separately approving a **disposable** GET route, independently verify its exact XRPL testnet classic receiving address and price in integer XRP drops from the registered route configuration (never trust the 402 header for the expected values). Run `node scripts/probe-sluzen-testnet.mjs --challenge-path /your-disposable-route --expected-pay-to rYOUR_CONFIRMED_CLASSIC_ADDRESS --expected-drops 1000`, with real independently checked values. This makes **only an unsigned GET** to `https://api-testnet.sluzen.network`. The returned HTTP 402 must contain a canonical base64 `PAYMENT-REQUIRED` JSON challenge matching the fields **actually used by the reviewed SDK's signing path**: top-level `destination` must match the independent address, top-level `amount` must be a positive, safe integer **number** matching the exact expected drops, top-level `currency=XRP`, nonempty printable `nonce`, unexpired `expiration` within the configured 24-hour safety window, and top-level `network=xrpl:1`. It additionally requires exactly one `accepts[]` option: `scheme=exact`, `network=xrpl:1`, `asset=XRP`, `payTo` matching the same recipient, mandatory `maxAmountRequired` and optional `amount` matching the same drops. Maximum allowed test quote: 10,000 drops = 0.01 XRP. Conflicting aliases or mixed payment options fail closed. Passing checks are **quote inspection only**, not a payment or authorization to sign.
- Configuration checker: `scripts/sluzen-testnet-pay-gate.mjs --check-only` demands exact API, XRPL node and route path. It uses a **strict environment allowlist**: `SLUZEN_API_URL`, `XRPL_NODE`, and `SLUZEN_HANDSHAKE_PATH`, with no others (including ordinary `PATH` or `HOME`). Run explicitly with a sanitized environment rather than your ordinary terminal session:
  ```sh
  env -i \
    SLUZEN_API_URL=https://api-testnet.sluzen.network \
    XRPL_NODE=wss://s.altnet.rippletest.net:51233 \
    SLUZEN_HANDSHAKE_PATH=/disposable-route \
    "$(command -v node)" scripts/sluzen-testnet-pay-gate.mjs --check-only
  ```
  It refuses `GH_TOKEN`, `NPM_TOKEN`, `MNEMONIC`, `PASSWORD`, `WALLET_KEY`, and every other unlisted key. **This checks only the environment it can see; it does not certify wallet origin, container isolation or secrets stored outside the process.**
- Offline byte pin: download `@sluzen/sdk@2.0.1` into an unprivileged throwaway environment, then run `node scripts/sluzen-testnet-pay-gate.mjs --verify-tarball /path/sdk-2.0.1.tgz`. This compares SHA-512 to the pinned npm registry integrity:
  `sha512-6Kuz2cehAoEhgTLe09y/neNiHo8tVMAk3mkbblaIf5vn3MqqMkUZug2O622/Qj/VVc6glNrgdRDU3QwD4vMMCg==`.
  No SDK installation or execution occurs in this step.

## Why this amendment was required

External adversarial review of the earlier draft found a **real recipient-substitution bypass**: the verifier trusted `accepts[0].payTo` and `accepts[0].amount` but the SDK signing function reportedly consumes top-level `destination` and `String(amount)`. It also rejected an honest SDK numeric top-level amount. The revised preflight checks **both** the SDK-consumed fields and the auxiliary `accepts[]` fields, requires a nonce/future expiration, and includes regression tests showing that a swapped top-level destination is refused even when the auxiliary `accepts[]` recipient is unchanged. The published SDK source correspondence is still unverified, so this remains a read-only test fixture, not execution approval.

## Future testnet wallet secret (NOT implemented)

The read-only checker intentionally does not permit `CLIENT_WALLET_SEED`. A future payment-capable runner must be designed as a **separate implementation**, allowing that *single* fresh faucet-only secret through a narrow injection mechanism **inside** a sealed disposable container. It must never inherit the host environment, pass production Base/CDP credentials, mount host secrets, or relax the current checker in order to make the SDK run. Before signing, independently compare the actual decoded XRPL transaction's Destination, Amount/DeliverMax, Fee and network route against the validated quote and policy; verifying an unsigned server-supplied 402 is not enough to protect against compromised SDK signing logic. There is no secret exception in this PR.

## Before any actual `pay`

**HOLD** until all of the following are satisfied and recorded:

- Obtain auditable SDK source and reproducible release correspondence, or a source archive verified to match the exact reviewed build. The connected GitHub account could not access the advertised repository on 2026-11-30.
- Examine all wallet-signing functions, network selection, redirect handling, dependencies, postsettlement retries, nonce/replay protection and side effects; record scope and independent reviewer.
- Provision a fresh **faucet-only** test wallet, separate testnet receipt wallet, and a one-route test issuer; verify both on XRPL testnet independently. Never reuse a wallet seed/address with mainnet funds.
- Run in a disposable restricted container with no production credentials, no host volume or Docker socket mounts, read-only filesystem and egress constrained to the verified testnet API and XRPL testnet node. A container without an egress restriction is not sufficient against hostile code.
- Validate health AND the live 402 challenge on the exact test route immediately before signing; reject unanticipated currency, network, destination or amount; cap spending and retain call-ID/ledger evidence.
- Independently verify fulfilled delivery, replay refusal, lost-settlement-response recovery, no double charges and testnet transaction explorer evidence.

**This PR deliberately cannot invoke `pay` or claim the invitation.** Until SDK provenance and the test environment are verified, an executable payment wrapper would imply an unsupported safety guarantee. Passing the current gates proves configuration checks only, not safe SDK behavior, settlement, revenue or commercial utility.
