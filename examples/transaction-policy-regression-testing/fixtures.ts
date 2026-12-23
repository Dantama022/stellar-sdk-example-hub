import { createHash } from 'crypto';
import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { inspectTransactionEnvelope } from '../transaction-policy-engine/envelope-inspector';
import {
  AssetIdentity,
  InspectedEnvelope,
  InspectedOperation,
} from '../transaction-policy-engine/types';
import { RegressionFixture } from './types';

export const FIXTURE_TIMESTAMP = '2026-01-01T00:00:00.000Z';
export const FIXTURE_SEQUENCE = '100';

export const FIXTURE_ACCOUNTS = {
  source: Keypair.fromRawEd25519Seed(Buffer.alloc(32, 1)),
  destination: Keypair.fromRawEd25519Seed(Buffer.alloc(32, 2)),
  issuer: Keypair.fromRawEd25519Seed(Buffer.alloc(32, 3)),
  unapprovedDestination: Keypair.fromRawEd25519Seed(Buffer.alloc(32, 4)),
};

export const USDC_ASSET = `USDC:${FIXTURE_ACCOUNTS.issuer.publicKey()}`;
export const EURC_ASSET = `EURC:${FIXTURE_ACCOUNTS.issuer.publicKey()}`;

const NATIVE_ASSET_IDENTITY: AssetIdentity = {
  type: 'native',
  code: 'XLM',
  canonical: 'native',
};

function inspectSignedOrUnsigned(
  operation: xdr.Operation,
  params: { sign: boolean; fee?: string } = { sign: true },
): InspectedEnvelope {
  const account = new Account(FIXTURE_ACCOUNTS.source.publicKey(), FIXTURE_SEQUENCE);
  const transaction = new TransactionBuilder(account, {
    fee: params.fee ?? '100',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(operation)
    .setTimeout(0)
    .build();

  if (params.sign) {
    transaction.sign(FIXTURE_ACCOUNTS.source);
  }

  return inspectTransactionEnvelope(transaction, Networks.TESTNET);
}

function syntheticEnvelope(
  id: string,
  operations: InspectedOperation[],
  overrides: Partial<InspectedEnvelope> = {},
): InspectedEnvelope {
  const digest = createHash('sha256').update(id).digest('hex');
  return {
    envelopeType: 'transaction',
    envelopeHash: digest,
    envelopeFingerprint: digest,
    networkPassphrase: Networks.TESTNET,
    networkId: 'testnet',
    sourceAccount: FIXTURE_ACCOUNTS.source.publicKey(),
    feeStroops: '100',
    sequence: FIXTURE_SEQUENCE,
    signatureCount: 1,
    signatureHints: [],
    operations,
    signaturesVerified: false,
    ...overrides,
  };
}

function paymentOperation(asset: Asset, amount: string, destination?: string): InspectedEnvelope {
  return inspectSignedOrUnsigned(
    Operation.payment({
      destination: destination ?? FIXTURE_ACCOUNTS.destination.publicKey(),
      asset,
      amount,
    }),
  );
}

const USDC = new Asset('USDC', FIXTURE_ACCOUNTS.issuer.publicKey());
const EURC = new Asset('EURC', FIXTURE_ACCOUNTS.issuer.publicKey());

const sorobanInvocationFixture = syntheticEnvelope('soroban-invocation-fixture', [
  {
    index: 0,
    type: 'invokeHostFunction',
    rawSummary: { type: 'invokeHostFunction', contract: 'demo-contract' },
  },
]);

const missingAuthorizationFixture = inspectSignedOrUnsigned(
  Operation.payment({
    destination: FIXTURE_ACCOUNTS.destination.publicKey(),
    asset: Asset.native(),
    amount: '10.0000000',
  }),
  { sign: false },
);

export const FIXTURES: Record<string, RegressionFixture> = {
  'valid-native-payment': {
    id: 'valid-native-payment',
    description: 'Signed native XLM payment within all baseline policy limits.',
    input: paymentOperation(Asset.native(), '25.0000000'),
  },
  'valid-usdc-payment': {
    id: 'valid-usdc-payment',
    description: 'Signed approved USDC asset transfer to an approved destination.',
    input: paymentOperation(USDC, '10.0000000'),
  },
  'valid-account-creation': {
    id: 'valid-account-creation',
    description: 'Signed account creation operation funded from the approved source.',
    input: inspectSignedOrUnsigned(
      Operation.createAccount({
        destination: FIXTURE_ACCOUNTS.destination.publicKey(),
        startingBalance: '2.0000000',
      }),
    ),
  },
  'amount-below-limit': {
    id: 'amount-below-limit',
    description: 'Native payment one stroop below the 100 XLM threshold.',
    input: paymentOperation(Asset.native(), '99.9999999'),
  },
  'amount-at-limit': {
    id: 'amount-at-limit',
    description: 'Native payment exactly equal to the 100 XLM threshold.',
    input: paymentOperation(Asset.native(), '100.0000000'),
  },
  'amount-above-limit': {
    id: 'amount-above-limit',
    description: 'Native payment one stroop above the 100 XLM threshold.',
    input: paymentOperation(Asset.native(), '100.0000001'),
  },
  'unapproved-destination': {
    id: 'unapproved-destination',
    description: 'Native payment to a destination absent from the approved allowlist.',
    input: paymentOperation(
      Asset.native(),
      '25.0000000',
      FIXTURE_ACCOUNTS.unapprovedDestination.publicKey(),
    ),
  },
  'restricted-asset': {
    id: 'restricted-asset',
    description: 'Signed EURC transfer for an asset not approved by the baseline policy.',
    input: paymentOperation(EURC, '5.0000000'),
  },
  'unsupported-operation': {
    id: 'unsupported-operation',
    description: 'Signed manageData operation outside the permitted operation set.',
    input: inspectSignedOrUnsigned(Operation.manageData({ name: 'invoice', value: '42' })),
  },
  'soroban-invocation': {
    id: 'soroban-invocation',
    description: 'Mock inspected Soroban invokeHostFunction operation for policy screening.',
    input: sorobanInvocationFixture,
  },
  'insufficient-authorization': {
    id: 'insufficient-authorization',
    description: 'Payment without attached authorization evidence, requiring manual review.',
    input: missingAuthorizationFixture,
  },
};

const invalidAssetOperation = syntheticEnvelope('invalid-asset-metadata-fixture', [
  {
    index: 0,
    type: 'payment',
    destination: FIXTURE_ACCOUNTS.destination.publicKey(),
    asset: { type: 'credit_alphanum4', code: 'BAD', canonical: '' },
    amount: '1.0000000',
    rawSummary: { type: 'payment', asset: 'BAD' },
  },
]);

export const MALFORMED_FIXTURES = {
  invalidAssetMetadata: {
    id: 'invalid-asset-metadata',
    description: 'Offline fixture with an invalid canonical asset identifier for schema tests.',
    input: invalidAssetOperation,
  },
  missingSource: {
    ...syntheticEnvelope('missing-source-fixture', [
      {
        index: 0,
        type: 'payment',
        destination: FIXTURE_ACCOUNTS.destination.publicKey(),
        asset: NATIVE_ASSET_IDENTITY,
        amount: '1.0000000',
        rawSummary: { type: 'payment' },
      },
    ]),
    sourceAccount: '',
  },
  emptyOperations: syntheticEnvelope('empty-operations-fixture', []),
};

export function listFixtures(): RegressionFixture[] {
  return Object.values(FIXTURES);
}
