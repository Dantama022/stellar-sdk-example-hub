import { Networks } from '@stellar/stellar-sdk';
import { TransactionPolicy } from '../transaction-policy-engine/types';
import { PolicyVersionRecord } from './types';
import { FIXTURE_ACCOUNTS, USDC_ASSET, EURC_ASSET } from './fixtures';

export const TREASURY_POLICY_ID = 'treasury-payments';

const ALLOWED_ASSETS_V1 = ['native', USDC_ASSET];
const ALLOWED_ASSETS_V2 = ['native', USDC_ASSET, EURC_ASSET];

function createTreasuryPolicy(params: {
  version: string;
  description: string;
  maxNativeAmount: string;
  allowedAssets: string[];
}): TransactionPolicy {
  return {
    version: params.version,
    name: 'Treasury Testnet Payment Policy',
    description: params.description,
    rules: [
      {
        id: 'network-testnet',
        type: 'network_restriction',
        allowedNetworks: ['testnet'],
        description: 'Transactions must target the Stellar Testnet configuration.',
      },
      {
        id: 'source-allowlist',
        type: 'allowed_source_accounts',
        accounts: [FIXTURE_ACCOUNTS.source.publicKey()],
        description: 'Only the treasury source account may initiate workflows.',
      },
      {
        id: 'destination-allowlist',
        type: 'approved_destinations',
        accounts: [FIXTURE_ACCOUNTS.destination.publicKey()],
        description: 'Payments may only target approved treasury destinations.',
      },
      {
        id: 'asset-allowlist',
        type: 'allowed_assets',
        assets: params.allowedAssets,
        description: 'Only explicitly approved assets may move through the workflow.',
      },
      {
        id: 'max-payment-native',
        type: 'max_payment_amount',
        asset: 'native',
        maxAmount: params.maxNativeAmount,
        description: 'Native XLM payments are capped by a decimal-safe stroop comparison.',
      },
      {
        id: 'max-fee',
        type: 'max_fee',
        maxFeeStroops: '1000',
        description: 'Transaction fee must remain within the application fee budget.',
      },
      {
        id: 'permitted-operations',
        type: 'permitted_operations',
        operations: ['payment', 'createAccount'],
        description: 'Only payment and account creation operations are permitted.',
      },
      {
        id: 'auth-threshold',
        type: 'required_auth_threshold',
        minSignatures: 1,
        onViolation: 'manual_review',
        description:
          'At least one attached signature is expected; missing evidence requires manual review.',
      },
    ],
    metadata: {
      schemaVersion: '1',
      networkPassphrase: Networks.TESTNET,
    },
  };
}

export function createTreasuryPolicyV1(): PolicyVersionRecord {
  return {
    policyId: TREASURY_POLICY_ID,
    version: '1.0.0',
    policy: createTreasuryPolicy({
      version: '1.0.0',
      description: 'Baseline treasury payment policy with a 100 XLM payment cap.',
      maxNativeAmount: '100.0000000',
      allowedAssets: ALLOWED_ASSETS_V1,
    }),
  };
}

export function createTreasuryPolicyV2(): PolicyVersionRecord {
  return {
    policyId: TREASURY_POLICY_ID,
    version: '2.0.0',
    policy: createTreasuryPolicy({
      version: '2.0.0',
      description:
        'Validated policy update that adds EURC to the approved asset list while preserving limits.',
      maxNativeAmount: '100.0000000',
      allowedAssets: ALLOWED_ASSETS_V2,
    }),
  };
}

export function createRegressionPolicyV2(): PolicyVersionRecord {
  return {
    policyId: TREASURY_POLICY_ID,
    version: '2.0.0-regression.1',
    policy: createTreasuryPolicy({
      version: '2.0.0-regression.1',
      description:
        'Deliberately faulty policy version used to demonstrate regression detection.',
      maxNativeAmount: '50.0000000',
      allowedAssets: ALLOWED_ASSETS_V1,
    }),
  };
}

export function createBaselinePolicies(): PolicyVersionRecord[] {
  return [createTreasuryPolicyV1(), createTreasuryPolicyV2(), createRegressionPolicyV2()];
}
