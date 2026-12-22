# Signer Rotation and Recovery

A practical example demonstrating how to safely rotate Stellar account signers and recover account authorization after a signing key is compromised, lost, or needs routine replacement.

Stellar accounts support multiple signers with configurable authorization thresholds, enabling key rotation while maintaining control over account authorization.

## What it does

This example implements a complete signer rotation workflow covering:

- **Account Inspection**: Review current signers, master key weight, and authorization thresholds
- **Rotation Planning**: Design a safe transition between signing keys
- **Authorization Validation**: Verify account can authorize new signer configuration
- **Transaction Construction**: Build the rotation transaction atomically
- **Post-Rotation Verification**: Confirm the new configuration is active

## Key concepts

### Signer Configuration

Each account has:
- **Master Key**: The primary signing key (G-address)
- **Additional Signers**: Other keys that can authorize transactions
- **Master Weight**: Authority weight of the master key (0-255)
- **Thresholds**:
  - `lowThreshold`: Minimum weight for low-risk operations (payments, etc.)
  - `medThreshold`: Minimum weight for medium-risk operations (trust lines, etc.)
  - `highThreshold`: Minimum weight for high-risk operations (signer changes, etc.)

### Safe Rotation Pattern

1. **Phase 1 (Pre-rotation)**: Verify the account is currently operational with existing signers
2. **Phase 2 (Preparation)**: Build but do not submit a rotation transaction
3. **Phase 3 (Authorization)**: Obtain signatures from signers with sufficient weight
4. **Phase 4 (Submission)**: Submit the signed rotation transaction
5. **Phase 5 (Verification)**: Confirm the new configuration is live

### Recovery Scenarios

- **Compromised Key**: Remove the compromised key, add a new one with same weight
- **Lost Key**: Remove the inaccessible key (if another signer can authorize)
- **Routine Rotation**: Planned replacement of signing keys on a schedule

## Usage

```sh
# Inspect current account signers
npx ts-node examples/accounts/signer-rotation-recovery/index.ts \
  --action inspect \
  --account GCZXWJQY4B4FWXXYQ5FLLVKVWPFCQ7NLSVB2CBHYAXL7VXYXBZGGQNK

# Plan a rotation (builds but does not submit)
npx ts-node examples/accounts/signer-rotation-recovery/index.ts \
  --action plan-rotation \
  --account GCZXWJQY4B4FWXXYQ5FLLVKVWPFCQ7NLSVB2CBHYAXL7VXYXBZGGQNK \
  --remove G... \
  --add G... \
  --weights "{\"low\": 1, \"med\": 2, \"high\": 2}" \
  --network testnet

# Programmatic use
import { inspectSignerConfiguration, planSignerRotation } from './index';

const account = await inspectSignerConfiguration(accountPublicKey, horizonUrl);
console.log(account);

const plan = await planSignerRotation(account, {
  removeSigners: [compromisedKey],
  addSigners: [{ key: newKey, weight: 1 }],
  updateThresholds: { low: 1, med: 2, high: 2 },
  horizonUrl,
  networkPassphrase,
});
console.log(formatRotationPlan(plan));
```

## Example output

```
Signer Configuration Inspection
================================
Account:      GCZXWJQY4B4FWXXYQ5FLLVKVWPFCQ7NLSVB2CBHYAXL7VXYXBZGGQNK
Master Key:   GCZXWJQY4B4FWXXYQ5FLLVKVWPFCQ7NLSVB2CBHYAXL7VXYXBZGGQNK
Master Weight: 1

Thresholds:
  Low:        1
  Medium:     2
  High:       2

Signers (2 total):
  1. GCZXWJQY4B4FWXXYQ5FLLVKVWPFCQ7NLSVB2CBHYAXL7VXYXBZGGQNK (master, weight 1)
  2. GCAEBC3T4H7SAYNGVXZTJXOWKXTZTZTZTLVBBYRPYBOJIBYOXIWXBZGGQ (weight 1)

Authorization Analysis:
  Low Ops:    ✓ Master can authorize (1 >= 1)
  Med Ops:    ✓ Both signers needed (1+1 >= 2)
  High Ops:   ✓ Both signers needed (1+1 >= 2)

---

Rotation Plan
==============
Current State:   2 signers, thresholds [1, 2, 2]
Planned Changes:
  - Remove: GCAEBC3T4H7SAYNGVXZTJXOWKXTZTZTZTLVBBYRPYBOJIBYOXIWXBZGGQ (weight 1)
  - Add:    GDNUOYZKQ2ZSMZKX7TGAXSYCBKPQPIBQKP3OJ5PYOIJHSQMMICQ2X5BC (weight 1)
  
New State:       2 signers, thresholds [1, 2, 2]

Risk Assessment:
  ✓ Current configuration sufficient to authorize rotation
  ✓ New configuration maintains operational stability
  ✓ No thresholds becoming impossible to meet

Signed Transaction:
  Envelope: AAAAAAA...
  Signatures: 0
  Status: Ready for signatures (pending signer authorization)
```

## Security best practices

- **Review before signing**: Always inspect the rotation plan and understand what will change
- **Atomic rotation**: All signer changes happen in a single transaction for consistency
- **Authorization verification**: Confirm you have sufficient signer weight to authorize the change
- **Post-rotation verification**: After submission, verify the new configuration is live before decommissioning old keys
- **Backup keys**: Keep multiple signing keys to prevent account lockout
- **Never disable high threshold**: Ensure at least one signer can authorize high-threshold operations (like future rotations)
- **Plan for disaster**: Consider what happens if key rotation fails or keys are lost

## Testing

```sh
npm test -- --runTestsByPath tests/signer-rotation-recovery.test.ts
```

## Related examples

- **04-multisig.ts**: Basic multi-signature account setup
- **87-transaction-envelope-inspection.ts**: Transaction structure inspection
- **seq-audit example**: Account sequence safety during concurrent transactions

