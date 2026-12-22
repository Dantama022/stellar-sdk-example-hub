import { ScenarioInput } from './types';

/**
 * Provides deterministic, sanitized historical and synthetic Stellar transaction workflow scenarios.
 */
export function loadDeterministicScenarios(): readonly ScenarioInput[] {
  return [
    {
      scenarioId: 'SCN-HIST-001',
      datasetVersion: '2026.12.0',
      sourceType: 'HISTORICAL_SANITIZED',
      operationCategory: 'PAYMENT',
      network: 'PUBLIC',
      environment: 'PRODUCTION_SHADOW',
      amountXlm: 500,
      signerCount: 2,
      providedEvidenceTypes: ['KYC_VERIFIED', 'SOURCE_ACCOUNT_CHECK'],
      metadataComplete: true,
    },
    {
      scenarioId: 'SCN-HIST-002',
      datasetVersion: '2026.12.0',
      sourceType: 'HISTORICAL_SANITIZED',
      operationCategory: 'PAYMENT',
      network: 'PUBLIC',
      environment: 'PRODUCTION_SHADOW',
      amountXlm: 7500,
      signerCount: 2,
      providedEvidenceTypes: ['KYC_VERIFIED'],
      metadataComplete: true,
    },
    {
      scenarioId: 'SCN-SYN-003',
      datasetVersion: '2026.12.0',
      sourceType: 'SYNTHETIC',
      operationCategory: 'ACCOUNT_MERGE',
      network: 'PUBLIC',
      environment: 'SANDBOX',
      amountXlm: 1200,
      signerCount: 1,
      providedEvidenceTypes: ['KYC_VERIFIED'],
      metadataComplete: true,
    },
    {
      scenarioId: 'SCN-SYN-004',
      datasetVersion: '2026.12.0',
      sourceType: 'SYNTHETIC',
      operationCategory: 'INVOKE_HOST_FUNCTION',
      network: 'TESTNET',
      environment: 'STAGING',
      amountXlm: 25000,
      signerCount: 3,
      providedEvidenceTypes: ['KYC_VERIFIED', 'CONTRACT_AUDIT_HASH'],
      metadataComplete: true,
    },
    {
      scenarioId: 'SCN-SYN-005',
      datasetVersion: '2026.12.0',
      sourceType: 'SYNTHETIC',
      operationCategory: 'PAYMENT',
      network: 'PUBLIC',
      environment: 'SANDBOX',
      amountXlm: 300,
      signerCount: 1,
      providedEvidenceTypes: [],
      metadataComplete: false,
    },
  ];
}
