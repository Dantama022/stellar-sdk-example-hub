import { createHash } from 'node:crypto';
import { Identity, publicKey } from './model';

export interface Scope {
  from?: number;
  to?: number;
  pages: number;
  size: number;
  largeXlm?: number;
}
export type Row = Record<string, unknown>;
const decimal = (v: unknown) => typeof v === 'string' && /^\d+(\.\d{1,7})?$/.test(v);
const token = (v: unknown): v is string => typeof v === 'string' && /^\d{1,30}$/.test(v);
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
function compare(a: string, b: string) {
  return BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0;
}

function classify(op: Row) {
  const type = String(op.type);
  const tags: string[] = [];
  if (type === 'set_options') {
    if (op.signer_key !== undefined || op.master_key_weight !== undefined) tags.push('signer');
    if (['low_threshold', 'med_threshold', 'high_threshold'].some((k) => op[k] !== undefined))
      tags.push('threshold');
    if ([op.set_flags, op.clear_flags].some((a) => Array.isArray(a) && a.length))
      tags.push('flags');
  }
  if (type === 'change_trust')
    tags.push(
      decimal(op.limit) && Number(op.limit) === 0
        ? 'trustline removal'
        : 'trustline creation or update',
    );
  if (
    ['allow_trust', 'set_trust_line_flags', 'clawback', 'clawback_claimable_balance'].includes(type)
  )
    tags.push('asset authorization');
  if (type === 'manage_data') tags.push('data entry');
  if (type.includes('sponsor')) tags.push('sponsorship');
  if (
    [
      'payment',
      'path_payment_strict_send',
      'path_payment_strict_receive',
      'create_account',
      'account_merge',
    ].includes(type)
  )
    tags.push('transfer');
  return tags.length ? tags : ['other'];
}

// Allowlist public evidence. Never copy arbitrary data values, memos or XDR.
function fields(op: Row) {
  const out: Row = {};
  for (const k of [
    'from',
    'to',
    'signer_key',
    'asset_issuer',
    'trustor',
    'sponsored_id',
    'sponsor',
    'account',
    'funder',
  ])
    if (typeof op[k] === 'string' && publicKey(op[k])) out[k] = op[k];
  for (const k of ['amount', 'limit', 'starting_balance', 'source_amount'])
    if (decimal(op[k])) out[k] = op[k];
  for (const k of [
    'low_threshold',
    'med_threshold',
    'high_threshold',
    'signer_weight',
    'master_key_weight',
  ])
    if (Number.isInteger(op[k])) out[k] = op[k];
  for (const k of ['set_flags', 'clear_flags'])
    if (Array.isArray(op[k])) out[k] = op[k].filter(Number.isInteger);
  for (const k of ['asset_code', 'asset_type'])
    if (typeof op[k] === 'string' && /^[a-zA-Z0-9_]{1,32}$/.test(op[k])) out[k] = op[k];
  if (typeof op.authorize === 'boolean') out.authorize = op.authorize;
  return out;
}
function time(value: unknown) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString()
    : null;
}
export function timeline(
  identity: Identity,
  scope: Scope,
  transactions: Row[],
  operations: Row[],
  errors: string[] = [],
) {
  const gaps = [...errors];
  const hints: string[] = [];
  const grouped = new Map<string, Row[]>();
  const ids = new Set<string>();
  for (const op of operations) {
    if (
      !op ||
      !hash(op.transaction_hash) ||
      !token(op.id) ||
      typeof op.type !== 'string' ||
      !/^[a-z_]{1,60}$/.test(op.type)
    ) {
      gaps.push('Malformed operation');
      continue;
    }
    if (ids.has(op.id)) {
      gaps.push('Duplicate operation ' + op.id);
      continue;
    }
    ids.add(op.id);
    const group = grouped.get(op.transaction_hash) ?? [];
    group.push(op);
    grouped.set(op.transaction_hash, group);
  }
  const seen = new Set<string>();
  const groups = transactions
    .flatMap((tx) => {
      if (
        !tx ||
        !hash(tx.hash) ||
        !token(tx.paging_token) ||
        typeof tx.ledger_attr !== 'number' ||
        !Number.isSafeInteger(tx.ledger_attr) ||
        tx.ledger_attr < 1 ||
        typeof tx.successful !== 'boolean'
      ) {
        gaps.push('Malformed transaction');
        return [];
      }
      const id = tx.hash;
      if (seen.has(id)) {
        gaps.push('Duplicate transaction ' + id);
        return [];
      }
      seen.add(id);
      const rows = grouped.get(id) ?? [];
      grouped.delete(id);
      if (tx.ledger_attr < (scope.from ?? 1) || tx.ledger_attr > (scope.to ?? Infinity)) return [];
      if (!time(tx.created_at)) gaps.push('Missing timestamp ' + id);
      if (!rows.length || rows.length !== tx.operation_count)
        gaps.push('Partial operation coverage ' + id);
      const events = rows
        .sort((a, b) => compare(String(a.id), String(b.id)))
        .map((op) => {
          const source =
            typeof op.source_account === 'string' && publicKey(op.source_account)
              ? op.source_account
              : null;
          if (!source || op.transaction_successful !== tx.successful || !time(op.created_at))
            gaps.push('Incomplete or inconsistent operation ' + op.id);
          const evidence = fields(op);
          const tags = classify(op);
          if (
            (op.type === 'payment' && (!evidence.amount || !evidence.asset_type)) ||
            (op.signer_key !== undefined && !evidence.signer_key)
          )
            gaps.push('Missing or unsupported operation fields ' + op.id);
          return {
            id: String(op.id),
            source,
            type: String(op.type),
            timestamp: time(op.created_at),
            tags,
            evidence,
          };
        });
      return [
        {
          hash: id,
          ledger: tx.ledger_attr,
          order: tx.paging_token,
          timestamp: time(tx.created_at),
          successful: tx.successful,
          events,
        },
      ];
    })
    .sort(
      (a, b) => a.ledger - b.ledger || compare(a.order, b.order) || a.hash.localeCompare(b.hash),
    );
  for (const id of grouped.keys()) gaps.push('Missing parent ' + id);
  let prior: string | undefined;
  for (const group of groups) {
    if (!group.successful) continue;
    const changes = group.events.filter(
      (e) =>
        e.source === identity.account &&
        e.tags.some((tag) => ['signer', 'threshold', 'flags'].includes(tag)),
    );
    if (changes.length > 1 || changes.some((e) => e.tags.length > 1))
      hints.push('Multiple account controls changed in ' + group.hash);
    if (prior && changes.length)
      hints.push('Repeated authorization changes ' + prior + ' then ' + group.hash);
    if (prior && group.events.some((e) => e.tags.includes('transfer')))
      hints.push('Transfer after authorization change ' + prior + ' then ' + group.hash);
    for (const e of group.events)
      if (
        e.evidence.asset_type === 'native' &&
        Number(e.evidence.amount) >= (scope.largeXlm ?? 1000)
      )
        hints.push('Review large native payment ' + group.hash + ' operation ' + e.id);
    if (changes.length) prior = group.hash;
  }
  const payload = {
    account: identity.account,
    network: identity.network,
    at: identity.at,
    scope: {
      from: scope.from,
      to: scope.to,
      pages: scope.pages,
      size: scope.size,
      largeXlm: scope.largeXlm ?? 1000,
    },
    coverage: gaps.length ? 'PARTIAL' : 'OBSERVED_WINDOW',
    transactionCount: groups.length,
    groups,
    hints,
    gaps,
    limitations:
      'Only returned Horizon history. Verify hashes and operation IDs independently. Hints are hypotheses.',
  };
  return { ...payload, sha256: createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
}
