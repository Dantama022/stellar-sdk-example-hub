# Transaction Network Context Audit

A practical example for auditing Stellar transaction envelopes for network-context and signature-domain consistency before signing or submission.

Stellar transactions are constructed for a specific network through its network passphrase. Using the wrong network context can cause transactions to be rejected or signatures to be invalid for the intended environment.

## What it does

This example helps developers:

- Inspect transaction network context (passphrase, signature domain)
- Verify that the configured network matches the intended environment
- Identify potentially unsafe signing or submission configurations
- Distinguish between:
  - Network passphrase configuration (affects transaction hash and signatures)
  - Transaction signature payload generation and verification
  - Transaction envelope contents and structure
  - Destination Horizon or Soroban RPC endpoint
  - Intended network environment (Testnet, Public, Custom)

## Key concepts

### Network Context Components

Each Stellar network has a **passphrase** that is mixed into transaction hashes:

```
Test SDF Network ; September 2015      (Testnet)
Public Global Stellar Network ; Sep... (Mainnet)
<custom>                              (Private networks)
```

The passphrase affects:
1. **Transaction hash** (the value that gets signed)
2. **Signature validity** (a Testnet signature is invalid on Mainnet)
3. **Envelope XDR structure** (contains no explicit network field)

### Safe Submission Pattern

1. **Build with correct passphrase**: Create transaction with the intended network's passphrase
2. **Verify network context**: Confirm the transaction was built for the right network
3. **Sign offline**: Create signatures using the same passphrase
4. **Audit before submission**: Re-verify network context matches the submission endpoint
5. **Submit to matching endpoint**: Use Horizon/RPC URL that serves the same network

### Common Mistakes

- Building a transaction on Testnet but attempting to submit to Mainnet
- Signing a transaction with one passphrase, then trying to verify signatures with another
- Mixing Testnet Horizon URL with Mainnet network passphrase in `TransactionBuilder`
- Submitting unsigned or partially-signed transactions

## Usage

```sh
# Build a test transaction and audit it
npx ts-node examples/transactions/network-context-audit/index.ts \
  --action build \
  --network testnet \
  --account GCZXWJQY4B4FWXXYQ5FLLVKVWPFCQ7NLSVB2CBHYAXL7VXYXBZGGQNK \
  --destination GBBD47UZQ5EEBX4PI5FCBX44ERYTIDH2X7FCQIGZA2FVBCRB7RCOHGI \
  --amount 1

# Audit an existing transaction envelope
npx ts-node examples/transactions/network-context-audit/index.ts \
  --action audit \
  --envelope "AAAAAAA..." \
  --expected-network testnet \
  --expected-horizon "https://horizon-testnet.stellar.org"

# Programmatic use
import { buildTestTransaction, auditTransactionNetworkContext } from './index';

const tx = buildTestTransaction({
  network: 'testnet',
  account: 'GCZX...',
  destination: 'GBBD...',
  amount: '1',
});

const audit = auditTransactionNetworkContext(tx, {
  expectedNetwork: 'testnet',
  expectedHorizonUrl: 'https://horizon-testnet.stellar.org',
});

console.log(formatAuditReport(audit));
```

## Example output

```
Transaction Network Context Audit
==================================
Transaction:     AAAAAAA...
Hash:            a1b2c3...
Signatures:      0 attached

Network Context Analysis:
  Passphrase:    Test SDF Network ; September 2015
  Inferred:      Testnet
  
Configured Endpoints:
  Horizon:       https://horizon-testnet.stellar.org
  Soroban RPC:   https://soroban-testnet.stellar.org (not provided)
  
Network Consistency:
  Passphrase:    ✓ Testnet
  Horizon URL:   ✓ Points to Testnet
  Soroban RPC:   ◇ Not specified
  
Signature Domain:
  Current:       Testnet
  Expected:      Testnet
  Consistency:   ✓ MATCH

Submission Safety:
  ✓ Transaction can be safely submitted to Testnet Horizon
  ✓ All Testnet endpoints are consistent
  ⚠ No signatures attached (expected for pre-signed audit)

Findings:        0 error(s), 0 warning(s)
Overall:         SAFE FOR SUBMISSION
```

## Security notes

- **Passphrase is embedded in tx hash**: The network passphrase is mixed into the transaction hash before signing. If you change the passphrase after signing, the signature becomes invalid.
- **No explicit network field in envelope**: Transaction envelopes don't contain the network passphrase. You must track it separately and use it consistently.
- **Endpoint and passphrase must match**: If you submit a Testnet-signed transaction to a Mainnet Horizon endpoint, it will be rejected (and may confuse applications expecting Mainnet behavior).
- **RPC vs. Horizon**: For Soroban transactions, both Horizon (transaction submission) and Soroban RPC (contract simulation) must point to the same network.

## Common scenarios

### Scenario 1: Rotate Networks

```
Old: Testnet
  - Passphrase: Test SDF Network ; September 2015
  - Horizon: https://horizon-testnet.stellar.org

New: Mainnet
  - Passphrase: Public Global Stellar Network ; September 2015
  - Horizon: https://horizon.stellar.org

Action: Rebuild transaction with new passphrase and re-sign
```

### Scenario 2: Catch Configuration Drift

```
Mistake: Using Testnet Horizon URL with Mainnet passphrase

Audit result:
  ✗ Mismatch: Passphrase suggests Mainnet but Horizon URL suggests Testnet
  ✗ Submission to either endpoint would fail
  Action: Fix passphrase OR fix Horizon URL to match
```

### Scenario 3: Private Network

```
Custom: Private SDF Testnet ; December 2022
  - Passphrase: Private SDF Testnet ; December 2022
  - Horizon: https://private-horizon.example.com:8000
  
Audit: Recognizes unrecognized passphrase and warns about custom network
```

## Tests

```sh
npm test -- --runTestsByPath tests/network-context-audit.test.ts
```

## Related examples

- **60-network-configuration.ts**: Network configuration and passphrase binding
- **87-transaction-envelope-inspection.ts**: Transaction envelope structure
- **135-transaction-preflight-validation.ts**: Pre-submission transaction validation
- **133-transaction-signature-verification.ts**: Signature verification patterns

