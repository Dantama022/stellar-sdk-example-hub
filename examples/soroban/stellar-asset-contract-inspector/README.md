# Stellar Asset Contract (SAC) Inspector

A practical example demonstrating how to identify and verify Stellar Asset Contracts (SACs) associated with Stellar assets, and confirm that an on-chain contract corresponds to the expected asset and network.

## What it does

Stellar Asset Contracts expose classic Stellar assets through Soroban-compatible contract interfaces. This example helps developers:

- Distinguish between classic Stellar assets and Soroban Asset Contracts
- Derive or retrieve the corresponding SAC contract address for an asset
- Inspect the contract on-chain to verify it corresponds to the expected asset
- Detect invalid asset definitions, network mismatches, and verification failures
- Handle both native XLM and issued credit assets

## Key concepts

### Asset Types

**Classic Stellar Assets**: Referenced by asset code (1-12 alphanumeric characters) and issuer (G-account). Example:
```
Asset Code: USDC
Issuer: GBBD47UZQ5EEBX4PI5FCBX44ERYTIDH2X7FCQIGZA2FVBCRB7RCOHGI
```

**Stellar Asset Contracts (SACs)**: Soroban contract wrappers for classic assets. Contract IDs:
- Start with `C` (not `G`)
- Exactly 56 characters long
- Network-specific (different contract address on Testnet vs. Mainnet for the same asset)

### Finding the SAC Address

SAC addresses cannot be derived purely from asset code + issuer in the SDK. Instead, they are:
1. **Deployed** when wrapping a classic asset for Soroban
2. **Queried** from Soroban RPC or Horizon's contract ledger entries
3. **Known** as a stable identifier for a wrapped asset

This example demonstrates querying and validating SAC addresses on the network.

### Verification Workflow

1. **Identify the Asset**: Specify asset code and issuer for a classic Stellar asset
2. **Query the SAC Address**: Search for the contract on the network
3. **Verify Contract Metadata**: Call contract functions to confirm it wraps the expected asset
4. **Validate Network Context**: Ensure contract and querying network match
5. **Report Findings**: Security assessment of the contract-asset relationship

## Usage

```sh
# Inspect the native XLM asset (usually a standard contract on mainnet)
npx ts-node examples/soroban/stellar-asset-contract-inspector/index.ts \
  --asset XLM --network mainnet

# Inspect a custom issued asset
npx ts-node examples/soroban/stellar-asset-contract-inspector/index.ts \
  --asset USDC \
  --issuer GBBD47UZQ5EEBX4PI5FCBX44ERYTIDH2X7FCQIGZA2FVBCRB7RCOHGI \
  --network mainnet \
  --contract CDW6BR4A6MGGCW23SCAVBBBZ3HW4V5C3TJ35OC3D4RQ4A6MGGCW23SCA

# Programmatic use
import { inspectAssetContract, formatInspectionReport } from './index';

const report = await inspectAssetContract({
  asset: { code: 'USDC', issuer: 'GBBD47UZQ5EEBX4PI5FCBX44ERYTIDH2X7FCQIGZA2FVBCRB7RCOHGI' },
  network: 'testnet',
});
console.log(formatInspectionReport(report));
```

## Example output

```
SAC Inspector Report
Asset:           USDC:GBBD47UZQ5EEBX4PI5FCBX44ERYTIDH2X7FCQIGZA2FVBCRB7RCOHGI
Network:         mainnet
Contract ID:     CDW6BR4A6MGGCW23SCAVBBBZ3HW4V5C3TJ35OC3D4RQ4A6MGGCW23SCA
Verification:    
  ✓ Contract exists on network
  ✓ Wraps the expected asset
  ✓ Network matches query endpoint
Findings:        0 error(s), 0 warning(s)
Overall:         VERIFIED
```

## Security notes

- **Contract IDs are network-specific**: The same asset has different contract IDs on Testnet and Mainnet. Always verify network context.
- **Not all assets have SACs**: An asset may not be wrapped for Soroban usage. This tool will report when no contract is found.
- **Verification does not equal trust**: Confirming a contract wraps an asset does not prove the contract is secure or the issuer trustworthy. Always perform independent verification of asset issuers and contracts before trusting them.
- **Inspect before invoking**: Always verify a contract corresponds to the expected asset before calling its methods.

## Tests

```sh
npm test -- --runTestsByPath tests/stellar-asset-contract-inspector.test.ts
```

