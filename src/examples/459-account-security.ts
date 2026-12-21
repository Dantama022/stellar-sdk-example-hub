import { Networks, StrKey } from '@stellar/stellar-sdk';
import { Snapshot } from '../account-security/model';
import { Profile, posture } from '../account-security/posture';
import { RecoveryPolicy, Scenario } from '../account-security/recovery';
import { timeline } from '../account-security/timeline';
import { assess, format } from '../account-security/report';

export const [account, primary, b1, b2, b3, newKey] = [1, 2, 3, 4, 5, 6].map((n) =>
  StrKey.encodeEd25519PublicKey(Buffer.alloc(32, n)),
);
const signers = [primary, b1, b2, b3].map((key) => ({ key, weight: 1 }));
const thresholds = { low: 1, medium: 2, high: 2 };
export const sample: Snapshot = {
  account,
  network: Networks.TESTNET,
  at: '2026-01-01T00:00:00Z',
  source: 'fixture',
  master: 0,
  signers,
  thresholds,
  flags: {
    auth_required: false,
    auth_revocable: false,
    auth_immutable: false,
    auth_clawback_enabled: false,
  },
  sponsorship: { sponsoring: 0, sponsored: 0 },
  dataKeys: [],
  homeDomain: 'example.org',
  balances: [],
};
export const profile: Profile = {
  minSigners: 3,
  minimum: thresholds,
  maxMaster: 0,
  approved: signers.map((s) => s.key),
  maxShare: 0.5,
  flags: { auth_required: false },
  maxSponsorship: 0,
  requiredData: [],
  requireDomain: true,
};
export const policy: RecoveryPolicy = {
  account,
  network: sample.network,
  master: 0,
  thresholds,
  signers,
  version: 'fixture-1',
  primary: [primary],
  backups: [b1, b2, b3],
  minimum: 2,
};
export const scenarios: Scenario[] = [
  { kind: 'loss', affected: [primary] },
  { kind: 'loss', affected: [primary, b1, b2] },
  { kind: 'compromise', affected: [primary] },
  { kind: 'removal', affected: [b1] },
  { kind: 'backup', affected: [b1, b2] },
  { kind: 'backup', affected: [] },
  { kind: 'master-loss', affected: [] },
  { kind: 'replacement', affected: [primary], replacement: { key: newKey, weight: 1 } },
];
export const scope = { size: 100, pages: 3 };
export function fixture() {
  const hash = 'a'.repeat(64);
  const parent = {
    hash,
    ledger_attr: 42,
    successful: true,
    operation_count: 2,
    paging_token: '100',
    created_at: sample.at,
  };
  const common = {
    source_account: account,
    transaction_hash: hash,
    transaction_successful: true,
    created_at: sample.at,
  };
  const operations = [
    {
      ...common,
      id: '101',
      type: 'set_options',
      signer_key: primary,
      signer_weight: 1,
      high_threshold: 2,
    },
    {
      ...common,
      id: '102',
      type: 'payment',
      from: account,
      to: b1,
      amount: '1200',
      asset_type: 'native',
    },
  ];
  return { parent, operations };
}

export async function run() {
  const { parent, operations } = fixture();
  const history = timeline(sample, scope, [parent], operations);
  const cases: Snapshot[] = [
    sample,
    { ...sample, signers: signers.slice(0, 2) },
    { ...sample, thresholds: { low: 1, medium: 1, high: 1 } },
    { ...sample, master: 2 },
    { ...sample, thresholds: undefined },
    { ...sample, signers: [{ key: newKey, weight: 3 }], master: 1 },
  ];
  const reports = cases.map((s) => assess(s, profile, policy, scenarios, history));
  const custom = posture(sample, {
    ...profile,
    settings: { metadata: { enabled: false }, count: { weight: 30 } },
  });
  if (process.argv.includes('--json'))
    console.log(
      '[' + [...reports.map((r) => format(r, true)), JSON.stringify(custom)].join(',') + ']',
    );
  else {
    for (const report of reports) console.log(format(report));
    console.log('Custom profile', custom.classification);
  }
}
if (require.main === module) void run();
