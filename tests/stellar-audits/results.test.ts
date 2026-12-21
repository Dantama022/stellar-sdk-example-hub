import { xdr } from '@stellar/stellar-sdk';
import { history, network, resultXdr } from '../../src/examples/455-stellar-audits';
import { decode, reconcile, retrieve } from '../../src/stellar-audits/results';

test('single and multiple operation receipts preserve order', () => {
  for (const n of [1, 2]) {
    const { hash, rows, record } = history(n);
    const report = reconcile(hash, network, record, rows);
    expect(report.complete).toBe(true);
    expect(report.operations.map((op) => op.index)).toEqual(rows.map((_, i) => i));
    expect(report.operations[0].detail?.code).toBe('paymentSuccess');
  }
});

test('failed transaction can contain successful operation results without committing them', () => {
  const { hash, record, rows } = history(2, true);
  const report = reconcile(hash, network, record, rows);
  expect(report.status).toBe('FAILURE');
  expect(report.operations.map((op) => op.outcome)).toEqual(['SUCCESS', 'FAILURE']);
  expect(report.operations[1].detail?.code).toBe('paymentUnderfunded');
});

test('flags missing, duplicated, incomplete and contradictory history', () => {
  const { hash, record, rows } = history(2);
  expect(reconcile(hash, network).complete).toBe(false);
  expect(reconcile(hash, network, record, [rows[0], rows[0]]).complete).toBe(false);
  expect(reconcile(hash, network, record, []).complete).toBe(false);
  for (const data of [
    { hash: 'wrong' },
    { ledger_attr: 0 },
    { successful: false },
    { operation_count: 3 },
    { result_xdr: '' },
  ])
    expect(reconcile(hash, network, { ...record, ...data }, rows).complete).toBe(false);
  const malformed = reconcile(hash, network, { ...record, result_xdr: '?' }, rows, true);
  expect(malformed).toMatchObject({ status: 'MALFORMED', raw: '?', complete: false });
});

test('unsupported operation result and account merge balance', () => {
  const unknown = xdr.OperationResultTr.manageData(xdr.ManageDataResult.manageDataSuccess());
  const merge = xdr.OperationResultTr.accountMerge(
    xdr.AccountMergeResult.accountMergeSuccess(xdr.Int64.fromString('42')),
  );
  const decoded = decode(
    resultXdr([xdr.OperationResult.opInner(unknown), xdr.OperationResult.opInner(merge)]),
  );
  expect(decoded.details[0].outcome).toBe('UNSUPPORTED');
  expect(decoded.details[1].balanceStroops).toBe('42');
});

test('handles Horizon lookup errors offline', async () => {
  const open = async () => {
    throw { response: { status: 404 } };
  };
  const report = await retrieve(history().hash, network, false, open);
  expect(report.warnings).toContain('Horizon record not found');
});
