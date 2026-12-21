import { account, fixture, sample, scope, profile } from '../../src/examples/459-account-security';
import { collect, pages, Reader } from '../../src/account-security/collect';
import { timeline } from '../../src/account-security/timeline';
import { incident } from '../../src/account-security/incident';

test('orders by ledger and paging token, groups operations and retains evidence', () => {
  const { parent, operations } = fixture();
  const later = { ...parent, hash: 'b'.repeat(64), operation_count: 1, paging_token: '200' };
  const payment = { ...operations[1], id: '201', transaction_hash: later.hash };
  const report = timeline(sample, scope, [later, parent], [payment, ...operations].reverse());
  expect(report.groups.map((g) => g.hash)).toEqual([parent.hash, later.hash]);
  expect(report.groups[0].events[0].tags).toEqual(['signer', 'threshold']);
  expect(report.hints.join()).toContain('Transfer after');
  expect(report.sha256).toBe(
    timeline(sample, scope, [parent, later], [...operations, payment]).sha256,
  );
  expect(incident(sample, profile, report).severity).toBe('Medium');
  expect(timeline(sample, { ...scope, from: 43 }, [parent], operations).groups).toHaveLength(0);
});

test('retains partial coverage on malformed, duplicated or missing data', () => {
  const { parent, operations } = fixture();
  const report = timeline(
    sample,
    scope,
    [{ ...parent, created_at: undefined }, parent, {}],
    [...operations, ...operations, {}],
  );
  expect(report.coverage).toBe('PARTIAL');
  expect(report.groups[0].events).toHaveLength(2);
  expect(report.gaps.join()).toContain('Duplicate');
  expect(timeline(sample, scope, [], operations).coverage).toBe('PARTIAL');
});

test('classifies asset, flag, sponsorship and metadata changes without raw values', () => {
  const { parent, operations } = fixture();
  const rows = [
    'change_trust',
    'set_trust_line_flags',
    'manage_data',
    'revoke_sponsorship',
    'set_options',
  ].map((type, i) => ({
    ...operations[0],
    type,
    id: String(i + 1),
    set_flags: [1],
    limit: '0',
    value: 'DO_NOT_EXPORT',
  }));
  const result = timeline(sample, scope, [{ ...parent, operation_count: 5 }], rows);
  const tags = result.groups[0].events.flatMap((e) => e.tags);
  expect(tags).toEqual(
    expect.arrayContaining([
      'trustline removal',
      'asset authorization',
      'data entry',
      'sponsorship',
      'flags',
    ]),
  );
  expect(JSON.stringify(result)).not.toContain('DO_NOT_EXPORT');
});

test('pagination preserves retrieved pages after interruption', async () => {
  const errors: string[] = [];
  const read = jest
    .fn()
    .mockResolvedValueOnce([{ paging_token: '20' }])
    .mockResolvedValueOnce([{ paging_token: '19' }])
    .mockRejectedValue(Error());
  expect(await pages(read, { ...scope, size: 1 }, 'history', errors)).toHaveLength(2);
  expect(read).toHaveBeenLastCalledWith('19');
  expect(errors.join()).toContain('interrupted');
});

test('unavailable network and missing accounts remain explicit without submission', async () => {
  const submitTransaction = jest.fn();
  const open = () =>
    ({
      submitTransaction,
      root: async () => ({ network_passphrase: sample.network }),
      accounts: () => ({
        accountId: () => ({
          call: async () => {
            throw { response: { status: 404 } };
          },
        }),
      }),
    }) as unknown as Reader;
  const url = 'https://example.invalid';
  const missing = await collect(account, sample.network, url, scope, open);
  expect(missing.history.gaps).toContain('Account not found');
  const down = await collect(account, sample.network, url, scope, () => {
    throw Error('offline');
  });
  expect(down.history.coverage).toBe('PARTIAL');
  expect(down.current.signers).toBeUndefined();
  expect(submitTransaction).not.toHaveBeenCalled();
});
