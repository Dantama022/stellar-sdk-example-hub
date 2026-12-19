import { Networks } from '@stellar/stellar-sdk';
import chalk from 'chalk';

import type { HttpFetcher } from './263-network-endpoint-compatibility';
import {
  redactSecretsInText,
  redactUrlCredentials,
} from './263-network-endpoint-compatibility';
import { NETWORK_HEALTH_PRESETS } from '../utils/network-health';

export interface DataConsistencyConfig {
  networkName: string;
  expectedPassphrase: string;
  horizonUrl: string;
  sorobanRpcUrl: string;
  maxLedgerLag: number;
  timeoutMs: number;
}

export interface DataConsistencyParams {
  networkName?: string;
  expectedPassphrase?: string;
  horizonUrl?: string;
  sorobanRpcUrl?: string;
  maxLedgerLag?: number | string;
  timeoutMs?: number | string;
  json?: boolean | string;
}

export interface ServiceObservation {
  service: 'horizon' | 'soroban_rpc';
  endpoint: string;
  status: 'ok' | 'partial' | 'unavailable';
  reportedPassphrase?: string;
  latestLedger?: number;
  ledgerHash?: string;
  errors: string[];
}

export interface ConsistencyFinding {
  kind: 'verified_match' | 'expected_lag' | 'confirmed_mismatch' | 'insufficient_information';
  message: string;
  recommendedAction?: string;
}

export interface DataConsistencyReport {
  networkName: string;
  expectedPassphrase: string;
  maxLedgerLag: number;
  horizon: ServiceObservation;
  sorobanRpc: ServiceObservation;
  comparisons: {
    networkIdentity: 'match' | 'mismatch' | 'incomplete';
    ledgerSequence: 'same_ledger' | 'within_tolerance' | 'lag_exceeded' | 'unavailable';
    sequenceDifference?: number;
    hash: 'match' | 'mismatch' | 'not_comparable' | 'unavailable';
  };
  findings: ConsistencyFinding[];
  overallStatus: 'consistent' | 'lagging' | 'inconsistent' | 'incomplete';
  limitations: string[];
}

const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_MAX_LEDGER_LAG = 5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseLedgerSequence(value: unknown): number | undefined {
  const sequence =
    typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isSafeInteger(sequence) && sequence > 0 ? sequence : undefined;
}

function parseLedgerHash(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-f\d]{64}$/i.test(value) ? value.toLowerCase() : undefined;
}

function validateConfig(config: DataConsistencyConfig): void {
  if (!config.networkName.trim() || !config.expectedPassphrase.trim()) {
    throw new Error('Network name and expected passphrase are required');
  }
  if (!config.horizonUrl.trim() || !config.sorobanRpcUrl.trim()) {
    throw new Error('Both Horizon and Soroban RPC endpoint URLs are required');
  }
  if (!Number.isSafeInteger(config.maxLedgerLag) || config.maxLedgerLag < 0) {
    throw new Error('Maximum ledger lag must be a non-negative integer');
  }
  if (!Number.isFinite(config.timeoutMs) || config.timeoutMs <= 0) {
    throw new Error('Request timeout must be a positive finite number');
  }
  for (const [label, endpoint] of [
    ['Horizon', config.horizonUrl],
    ['Soroban RPC', config.sorobanRpcUrl],
  ] as const) {
    let parsed: URL;
    try {
      parsed = new URL(endpoint);
    } catch {
      throw new Error(`${label} endpoint must be a valid URL`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`${label} endpoint must use http or https`);
    }
  }
}

function appendHorizonLedgerQuery(horizonUrl: string): string {
  const url = new URL(horizonUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/ledgers`;
  url.searchParams.set('order', 'desc');
  url.searchParams.set('limit', '1');
  return url.toString();
}

async function requestJson(
  url: string,
  init: { method: string; headers?: Record<string, string>; body?: string },
  timeoutMs: number,
  fetcher: HttpFetcher,
): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetcher(url, {
      ...init,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    try {
      return await response.json();
    } catch {
      throw new Error('Response body was not valid JSON');
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(redactSecretsInText(message));
  } finally {
    clearTimeout(timeout);
  }
}

function endpointError(label: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `${label}: ${redactSecretsInText(message)}`;
}

async function observeHorizon(
  horizonUrl: string,
  timeoutMs: number,
  fetcher: HttpFetcher,
): Promise<ServiceObservation> {
  const observation: ServiceObservation = {
    service: 'horizon',
    endpoint: redactUrlCredentials(horizonUrl),
    status: 'ok',
    errors: [],
  };

  const [rootResult, ledgerResult] = await Promise.allSettled([
    requestJson(
      horizonUrl,
      { method: 'GET', headers: { Accept: 'application/json' } },
      timeoutMs,
      fetcher,
    ),
    requestJson(
      appendHorizonLedgerQuery(horizonUrl),
      { method: 'GET', headers: { Accept: 'application/json' } },
      timeoutMs,
      fetcher,
    ),
  ]);

  if (rootResult.status === 'fulfilled' && isRecord(rootResult.value)) {
    if (typeof rootResult.value.network_passphrase === 'string') {
      observation.reportedPassphrase = rootResult.value.network_passphrase;
    } else {
      observation.errors.push('Horizon root response omitted network_passphrase');
    }
  } else {
    observation.errors.push(
      endpointError(
        'Horizon root request failed',
        rootResult.status === 'rejected' ? rootResult.reason : 'Malformed response object',
      ),
    );
  }

  if (ledgerResult.status === 'fulfilled' && isRecord(ledgerResult.value)) {
    const embedded = ledgerResult.value._embedded;
    const records = isRecord(embedded) ? embedded.records : undefined;
    const latestLedger = Array.isArray(records) ? records[0] : undefined;
    if (isRecord(latestLedger)) {
      observation.latestLedger = parseLedgerSequence(latestLedger.sequence);
      observation.ledgerHash = parseLedgerHash(latestLedger.hash);
      if (observation.latestLedger === undefined) {
        observation.errors.push('Horizon latest-ledger response omitted a valid sequence');
      }
      if (observation.ledgerHash === undefined) {
        observation.errors.push('Horizon latest-ledger response omitted a valid ledger hash');
      }
    } else {
      observation.errors.push('Horizon latest-ledger response contained no ledger record');
    }
  } else {
    observation.errors.push(
      endpointError(
        'Horizon ledger request failed',
        ledgerResult.status === 'rejected' ? ledgerResult.reason : 'Malformed response object',
      ),
    );
  }

  observation.status =
    observation.errors.length === 0
      ? 'ok'
      : observation.reportedPassphrase !== undefined || observation.latestLedger !== undefined
        ? 'partial'
        : 'unavailable';
  return observation;
}

async function rpcRequest(
  sorobanRpcUrl: string,
  method: 'getNetwork' | 'getLatestLedger',
  id: number,
  timeoutMs: number,
  fetcher: HttpFetcher,
): Promise<Record<string, unknown>> {
  const response = await requestJson(
    sorobanRpcUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method }),
    },
    timeoutMs,
    fetcher,
  );
  if (!isRecord(response)) {
    throw new Error(`Soroban RPC ${method} response was not a JSON object`);
  }
  if (response.jsonrpc !== '2.0' || response.id !== id) {
    throw new Error(`Soroban RPC ${method} response did not match its JSON-RPC request`);
  }
  if (isRecord(response.error)) {
    const message =
      typeof response.error.message === 'string' ? response.error.message : 'JSON-RPC error';
    throw new Error(`Soroban RPC ${method} failed: ${redactSecretsInText(message)}`);
  }
  if (!isRecord(response.result)) {
    throw new Error(`Soroban RPC ${method} response omitted result`);
  }
  return response.result;
}

async function observeSorobanRpc(
  sorobanRpcUrl: string,
  timeoutMs: number,
  fetcher: HttpFetcher,
): Promise<ServiceObservation> {
  const observation: ServiceObservation = {
    service: 'soroban_rpc',
    endpoint: redactUrlCredentials(sorobanRpcUrl),
    status: 'ok',
    errors: [],
  };

  const [networkResult, ledgerResult] = await Promise.allSettled([
    rpcRequest(sorobanRpcUrl, 'getNetwork', 1, timeoutMs, fetcher),
    rpcRequest(sorobanRpcUrl, 'getLatestLedger', 2, timeoutMs, fetcher),
  ]);

  if (networkResult.status === 'fulfilled') {
    if (typeof networkResult.value.passphrase === 'string') {
      observation.reportedPassphrase = networkResult.value.passphrase;
    } else {
      observation.errors.push('Soroban RPC getNetwork response omitted passphrase');
    }
  } else {
    observation.errors.push(endpointError('Soroban RPC getNetwork failed', networkResult.reason));
  }

  if (ledgerResult.status === 'fulfilled') {
    observation.latestLedger = parseLedgerSequence(ledgerResult.value.sequence);
    observation.ledgerHash = parseLedgerHash(ledgerResult.value.id);
    if (observation.latestLedger === undefined) {
      observation.errors.push('Soroban RPC getLatestLedger response omitted a valid sequence');
    }
    if (observation.ledgerHash === undefined) {
      observation.errors.push('Soroban RPC getLatestLedger response omitted a valid ledger hash');
    }
  } else {
    observation.errors.push(
      endpointError('Soroban RPC getLatestLedger failed', ledgerResult.reason),
    );
  }

  observation.status =
    observation.errors.length === 0
      ? 'ok'
      : observation.reportedPassphrase !== undefined || observation.latestLedger !== undefined
        ? 'partial'
        : 'unavailable';
  return observation;
}

export function auditDataConsistency(
  config: DataConsistencyConfig,
  horizon: ServiceObservation,
  sorobanRpc: ServiceObservation,
): DataConsistencyReport {
  validateConfig(config);
  const findings: ConsistencyFinding[] = [];
  const passphrases = [horizon.reportedPassphrase, sorobanRpc.reportedPassphrase];
  const networkIdentity =
    passphrases.some((passphrase) => passphrase === undefined)
      ? 'incomplete'
      : passphrases.some((passphrase) => passphrase !== config.expectedPassphrase)
        ? 'mismatch'
        : 'match';

  if (networkIdentity === 'match') {
    findings.push({
      kind: 'verified_match',
      message: 'Horizon and Soroban RPC report the configured network passphrase.',
    });
  } else if (networkIdentity === 'mismatch') {
    findings.push({
      kind: 'confirmed_mismatch',
      message: 'At least one service reports a network passphrase different from the configured network.',
      recommendedAction: 'Verify both endpoint URLs and the expected network passphrase before using returned data.',
    });
  } else {
    findings.push({
      kind: 'insufficient_information',
      message: 'Network identity could not be verified because one or both services omitted their passphrase.',
    });
  }

  let ledgerSequence: DataConsistencyReport['comparisons']['ledgerSequence'] = 'unavailable';
  let sequenceDifference: number | undefined;
  let hash: DataConsistencyReport['comparisons']['hash'] = 'unavailable';
  if (horizon.latestLedger !== undefined && sorobanRpc.latestLedger !== undefined) {
    sequenceDifference = horizon.latestLedger - sorobanRpc.latestLedger;
    const absoluteDifference = Math.abs(sequenceDifference);

    if (absoluteDifference === 0) {
      ledgerSequence = 'same_ledger';
      if (horizon.ledgerHash !== undefined && sorobanRpc.ledgerHash !== undefined) {
        hash = horizon.ledgerHash === sorobanRpc.ledgerHash ? 'match' : 'mismatch';
      }
    } else {
      ledgerSequence = absoluteDifference <= config.maxLedgerLag ? 'within_tolerance' : 'lag_exceeded';
      hash = 'not_comparable';
    }
  }

  if (ledgerSequence === 'same_ledger' && hash === 'match') {
    findings.push({
      kind: 'verified_match',
      message: `Both services report ledger ${horizon.latestLedger} with the same hash.`,
    });
  } else if (ledgerSequence === 'same_ledger' && hash === 'mismatch') {
    findings.push({
      kind: 'confirmed_mismatch',
      message: `Both services report ledger ${horizon.latestLedger}, but its ledger hash differs.`,
      recommendedAction: 'Confirm endpoint network identity and investigate the service responses before relying on either observation.',
    });
  } else if (ledgerSequence === 'within_tolerance') {
    if (sequenceDifference === undefined) {
      throw new Error('Ledger lag classification is missing its sequence difference');
    }
    const behind =
      sequenceDifference > 0
        ? `Soroban RPC is behind Horizon by ${sequenceDifference} ledger(s)`
        : `Horizon is behind Soroban RPC by ${Math.abs(sequenceDifference)} ledger(s)`;
    findings.push({
      kind: 'expected_lag',
      message: `${behind}; the difference is within the configured tolerance of ${config.maxLedgerLag}. Hashes are not compared across different ledgers.`,
    });
  } else if (ledgerSequence === 'lag_exceeded') {
    if (sequenceDifference === undefined) {
      throw new Error('Ledger lag classification is missing its sequence difference');
    }
    const behind =
      sequenceDifference > 0
        ? `Soroban RPC is behind Horizon by ${sequenceDifference} ledger(s)`
        : `Horizon is behind Soroban RPC by ${Math.abs(sequenceDifference)} ledger(s)`;
    findings.push({
      kind: 'confirmed_mismatch',
      message: `${behind}; the difference exceeds the configured tolerance of ${config.maxLedgerLag}.`,
      recommendedAction: 'Check service synchronization and compare again after both endpoints have advanced.',
    });
  } else if (ledgerSequence === 'same_ledger') {
    findings.push({
      kind: 'insufficient_information',
      message: 'Both services report the same ledger sequence, but a valid hash was not available from both.',
    });
  } else {
    findings.push({
      kind: 'insufficient_information',
      message: 'Latest-ledger sequence could not be compared because one or both services did not provide a valid sequence.',
    });
  }

  const hasMismatch = findings.some((finding) => finding.kind === 'confirmed_mismatch');
  const hasIncompleteData =
    networkIdentity === 'incomplete' ||
    ledgerSequence === 'unavailable' ||
    (ledgerSequence === 'same_ledger' && hash === 'unavailable') ||
    horizon.status !== 'ok' ||
    sorobanRpc.status !== 'ok';
  const overallStatus: DataConsistencyReport['overallStatus'] = hasMismatch
    ? 'inconsistent'
    : hasIncompleteData
      ? 'incomplete'
      : ledgerSequence === 'within_tolerance'
        ? 'lagging'
        : 'consistent';

  return {
    networkName: config.networkName,
    expectedPassphrase: config.expectedPassphrase,
    maxLedgerLag: config.maxLedgerLag,
    horizon,
    sorobanRpc,
    comparisons: {
      networkIdentity,
      ledgerSequence,
      ...(sequenceDifference !== undefined ? { sequenceDifference } : {}),
      hash,
    },
    findings,
    overallStatus,
    limitations: [
      'Ledger sequence lag is compared as an observation window; a non-zero difference is not treated as a hash mismatch.',
      'Ledger hashes are compared only when both services report the same ledger sequence.',
      'A consistent snapshot does not prove that every Horizon index or Soroban RPC method is synchronized or available.',
    ],
  };
}

export async function runDataConsistencyAudit(
  config: DataConsistencyConfig,
  fetcher: HttpFetcher = (url, init) => fetch(url, init),
): Promise<DataConsistencyReport> {
  validateConfig(config);
  const [horizon, sorobanRpc] = await Promise.all([
    observeHorizon(config.horizonUrl, config.timeoutMs, fetcher),
    observeSorobanRpc(config.sorobanRpcUrl, config.timeoutMs, fetcher),
  ]);
  return auditDataConsistency(config, horizon, sorobanRpc);
}

export function formatDataConsistencyReport(report: DataConsistencyReport): string {
  const lines = [
    '=== Horizon / Soroban RPC Data Consistency Audit ===',
    `Network: ${report.networkName}`,
    `Overall status: ${report.overallStatus}`,
    '',
    `Horizon (${report.horizon.endpoint}): ${report.horizon.status}, passphrase=${report.horizon.reportedPassphrase ?? 'unavailable'}, latest ledger=${report.horizon.latestLedger ?? 'unavailable'}, hash=${report.horizon.ledgerHash ?? 'unavailable'}`,
    `Soroban RPC (${report.sorobanRpc.endpoint}): ${report.sorobanRpc.status}, passphrase=${report.sorobanRpc.reportedPassphrase ?? 'unavailable'}, latest ledger=${report.sorobanRpc.latestLedger ?? 'unavailable'}, hash=${report.sorobanRpc.ledgerHash ?? 'unavailable'}`,
    `Network identity: ${report.comparisons.networkIdentity}`,
    `Ledger sequence comparison: ${report.comparisons.ledgerSequence}${report.comparisons.sequenceDifference === undefined ? '' : ` (Horizon - RPC: ${report.comparisons.sequenceDifference})`}`,
    `Same-ledger hash comparison: ${report.comparisons.hash}`,
    '',
    'Findings:',
    ...report.findings.map((finding) => `  - [${finding.kind}] ${finding.message}`),
  ];

  const endpointErrors = [
    ...report.horizon.errors.map((error) => `Horizon: ${error}`),
    ...report.sorobanRpc.errors.map((error) => `Soroban RPC: ${error}`),
  ];
  if (endpointErrors.length > 0) {
    lines.push('', 'Endpoint details:', ...endpointErrors.map((error) => `  - ${error}`));
  }
  return lines.join('\n');
}

export async function run(params: DataConsistencyParams = {}): Promise<void> {
  const networkName = params.networkName || process.env.STELLAR_NETWORK || 'testnet';
  const normalizedNetworkName = networkName.trim().toLowerCase();
  const presetName =
    normalizedNetworkName === 'mainnet' || normalizedNetworkName === 'public'
      ? 'mainnet'
      : normalizedNetworkName === 'testnet'
        ? 'testnet'
        : undefined;
  const preset = presetName ? NETWORK_HEALTH_PRESETS[presetName] : undefined;
  const defaultPassphrase =
    presetName === 'mainnet'
      ? Networks.PUBLIC
      : presetName === 'testnet'
        ? Networks.TESTNET
        : undefined;
  const config: DataConsistencyConfig = {
    networkName,
    expectedPassphrase:
      params.expectedPassphrase ??
      process.env.STELLAR_NETWORK_PASSPHRASE ??
      defaultPassphrase ??
      '',
    horizonUrl:
      params.horizonUrl ??
      process.env.HORIZON_URL ??
      preset?.horizonUrl ??
      '',
    sorobanRpcUrl:
      params.sorobanRpcUrl ??
      process.env.SOROBAN_RPC_URL ??
      preset?.sorobanRpcUrl ??
      '',
    maxLedgerLag: Number(
      params.maxLedgerLag ?? process.env.MAX_LEDGER_LAG ?? DEFAULT_MAX_LEDGER_LAG,
    ),
    timeoutMs: Number(params.timeoutMs ?? process.env.REQUEST_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS),
  };

  const report = await runDataConsistencyAudit(config);
  const json =
    params.json === true ||
    params.json === 'true' ||
    process.env.JSON_OUTPUT === 'true' ||
    process.argv.includes('--json');
  console.log(json ? JSON.stringify(report, null, 2) : formatDataConsistencyReport(report));
  if (!json) {
    const color =
      report.overallStatus === 'consistent'
        ? chalk.green
        : report.overallStatus === 'lagging'
          ? chalk.yellow
          : chalk.red;
    console.log(color(`\nAudit result: ${report.overallStatus}`));
  }
}
