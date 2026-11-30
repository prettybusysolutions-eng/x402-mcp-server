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
- Unpaid challenge: after setting up a **disposable** GET route using separate manual approval, run `node scripts/probe-sluzen-testnet.mjs --challenge-path /your-disposable-route`. This makes an unsigned, no-key HTTP GET to `https://api-testnet.sluzen.network` only. Require a 402 and strict base64 JSON `PAYMENT-REQUIRED`, with top-level `network=xrpl:1`; reject a mainnet or mixed-network `accepts` list. It does **not** settle.
- Configuration checker: `scripts/sluzen-testnet-pay-gate.mjs --check-only` demands exact API and XRPL node names and a safe route path. It rejects host environment variables suggesting credentials; **it does not and cannot certify a faucet wallet's origin**.
- Offline byte pin: download `@sluzen/sdk@2.0.1` into an unprivileged throwaway environment, then run `node scripts/sluzen-testnet-pay-gate.mjs --verify-tarball /path/sdk-2.0.1.tgz`. This compares SHA-512 to the pinned npm registry integrity:
  `sha512-6Kuz2cehAoEhgTLe09y/neNiHo8tVMAk3mkbblaIf5vn3MqqMkUZug2O622/Qj/VVc6glNrgdRDU3QwD4vMMCg==`.
  No SDK installation or execution occurs in this step.

## Before any actual `pay`

**HOLD** until all of the following are satisfied and recorded:

- Obtain auditable SDK source and reproducible release correspondence, or a source archive verified to match the exact reviewed build. The connected GitHub account could not access the advertised repository on 2026-11-30.
- Examine all wallet-signing functions, network selection, redirect handling, dependencies, postsettlement retries, nonce/replay protection and side effects; record scope and independent reviewer.
- Provision a fresh **faucet-only** test wallet, separate testnet receipt wallet, and a one-route test issuer; verify both on XRPL testnet independently. Never reuse a wallet seed/address with mainnet funds.
- Run in a disposable restricted container with no production credentials, no host volume or Docker socket mounts, read-only filesystem and egress constrained to the verified testnet API and XRPL testnet node. A container without an egress restriction is not sufficient against hostile code.
- Validate health AND the live 402 challenge on the exact test route immediately before signing; reject unanticipated currency, network, destination or amount; cap spending and retain call-ID/ledger evidence.
- Independently verify fulfilled delivery, replay refusal, lost-settlement-response recovery, no double charges and testnet transaction explorer evidence.

**This PR deliberately cannot invoke `pay` or claim the invitation.** Until SDK provenance and the test environment are verified, an executable payment wrapper would imply an unsupported safety guarantee. Passing the current gates proves configuration checks only, not safe SDK behavior, settlement, revenue or commercial utility.
