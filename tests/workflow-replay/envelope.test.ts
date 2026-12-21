import { Horizon, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import { envelopes, payment } from '../../src/examples/450-envelope-workflows';
import { audit, deserialize, serialize } from '../../src/workflow-replay/envelope';

const network = Networks.TESTNET;

test('unsigned V1 payment round trips without a memo or network access', () => {
  const submit = jest
    .spyOn(Horizon.Server.prototype, 'submitTransaction')
    .mockRejectedValue(Error('offline'));
  try {
    const tx = payment();
    const raw = serialize(tx);
    expect(serialize(deserialize(raw, network))).toBe(raw);
    const result = audit(raw, network);
    expect(result).toMatchObject({
      decoded: true,
      roundTrip: true,
      issues: [],
      summary: {
        memoType: 'none',
        operationCount: 1,
        signatureCount: 0,
        source: tx.source,
        sequence: '8',
      },
    });
    expect(JSON.stringify(result)).not.toContain(raw);
    expect(submit).not.toHaveBeenCalled();
  } finally {
    submit.mockRestore();
  }
});

test('fee bump preserves separate fee and signature counts', () => {
  const tx = payment();
  const outer = TransactionBuilder.buildFeeBumpTransaction(tx.source, '200', tx, network);
  const raw = serialize(outer);
  expect(serialize(deserialize(raw, network))).toBe(raw);
  expect(audit(raw, network)).toMatchObject({
    roundTrip: true,
    summary: { fee: '100', feeBump: { fee: '400', signatureCount: 0 } },
  });
});

test('rejects empty, noncanonical, truncated, unsupported and oversized input', () => {
  const raw = serialize(payment());
  const bytes = Buffer.from(raw, 'base64');
  for (const input of [
    undefined,
    1,
    '',
    ' ',
    raw + '!',
    'AB==',
    'AAAA',
    bytes.subarray(0, -1).toString('base64'),
  ])
    expect(audit(input, network).decoded).toBe(false);
  expect(audit(raw, network, { maxBytes: bytes.length - 1 }).inputValid).toBe(false);
  expect(audit(raw, network, { maxBytes: bytes.length }).decoded).toBe(true);
  expect(envelopes().unexpected.unsupported).toHaveLength(1);
});

test('a valid but substituted payment differs from the trusted original', () => {
  expect(envelopes().modified).toMatchObject({ roundTrip: true, matchesExpected: false });
});
