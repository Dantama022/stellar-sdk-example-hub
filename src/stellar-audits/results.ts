import { Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { connect, Network } from './horizon';

export interface History {
  hash: string;
  ledger_attr: number;
  successful: boolean;
  result_xdr: string;
  envelope_xdr: string;
  operation_count: number;
}
export interface Row {
  id: string;
  transaction_hash: string;
  transaction_successful: boolean;
  type: string;
  type_i: number;
}

type Detail = {
  code: string;
  outcome: 'SUCCESS' | 'FAILURE' | 'UNSUPPORTED';
  typeId?: number;
  balanceStroops?: string;
  message: string;
};

export function operationResult(result: xdr.OperationResult): Detail {
  const top = result.switch().name;
  if (top !== 'opInner') return { code: top, outcome: 'FAILURE', message: readable(top) };
  const inner = result.tr();
  const typeId = inner.switch().value;
  let code: string;
  let balanceStroops: string | undefined;
  switch (inner.switch().name) {
    case 'payment':
      code = inner.paymentResult().switch().name;
      break;
    case 'createAccount':
      code = inner.createAccountResult().switch().name;
      break;
    case 'changeTrust':
      code = inner.changeTrustResult().switch().name;
      break;
    case 'accountMerge': {
      const merge = inner.accountMergeResult();
      code = merge.switch().name;
      if (code === 'accountMergeSuccess') balanceStroops = merge.sourceAccountBalance().toString();
      break;
    }
    default:
      return {
        typeId,
        code: inner.switch().name,
        outcome: 'UNSUPPORTED',
        message: 'Inspect this result arm separately',
      };
  }
  return {
    typeId,
    code,
    balanceStroops,
    outcome: code.endsWith('Success') ? 'SUCCESS' : 'FAILURE',
    message: readable(code),
  };
}

function readable(code: string) {
  return code
    .replace(/([A-Z])/g, ' $1')
    .trim()
    .toLowerCase();
}

export function decode(raw?: string) {
  if (!raw) return { status: 'INCOMPLETE', details: [] as Detail[] };
  try {
    const decoded = xdr.TransactionResult.fromXDR(raw, 'base64');
    const result = decoded.result();
    const code = result.switch().name;
    const feeCharged = decoded.feeCharged().toString();
    const status =
      code === 'txSuccess' ? 'SUCCESS' : code.startsWith('txFeeBump') ? 'UNSUPPORTED' : 'FAILURE';
    const details =
      code === 'txSuccess' || code === 'txFailed' ? result.results().map(operationResult) : [];
    return { status, code, feeCharged, message: readable(code), details };
  } catch {
    return { status: 'MALFORMED', details: [] as Detail[] };
  }
}

export function reconcile(
  hash: string,
  network: Network,
  record?: History,
  rows: Row[] = [],
  diagnostic = false,
  issue?: string,
) {
  const warnings: string[] = issue ? [issue] : [];
  const result = decode(record?.result_xdr);
  const ledger = record?.ledger_attr;
  let types: string[] = [];
  if (!record) warnings.push('Transaction record unavailable');
  else {
    if (
      !Number.isSafeInteger(ledger) ||
      !ledger ||
      ledger < 1 ||
      record.hash !== hash ||
      !/^[a-f0-9]{64}$/.test(hash)
    )
      warnings.push('Invalid ledger or transaction hash');
    try {
      const tx = TransactionBuilder.fromXDR(record.envelope_xdr, network.passphrase);
      if (!(tx instanceof Transaction) || tx.hash().toString('hex') !== hash) throw Error();
      types = tx.operations.map((op) => op.type);
    } catch {
      warnings.push('Envelope unsupported or inconsistent with network and hash');
    }
    if (
      !['SUCCESS', 'FAILURE'].includes(result.status) ||
      record.successful !== (result.status === 'SUCCESS')
    )
      warnings.push('Missing, unsupported or contradictory transaction result');
    if (
      !types.length ||
      record.operation_count !== types.length ||
      rows.length !== types.length ||
      result.details.length !== types.length
    )
      warnings.push('Operation counts disagree');
    if (result.code === 'txFailed' && !result.details.some((d) => d.outcome === 'FAILURE'))
      warnings.push('Failed transaction has no decoded failure');
  }
  const ids = new Set<string>();
  const operations = Array.from(
    { length: Math.max(types.length, rows.length, result.details.length) },
    (_, index) => {
      const row = rows[index];
      const detail = result.details[index];
      const label = 'Operation ' + index + ': ';
      if (
        index &&
        row?.id &&
        rows[index - 1]?.id &&
        /^\d+$/.test(row.id) &&
        /^\d+$/.test(rows[index - 1].id) &&
        BigInt(row.id) <= BigInt(rows[index - 1].id)
      )
        warnings.push(label + 'records out of order');
      if (
        !row?.id ||
        ids.has(row.id) ||
        row.transaction_hash !== hash ||
        row.transaction_successful !== record?.successful ||
        !row.type ||
        !Number.isInteger(row.type_i)
      )
        warnings.push(label + 'missing, duplicate or inconsistent record');
      if (row) ids.add(row.id);
      if (!detail || detail.outcome === 'UNSUPPORTED')
        warnings.push(label + 'incomplete or unsupported result');
      if (detail?.typeId !== undefined && detail.typeId !== row?.type_i)
        warnings.push(label + 'operation type mismatch');
      if (
        types[index] &&
        row?.type !== types[index].replace(/[A-Z]/g, (c) => '_' + c.toLowerCase())
      )
        warnings.push(label + 'envelope order or type mismatch');
      if (result.status === 'SUCCESS' && detail?.outcome === 'FAILURE')
        warnings.push(label + 'failure contradicts transaction success');
      return {
        index,
        id: row?.id,
        type: row?.type ?? types[index],
        outcome: detail?.outcome ?? 'INCOMPLETE',
        detail,
      };
    },
  );
  return {
    hash,
    network,
    ledger,
    operationCount: record?.operation_count,
    successful: record?.successful,
    status: result.status,
    code: result.code,
    message: result.message,
    feeCharged: result.feeCharged,
    operations,
    warnings,
    complete: !warnings.length,
    next: warnings.length
      ? 'Verify the network, ledger and original XDR before relying on this report'
      : record?.successful
        ? 'Archive the reconciled receipt'
        : 'Inspect failures. No operation effects committed',
    ...(diagnostic ? { raw: record?.result_xdr } : {}),
  };
}

export async function retrieve(hash: string, network: Network, diagnostic = false, open = connect) {
  let record: History | undefined;
  try {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw Error();
    const server = await open(network);
    record = await server.transactions().transaction(hash).call();
    const page = await server
      .operations()
      .forTransaction(hash)
      .includeFailed(true)
      .order('asc')
      .limit(200)
      .call();
    return reconcile(hash, network, record, page.records, diagnostic);
  } catch (error) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    return reconcile(
      hash,
      network,
      record,
      [],
      diagnostic,
      status === 404
        ? 'Horizon record not found'
        : 'Check hash, endpoint, network and Horizon availability',
    );
  }
}
