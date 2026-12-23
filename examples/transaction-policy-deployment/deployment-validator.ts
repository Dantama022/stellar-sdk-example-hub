import { validatePolicy } from '../transaction-policy-engine/policy-validator';
import {
  createBaselineTestCases,
  createV2TestCases,
  PolicyTestCase,
  PolicyTestRunner,
  PolicyVersionRecord,
} from '../transaction-policy-regression-testing';
import { EnvironmentConfigurationRegistry, validateEnvironmentConfiguration } from './environment-config';
import { PolicyRegistry } from './policy-registry';
import {
  DeploymentEnvironment,
  DeploymentValidationCheck,
  DeploymentValidationReport,
  EnvironmentConfiguration,
  RegisteredPolicy,
} from './types';

export interface DeploymentRegressionSuite {
  policies: PolicyVersionRecord[];
  testCases: PolicyTestCase[];
}

export type RegressionSuiteProvider = (
  record: RegisteredPolicy,
  configuration: EnvironmentConfiguration,
) => DeploymentRegressionSuite | null;

export interface DeploymentValidatorOptions {
  regressionSuiteProvider?: RegressionSuiteProvider;
  clock?: () => string;
}

const SECRET_KEY_PATTERN = /(secret|token|password|private.?key|credential|api.?key)/i;

function findSensitiveKeys(value: unknown, path: string[] = []): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) =>
      findSensitiveKeys(entry, [...path, String(index)]),
    );
  }
  if (value !== null && typeof value === 'object') {
    const matches: string[] = [];
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = [...path, key];
      if (SECRET_KEY_PATTERN.test(key)) {
        matches.push(nextPath.join('.'));
      }
      matches.push(...findSensitiveKeys(child, nextPath));
    }
    return matches;
  }
  return [];
}

export function createDefaultRegressionSuiteProvider(): RegressionSuiteProvider {
  return (record: RegisteredPolicy): DeploymentRegressionSuite | null => {
    if (record.policyId !== 'treasury-payments') {
      return null;
    }
    if (record.version === '1.0.0') {
      return {
        policies: [
          {
            policyId: record.policyId,
            version: record.version,
            policy: record.policy,
          },
        ],
        testCases: createBaselineTestCases(),
      };
    }
    if (record.version === '2.0.0') {
      return {
        policies: [
          {
            policyId: record.policyId,
            version: record.version,
            policy: record.policy,
          },
        ],
        testCases: createV2TestCases(),
      };
    }
    return null;
  };
}

export class DeploymentValidator {
  private readonly registry: PolicyRegistry;
  private readonly environments: EnvironmentConfigurationRegistry;
  private readonly regressionSuiteProvider?: RegressionSuiteProvider;
  private readonly clock: () => string;

  constructor(
    registry: PolicyRegistry,
    environments: EnvironmentConfigurationRegistry,
    options: DeploymentValidatorOptions = {},
  ) {
    this.registry = registry;
    this.environments = environments;
    this.regressionSuiteProvider = options.regressionSuiteProvider;
    this.clock = options.clock ?? (() => new Date().toISOString());
  }

  validate(
    policyId: string,
    version: string,
    environment: DeploymentEnvironment,
  ): DeploymentValidationReport {
    const validatedAt = this.clock();
    const checks: DeploymentValidationCheck[] = [];
    const errors: string[] = [];

    const record = this.registry.tryGetPolicy(policyId, version);
    if (!record) {
      const check: DeploymentValidationCheck = {
        id: 'policy-registered',
        description: 'Policy version must exist in the immutable policy registry.',
        passed: false,
        details: `Policy "${policyId}" version "${version}" was not found.`,
      };
      return {
        policyId,
        version,
        environment,
        validatedAt,
        valid: false,
        checks: [check],
        errors: [`${check.id}: ${check.details}`],
      };
    }
    checks.push({
      id: 'policy-registered',
      description: 'Policy version must exist in the immutable policy registry.',
      passed: true,
      details: `Fingerprint ${record.fingerprint}.`,
    });

    let configuration: EnvironmentConfiguration | null = null;
    try {
      configuration = this.environments.getConfiguration(environment);
      const configValidation = validateEnvironmentConfiguration(configuration);
      checks.push({
        id: 'environment-configuration',
        description: 'Environment configuration must be valid before activation.',
        passed: configValidation.valid,
        details: configValidation.valid
          ? 'Environment configuration passed structural validation.'
          : configValidation.errors.join('; '),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      checks.push({
        id: 'environment-configuration',
        description: 'Environment configuration must be valid before activation.',
        passed: false,
        details: message,
      });
      configuration = null;
    }

    const policyValidation = validatePolicy(record.policy);
    checks.push({
      id: 'policy-schema',
      description: 'Policy definition must satisfy the transaction policy schema.',
      passed: policyValidation.valid,
      details: policyValidation.valid
        ? 'Policy schema validation passed.'
        : policyValidation.errors.join('; '),
    });
    if (record.policy.version !== record.version) {
      checks.push({
        id: 'version-consistency',
        description: 'Registered version must match the policy definition version.',
        passed: false,
        details: `Registry version "${record.version}" does not match policy version "${String(record.policy.version)}".`,
      });
    } else {
      checks.push({
        id: 'version-consistency',
        description: 'Registered version must match the policy definition version.',
        passed: true,
        details: `Version ${record.version} is consistent.`,
      });
    }

    const schemaVersion = record.policy.metadata?.schemaVersion;
    if (!configuration) {
      checks.push({
        id: 'schema-compatibility',
        description: 'Policy schema version must be compatible with the environment.',
        passed: false,
        details: 'Cannot evaluate compatibility without an environment configuration.',
      });
    } else {
      const compatible =
        typeof schemaVersion === 'string' &&
        configuration.supportedPolicySchemaVersions.includes(schemaVersion);
      checks.push({
        id: 'schema-compatibility',
        description: 'Policy schema version must be compatible with the environment.',
        passed: compatible,
        details: compatible
          ? `Schema version "${schemaVersion}" is supported by ${environment}.`
          : `Schema version "${String(schemaVersion)}" is not supported by ${environment}; supported: ${configuration.supportedPolicySchemaVersions.join(', ')}.`,
      });
    }

    if (!configuration) {
      checks.push({
        id: 'required-rules',
        description: 'All environment-required rule identifiers must be present.',
        passed: false,
        details: 'Cannot evaluate required rules without an environment configuration.',
      });
    } else {
      const ruleIds = new Set(
        Array.isArray(record.policy.rules)
          ? record.policy.rules
              .filter((rule) => rule && typeof rule.id === 'string')
              .map((rule) => rule.id)
          : [],
      );
      const missing = configuration.requiredRuleIds.filter((ruleId) => !ruleIds.has(ruleId));
      checks.push({
        id: 'required-rules',
        description: 'All environment-required rule identifiers must be present.',
        passed: missing.length === 0,
        details:
          missing.length === 0
            ? 'All required rule identifiers are present.'
            : `Missing required rule(s): ${missing.join(', ')}.`,
      });
    }

    const sensitiveKeys = findSensitiveKeys(record.policy);
    checks.push({
      id: 'no-embedded-secrets',
      description: 'Policy definitions must not embed secrets or credentials.',
      passed: sensitiveKeys.length === 0,
      details:
        sensitiveKeys.length === 0
          ? 'No sensitive key names were detected in the policy definition.'
          : `Sensitive key name(s) detected: ${sensitiveKeys.join(', ')}.`,
    });

    if (!configuration || !configuration.requireRegressionTests) {
      checks.push({
        id: 'regression-tests',
        description: 'Policy regression test suite must pass when required by the environment.',
        passed: true,
        details: 'Regression tests are not required for this environment.',
      });
    } else if (!this.regressionSuiteProvider) {
      checks.push({
        id: 'regression-tests',
        description: 'Policy regression test suite must pass when required by the environment.',
        passed: false,
        details: 'No regression suite provider is configured.',
      });
    } else {
      const suite = this.regressionSuiteProvider(record, configuration);
      if (!suite) {
        checks.push({
          id: 'regression-tests',
          description: 'Policy regression test suite must pass when required by the environment.',
          passed: false,
          details: `No regression test fixture suite is available for ${policyId}@${version}.`,
        });
      } else {
        const suiteTargetsPolicy =
          suite.testCases.length > 0 &&
          suite.testCases.every(
            (testCase) =>
              testCase.policyId === record.policyId && testCase.policyVersion === record.version,
          );
        const suiteHasPolicy = suite.policies.some(
          (entry) =>
            entry.policyId === record.policyId &&
            entry.version === record.version &&
            JSON.stringify(entry.policy) === JSON.stringify(record.policy),
        );
        if (!suiteTargetsPolicy || !suiteHasPolicy) {
          checks.push({
            id: 'regression-tests',
            description: 'Policy regression test suite must pass when required by the environment.',
            passed: false,
            details: 'Regression suite inputs do not match the target policy version.',
          });
        } else {
          const runner = new PolicyTestRunner(suite.policies, {
            evaluatedAt: validatedAt,
            generatedAt: validatedAt,
          });
          const run = runner.runSuite(suite.testCases);
          const failureDetails = run.results
            .filter((result) => result.status !== 'passed' && result.status !== 'skipped')
            .map((result) => {
              if (result.status === 'indeterminate') {
                return `${result.testCaseId}: indeterminate (${result.indeterminateReason ?? 'unknown'})`;
              }
              return `${result.testCaseId}: ${result.mismatches.join('; ')}`;
            });
          checks.push({
            id: 'regression-tests',
            description: 'Policy regression test suite must pass when required by the environment.',
            passed: run.passed && run.exitCode === 0,
            details:
              run.passed && run.exitCode === 0
                ? `${run.summary.passed}/${run.summary.total} regression test cases passed.`
                : `Regression tests failed: ${failureDetails.join(' | ')}`,
          });
        }
      }
    }

    for (const check of checks) {
      if (!check.passed) {
        errors.push(`${check.id}: ${check.details ?? 'check failed'}`);
      }
    }

    return {
      policyId,
      version,
      environment,
      validatedAt,
      valid: checks.every((check) => check.passed),
      checks,
      errors,
    };
  }
}
