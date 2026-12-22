import { Horizon } from '@stellar/stellar-sdk';
import { Identity, publicKey, Snapshot, snapshot } from './model';
import { Scope, Row, timeline } from './timeline';

export type Reader = Pick<Horizon.Server, 'accounts' | 'transactions' | 'operations' | 'root'>;
type Page = (cursor?: string) => Promise<readonly object[]>;

export async function pages(read: Page, scope: Scope, label: string, errors: string[]) {
  const records: Row[] = [];
  let cursor: string | undefined;
  const seen = new Set<string>();
  try {
    for (let i = 0; i < scope.pages; i++) {
      const rows = await read(cursor);
      if (!Array.isArray(rows)) throw Error();
      records.push(...rows);
      if (rows.length < scope.size) return records;
      const last = rows.at(-1) as Row;
      if (
        typeof last?.paging_token !== 'string' ||
        !/^\d+$/.test(last.paging_token) ||
        seen.has(last.paging_token)
      )
        throw Error();
      cursor = last.paging_token;
      seen.add(cursor);
    }
    errors.push(label + ' page limit reached');
  } catch {
    errors.push(label + ' retrieval interrupted or invalid cursor');
  }
  return records;
}

export async function collect(
  account: string,
  network: string,
  endpoint: string,
  scope: Scope,
  open: (url: string) => Reader = (url) => new Horizon.Server(url),
  clock = () => new Date().toISOString(),
) {
  if (
    !publicKey(account) ||
    !network.trim() ||
    !Number.isInteger(scope.size) ||
    scope.size < 1 ||
    scope.size > 200 ||
    !Number.isInteger(scope.pages) ||
    scope.pages < 1 ||
    scope.pages > 1000 ||
    [scope.from, scope.to].some((n) => n !== undefined && (!Number.isSafeInteger(n) || n < 1)) ||
    (scope.from ?? 1) > (scope.to ?? Infinity) ||
    !Number.isFinite(scope.largeXlm ?? 1000) ||
    (scope.largeXlm ?? 1000) <= 0
  )
    throw Error('Invalid public account, network or collection scope');
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw Error('Use a trusted HTTPS Horizon URL without credentials');
  const identity: Identity = { account, network, at: clock() };
  let current: Snapshot = { ...identity, source: 'Horizon' };
  const gaps: string[] = [];
  let server: Reader;
  try {
    server = open(endpoint);
    if ((await server.root()).network_passphrase !== network) throw Error();
  } catch {
    return {
      current,
      history: timeline(identity, scope, [], [], ['Horizon unavailable or network mismatch']),
    };
  }
  try {
    current = snapshot(identity, await server.accounts().accountId(account).call());
  } catch (error) {
    gaps.push(
      (error as { response?: { status?: number } })?.response?.status === 404
        ? 'Account not found'
        : 'Account unavailable or incomplete',
    );
  }
  const transactions = await pages(
    async (cursor) => {
      const query = server
        .transactions()
        .forAccount(account)
        .includeFailed(true)
        .order('desc')
        .limit(scope.size);
      if (cursor) query.cursor(cursor);
      return (await query.call()).records;
    },
    scope,
    'Transactions',
    gaps,
  );
  const operations = await pages(
    async (cursor) => {
      const query = server
        .operations()
        .forAccount(account)
        .includeFailed(true)
        .order('desc')
        .limit(scope.size);
      if (cursor) query.cursor(cursor);
      return (await query.call()).records;
    },
    scope,
    'Operations',
    gaps,
  );
  return { current, history: timeline(identity, scope, transactions, operations, gaps) };
}
