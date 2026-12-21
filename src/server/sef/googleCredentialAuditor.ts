import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { safeOutboundRequest, type SafeOutboundResult } from './safeOutboundHttp.ts';

const GEMINI_MODELS_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const MAX_CANDIDATES = 5;
const MAX_KEY_LENGTH = 512;
const MAX_MODELS = 120;
const MAX_RESPONSE_BYTES = 512 * 1024;
const REQUEST_TIMEOUT_MS = 8_000;
const GCLOUD_TIMEOUT_MS = 12_000;

const HIGH_RISK_ROLES = new Set([
  'roles/owner',
  'roles/editor',
  'roles/run.admin',
  'roles/run.developer',
  'roles/iam.admin',
  'roles/iam.securityAdmin',
  'roles/iam.serviceAccountTokenCreator',
  'roles/iam.serviceAccountUser',
  'roles/resourcemanager.projectIamAdmin',
  'roles/serviceusage.serviceUsageAdmin',
  'roles/aiplatform.admin'
]);

export interface GoogleCredentialAuditInput {
  label: string;
  apiKey: string;
  projectId?: string;
  keyId?: string;
}

export interface GoogleCredentialAuditRequest {
  baseline?: GoogleCredentialAuditInput | null;
  candidates: GoogleCredentialAuditInput[];
}

export type GoogleModelProbeStatus =
  | 'REACHABLE'
  | 'REACHABLE_EMPTY_CATALOGUE'
  | 'INVALID_KEY'
  | 'ACCESS_DENIED'
  | 'API_DISABLED'
  | 'QUOTA_LIMITED'
  | 'TRANSPORT_BLOCKED'
  | 'NETWORK_ERROR'
  | 'MALFORMED_RESPONSE';

export type GoogleMetadataStatus =
  | 'INSPECTED'
  | 'NOT_REQUESTED'
  | 'GCLOUD_UNAVAILABLE'
  | 'GCLOUD_AUTH_REQUIRED'
  | 'NOT_FOUND'
  | 'PERMISSION_DENIED'
  | 'LOOKUP_FAILED';

export interface GoogleModelSummary {
  name: string;
  displayName: string;
  methods: string[];
}

export interface GoogleCredentialAuditRecord {
  label: string;
  fingerprint: string;
  modelProbe: {
    status: GoogleModelProbeStatus;
    httpStatus: number | null;
    message: string;
    models: GoogleModelSummary[];
    quotaSignals: Array<{
      quotaMetric: string | null;
      quotaId: string | null;
      model: string | null;
      description: string | null;
    }>;
    inferenceTested: false;
  };
  metadata: {
    status: GoogleMetadataStatus;
    keyType: 'AUTHORIZATION_KEY' | 'STANDARD_KEY' | 'UNKNOWN';
    serviceAccountEmail: string | null;
    apiTargets: string[];
    applicationRestrictionTypes: string[];
    apiRestrictionState: 'RESTRICTED' | 'NOT_REPORTED';
    applicationRestrictionState: 'RESTRICTED' | 'NOT_REPORTED';
    evidenceSource: string | null;
    message: string;
  };
  iam: {
    status: 'INSPECTED' | 'NOT_APPLICABLE' | 'NOT_AVAILABLE';
    projectRoles: Array<{ role: string; hasCondition: boolean }>;
    highRiskRoles: string[];
    scope: 'DIRECT_PROJECT_BINDINGS_ONLY' | 'NOT_CHECKED';
    message: string;
  };
  risk: {
    level: 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH' | 'UNKNOWN';
    classification: string;
    findings: string[];
  };
}

export interface GoogleCredentialAuditReport {
  generatedAt: string;
  baseline: GoogleCredentialAuditRecord | null;
  candidates: GoogleCredentialAuditRecord[];
  comparisons: Array<{
    label: string;
    modelCatalog: 'MATCH' | 'DIFFERENT' | 'BASELINE_UNAVAILABLE';
    additionalModels: string[];
    missingModels: string[];
    additionalProjectRoles: string[];
    keyTypeDifference: boolean | null;
  }>;
  summary: {
    candidatesTested: number;
    reachableGeminiCatalogues: number;
    authorizationKeysConfirmed: number;
    highRiskServiceAccounts: number;
    quotaLimited: number;
    metadataInspected: number;
  };
  boundaries: {
    inferenceRequestsMade: 0;
    cloudRunResourceOperationsMade: 0;
    iamMutationsMade: 0;
    containerLaunchesMade: 0;
    rawKeysPersisted: false;
    cloudRunKeyAuth: 'NOT_TESTED_UNSUPPORTED_BY_DOCUMENTED_AUTHORIZATION_KEY_APIS';
    notes: string[];
  };
}

export class GoogleCredentialAuditInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleCredentialAuditInputError';
  }
}

export type GoogleAuditRequest = typeof safeOutboundRequest;
export type GcloudRunner = (args: string[]) => string;

export interface GoogleCredentialAuditDependencies {
  request?: GoogleAuditRequest;
  runGcloud?: GcloudRunner;
}

interface NormalizedCredential {
  label: string;
  apiKey: string;
  projectId?: string;
  keyId?: string;
  fingerprint: string;
}

interface GcloudFailure {
  status: GoogleMetadataStatus;
  message: string;
}

type CachedProjectPolicy =
  | { policy: Record<string, any> }
  | { failure: GcloudFailure };

function defaultGcloudRunner(args: string[]): string {
  return execFileSync('gcloud', [...args, '--quiet'], {
    encoding: 'utf8',
    timeout: GCLOUD_TIMEOUT_MS,
    maxBuffer: 2 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
}

function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, any>
    : {};
}

function parseJson(text: string): Record<string, any> | null {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function cleanLabel(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 48);
  return cleaned || fallback;
}

function normalizeCredential(value: unknown, fallbackLabel: string): NormalizedCredential {
  const input = asRecord(value);
  const label = cleanLabel(input.label, fallbackLabel);
  if (typeof input.apiKey !== 'string') {
    throw new GoogleCredentialAuditInputError(label + ': API key is required.');
  }

  const apiKey = input.apiKey.trim();
  if (apiKey.length < 16 || apiKey.length > MAX_KEY_LENGTH || !/^[\x21-\x7e]+$/.test(apiKey)) {
    throw new GoogleCredentialAuditInputError(label + ': key must be 16–512 printable ASCII characters.');
  }

  let projectId: string | undefined;
  let keyId: string | undefined;
  const suppliedProject = typeof input.projectId === 'string' ? input.projectId.trim() : '';
  const suppliedKeyId = typeof input.keyId === 'string' ? input.keyId.trim() : '';

  if (Boolean(suppliedProject) !== Boolean(suppliedKeyId)) {
    throw new GoogleCredentialAuditInputError(label + ': provide both a Google Cloud project ID and API key resource ID for metadata inspection.');
  }
  if (suppliedProject || suppliedKeyId) {
    if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(suppliedProject)) {
      throw new GoogleCredentialAuditInputError(label + ': project ID format is invalid.');
    }
    if (!/^[A-Za-z0-9-]{8,80}$/.test(suppliedKeyId)) {
      throw new GoogleCredentialAuditInputError(label + ': API key resource ID format is invalid.');
    }
    projectId = suppliedProject;
    keyId = suppliedKeyId;
  }

  return {
    label,
    apiKey,
    projectId,
    keyId,
    fingerprint: createHash('sha256').update(apiKey, 'utf8').digest('hex').slice(0, 12)
  };
}

function errorObject(body: Record<string, any>): Record<string, any> {
  return asRecord(body.error);
}

function extractQuotaSignals(error: Record<string, any>): GoogleCredentialAuditRecord['modelProbe']['quotaSignals'] {
  const details = Array.isArray(error.details) ? error.details : [];
  const quotaFailure = details.find((detail: any) =>
    String(asRecord(detail)['@type'] || '').includes('QuotaFailure')
  );
  const violations = Array.isArray(asRecord(quotaFailure).violations)
    ? asRecord(quotaFailure).violations
    : [];

  return violations.slice(0, 6).map((item: any) => {
    const row = asRecord(item);
    const dimensions = asRecord(row.quotaDimensions);
    return {
      quotaMetric: typeof row.quotaMetric === 'string' ? row.quotaMetric.slice(0, 180) : null,
      quotaId: typeof row.quotaId === 'string' ? row.quotaId.slice(0, 180) : null,
      model: typeof dimensions.model === 'string' ? dimensions.model.slice(0, 120) : null,
      description: typeof row.description === 'string'
        ? row.description.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 240)
        : null
    };
  });
}

function classifyGeminiError(status: number, body: Record<string, any>): {
  status: GoogleModelProbeStatus;
  message: string;
  quotaSignals: GoogleCredentialAuditRecord['modelProbe']['quotaSignals'];
} {
  const error = errorObject(body);
  const rawMessage = typeof error.message === 'string' ? error.message : '';
  const message = rawMessage.toLowerCase();
  const quotaSignals = extractQuotaSignals(error);

  if (status === 429 || String(error.status || '').toUpperCase() === 'RESOURCE_EXHAUSTED') {
    return {
      status: 'QUOTA_LIMITED',
      message: 'Google accepted the credential but the models endpoint reported quota or rate limiting.',
      quotaSignals
    };
  }
  if (status === 401 || /api key not valid|invalid api key|api_key_invalid/.test(message)) {
    return {
      status: 'INVALID_KEY',
      message: 'Google rejected the credential as invalid or unauthenticated.',
      quotaSignals
    };
  }
  if (status === 403 && /has not been used|disabled|not enabled|enable it/.test(message)) {
    return {
      status: 'API_DISABLED',
      message: 'The Gemini API appears disabled or unavailable for this project.',
      quotaSignals
    };
  }
  if (status === 403 || status === 404) {
    return {
      status: 'ACCESS_DENIED',
      message: 'Google denied access to the models endpoint. Check key restrictions, project setup and API access.',
      quotaSignals
    };
  }
  return {
    status: 'NETWORK_ERROR',
    message: 'Google returned HTTP ' + (status || 'unknown') + ' for the models endpoint.',
    quotaSignals
  };
}

function summarizeModels(body: Record<string, any>): GoogleModelSummary[] {
  const models = Array.isArray(body.models) ? body.models : [];
  return models.slice(0, MAX_MODELS).flatMap((item: any) => {
    const row = asRecord(item);
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    if (!/^models\/[A-Za-z0-9._-]{1,160}$/.test(name)) return [];
    const methods = Array.isArray(row.supportedGenerationMethods)
      ? row.supportedGenerationMethods
        .filter((method: unknown): method is string =>
          typeof method === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(method)
        )
        .slice(0, 16)
      : [];
    return [{
      name,
      displayName: typeof row.displayName === 'string'
        ? row.displayName.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120)
        : name.replace(/^models\//, ''),
      methods
    }];
  });
}

async function probeGeminiModels(
  credential: NormalizedCredential,
  request: GoogleAuditRequest
): Promise<GoogleCredentialAuditRecord['modelProbe']> {
  const result: SafeOutboundResult = await request(GEMINI_MODELS_URL, {
    method: 'GET',
    headers: {
      'x-goog-api-key': credential.apiKey,
      accept: 'application/json'
    },
    timeoutMs: REQUEST_TIMEOUT_MS,
    maxResponseBytes: MAX_RESPONSE_BYTES
  });

  if (!result.ok) {
    return {
      status: 'TRANSPORT_BLOCKED',
      httpStatus: null,
      message: 'The fixed Google endpoint could not be reached through safe outbound transport (' + result.code + ').',
      models: [],
      quotaSignals: [],
      inferenceTested: false
    };
  }

  const response = result.response;
  const body = parseJson(response.body.toString('utf8'));
  if (response.status === 200) {
    if (!body || !Array.isArray(body.models)) {
      return {
        status: 'MALFORMED_RESPONSE',
        httpStatus: 200,
        message: 'Google returned HTTP 200 without a valid models catalogue.',
        models: [],
        quotaSignals: [],
        inferenceTested: false
      };
    }
    const models = summarizeModels(body);
    return {
      status: models.length > 0 ? 'REACHABLE' : 'REACHABLE_EMPTY_CATALOGUE',
      httpStatus: 200,
      message: models.length > 0
        ? 'Gemini models catalogue is reachable (' + models.length + ' entries returned).'
        : 'Gemini models endpoint is reachable but returned an empty catalogue.',
      models,
      quotaSignals: [],
      inferenceTested: false
    };
  }

  const classified = classifyGeminiError(response.status, body || {});
  return {
    status: classified.status,
    httpStatus: response.status,
    message: classified.message,
    models: [],
    quotaSignals: classified.quotaSignals,
    inferenceTested: false
  };
}

function classifyGcloudFailure(error: unknown): GcloudFailure {
  const value = asRecord(error);
  const code = String(value.code || '');
  const stderr = Buffer.isBuffer(value.stderr)
    ? value.stderr.toString('utf8')
    : String(value.stderr || '');
  const message = stderr.toLowerCase();

  if (code === 'ENOENT') {
    return {
      status: 'GCLOUD_UNAVAILABLE',
      message: 'Google Cloud CLI is not installed in this application runtime.'
    };
  }
  if (/not authenticated|no active account|run gcloud auth login|reauthenticate/.test(message)) {
    return {
      status: 'GCLOUD_AUTH_REQUIRED',
      message: 'Google Cloud CLI is present but has no active authenticated identity.'
    };
  }
  if (/permission denied|permission .* denied|does not have permission|forbidden/.test(message)) {
    return {
      status: 'PERMISSION_DENIED',
      message: 'The application runtime identity lacks permission to read this Google Cloud metadata.'
    };
  }
  if (/not found|was not found|could not find/.test(message)) {
    return {
      status: 'NOT_FOUND',
      message: 'The project or API key resource was not found for the supplied metadata identifiers.'
    };
  }
  return {
    status: 'LOOKUP_FAILED',
    message: 'Google Cloud metadata inspection failed; no raw command output was retained.'
  };
}

function parseMetadataRestrictions(metadata: Record<string, any>) {
  const restrictions = asRecord(metadata.restrictions);
  const apiTargets = Array.isArray(restrictions.apiTargets)
    ? restrictions.apiTargets
      .map((item: any) => String(asRecord(item).service || ''))
      .filter((service: string) => /^[a-z0-9.-]+\.googleapis\.com$/.test(service))
      .slice(0, 32)
    : [];
  const applicationRestrictionTypes = [
    'browserKeyRestrictions',
    'serverKeyRestrictions',
    'androidKeyRestrictions',
    'iosKeyRestrictions'
  ].filter(key => {
    const value = restrictions[key];
    return value && typeof value === 'object' && Object.keys(value).length > 0;
  });

  return {
    apiTargets,
    applicationRestrictionTypes,
    apiRestrictionState: apiTargets.length > 0 ? 'RESTRICTED' as const : 'NOT_REPORTED' as const,
    applicationRestrictionState: applicationRestrictionTypes.length > 0
      ? 'RESTRICTED' as const
      : 'NOT_REPORTED' as const
  };
}

function extractDirectProjectRoles(policy: Record<string, any>, serviceAccountEmail: string) {
  const member = 'serviceAccount:' + serviceAccountEmail;
  const bindings = Array.isArray(policy.bindings) ? policy.bindings : [];
  return bindings.flatMap((item: any) => {
    const row = asRecord(item);
    if (typeof row.role !== 'string' || !Array.isArray(row.members) || !row.members.includes(member)) {
      return [];
    }
    return [{
      role: row.role.slice(0, 180),
      hasCondition: Boolean(row.condition && typeof row.condition === 'object')
    }];
  }).slice(0, 100);
}

function makeRisk(
  keyType: 'AUTHORIZATION_KEY' | 'STANDARD_KEY' | 'UNKNOWN',
  apiRestrictionState: 'RESTRICTED' | 'NOT_REPORTED',
  applicationRestrictionState: 'RESTRICTED' | 'NOT_REPORTED',
  highRiskRoles: string[],
  metadataStatus: GoogleMetadataStatus,
  iamStatus: 'INSPECTED' | 'NOT_APPLICABLE' | 'NOT_AVAILABLE'
): GoogleCredentialAuditRecord['risk'] {
  const findings: string[] = [];
  if (metadataStatus !== 'INSPECTED') {
    findings.push('Google Cloud API-key metadata was not verified; key type, restrictions and service-account binding remain unknown.');
    return { level: 'UNKNOWN', classification: 'UNVERIFIED_CREDENTIAL', findings };
  }

  if (keyType === 'AUTHORIZATION_KEY') {
    findings.push('This is a bearer credential bound to a service account. Requests to supported APIs are processed as that service account.');
    findings.push('Google currently documents authorization-key support for Gemini API and Vertex AI API; this does not prove Cloud Run Admin API access.');
    if (highRiskRoles.length > 0) {
      findings.push('The bound service account has sensitive direct project-level role bindings that merit least-privilege review.');
      return { level: 'HIGH', classification: 'AUTHORIZATION_KEY_WITH_SENSITIVE_IAM_BINDINGS', findings };
    }
    if (iamStatus !== 'INSPECTED') {
      findings.push('The bound service account IAM policy could not be fully reviewed.');
    }
    if (apiRestrictionState !== 'RESTRICTED') {
      findings.push('No API-target restriction was returned by metadata; review the key restrictions in Google Cloud Console.');
      return { level: 'ELEVATED', classification: 'AUTHORIZATION_KEY_WITH_BROAD_OR_UNKNOWN_API_TARGETS', findings };
    }
    return {
      level: iamStatus === 'INSPECTED' ? 'MODERATE' : 'ELEVATED',
      classification: iamStatus === 'INSPECTED'
        ? 'AUTHORIZATION_KEY_WITH_API_TARGET_RESTRICTIONS'
        : 'AUTHORIZATION_KEY_WITH_INCOMPLETE_IAM_EVIDENCE',
      findings
    };
  }

  if (keyType === 'STANDARD_KEY') {
    findings.push('A standard API key identifies a project for quota and billing; it does not authenticate an IAM principal.');
    if (apiRestrictionState !== 'RESTRICTED' || applicationRestrictionState !== 'RESTRICTED') {
      findings.push('One or more API/application restriction classes were not reported; review the key restrictions before reuse.');
      return { level: 'MODERATE', classification: 'STANDARD_KEY_WITH_RESTRICTION_GAPS', findings };
    }
    return { level: 'LOW', classification: 'STANDARD_KEY_WITH_REPORTED_RESTRICTIONS', findings };
  }

  return {
    level: 'UNKNOWN',
    classification: 'UNKNOWN_CREDENTIAL_TYPE',
    findings: ['The API key type could not be established from Google Cloud metadata.']
  };
}

function inspectMetadata(
  credential: NormalizedCredential,
  runGcloud: GcloudRunner,
  policyCache: Map<string, CachedProjectPolicy>
): {
  metadata: GoogleCredentialAuditRecord['metadata'];
  iam: GoogleCredentialAuditRecord['iam'];
} {
  const blankMetadata: GoogleCredentialAuditRecord['metadata'] = {
    status: 'NOT_REQUESTED',
    keyType: 'UNKNOWN',
    serviceAccountEmail: null,
    apiTargets: [],
    applicationRestrictionTypes: [],
    apiRestrictionState: 'NOT_REPORTED',
    applicationRestrictionState: 'NOT_REPORTED',
    evidenceSource: null,
    message: 'Provide this key resource ID and its project ID to inspect API Keys metadata with the application runtime gcloud identity.'
  };
  const blankIam: GoogleCredentialAuditRecord['iam'] = {
    status: 'NOT_AVAILABLE',
    projectRoles: [],
    highRiskRoles: [],
    scope: 'NOT_CHECKED',
    message: 'IAM roles were not checked.'
  };

  if (!credential.projectId || !credential.keyId) {
    return { metadata: blankMetadata, iam: blankIam };
  }

  let keyMetadata: Record<string, any>;
  try {
    const raw = runGcloud([
      'services', 'api-keys', 'describe', credential.keyId,
      '--project=' + credential.projectId,
      '--format=json'
    ]);
    const parsed = parseJson(raw);
    if (!parsed) {
      return {
        metadata: {
          ...blankMetadata,
          status: 'LOOKUP_FAILED',
          message: 'Google Cloud CLI returned malformed key metadata.'
        },
        iam: blankIam
      };
    }
    keyMetadata = parsed;
  } catch (error) {
    const failure = classifyGcloudFailure(error);
    return {
      metadata: { ...blankMetadata, status: failure.status, message: failure.message },
      iam: blankIam
    };
  }

  const serviceAccountEmail = typeof keyMetadata.serviceAccountEmail === 'string' &&
    /^[^@\s]{1,128}@[^@\s]{1,128}\.iam\.gserviceaccount\.com$/.test(keyMetadata.serviceAccountEmail)
    ? keyMetadata.serviceAccountEmail
    : null;
  const restrictions = parseMetadataRestrictions(keyMetadata);
  const keyType = serviceAccountEmail ? 'AUTHORIZATION_KEY' : 'STANDARD_KEY';
  const inspectedMetadata: GoogleCredentialAuditRecord['metadata'] = {
    status: 'INSPECTED',
    keyType,
    serviceAccountEmail,
    ...restrictions,
    evidenceSource: 'gcloud services api-keys describe',
    message: keyType === 'AUTHORIZATION_KEY'
      ? 'Google Cloud metadata returned a bound service-account email.'
      : 'Google Cloud metadata did not return a bound service-account email.'
  };

  if (!serviceAccountEmail) {
    return {
      metadata: inspectedMetadata,
      iam: {
        status: 'NOT_APPLICABLE',
        projectRoles: [],
        highRiskRoles: [],
        scope: 'NOT_CHECKED',
        message: 'Standard API keys do not authenticate an IAM principal, so there is no bound service account to review.'
      }
    };
  }

  let cached = policyCache.get(credential.projectId);
  if (!cached) {
    try {
      const rawPolicy = runGcloud([
        'projects', 'get-iam-policy', credential.projectId,
        '--format=json'
      ]);
      const parsedPolicy = parseJson(rawPolicy);
      if (!parsedPolicy) {
        cached = {
          failure: {
            status: 'LOOKUP_FAILED',
            message: 'Google Cloud CLI returned malformed project IAM policy.'
          }
        };
      } else {
        cached = { policy: parsedPolicy };
      }
    } catch (error) {
      cached = { failure: classifyGcloudFailure(error) };
    }
    policyCache.set(credential.projectId, cached);
  }

  if ('failure' in cached) {
    return {
      metadata: inspectedMetadata,
      iam: {
        status: 'NOT_AVAILABLE',
        projectRoles: [],
        highRiskRoles: [],
        scope: 'NOT_CHECKED',
        message: cached.failure.message
      }
    };
  }

  const roles = extractDirectProjectRoles(cached.policy, serviceAccountEmail);
  const highRiskRoles = Array.from(new Set(
    roles.map(row => row.role).filter(role =>
      HIGH_RISK_ROLES.has(role)
    )
  ));

  return {
    metadata: inspectedMetadata,
    iam: {
      status: 'INSPECTED',
      projectRoles: roles,
      highRiskRoles,
      scope: 'DIRECT_PROJECT_BINDINGS_ONLY',
      message: 'Direct project-level IAM bindings were inspected. Inherited organization/folder roles and resource-level grants are outside this result.'
    }
  };
}

function uniqueModelNames(record: GoogleCredentialAuditRecord | null): Set<string> {
  return new Set(record ? record.modelProbe.models.map(model => model.name) : []);
}

function compareRecords(
  baseline: GoogleCredentialAuditRecord | null,
  candidates: GoogleCredentialAuditRecord[]
): GoogleCredentialAuditReport['comparisons'] {
  const baselineNames = uniqueModelNames(baseline);
  const baselineRoles = new Set(baseline ? baseline.iam.projectRoles.map(row => row.role) : []);

  return candidates.map(candidate => {
    const candidateNames = uniqueModelNames(candidate);
    const baselineAvailable = baseline?.modelProbe.status === 'REACHABLE' ||
      baseline?.modelProbe.status === 'REACHABLE_EMPTY_CATALOGUE';
    const candidateAvailable = candidate.modelProbe.status === 'REACHABLE' ||
      candidate.modelProbe.status === 'REACHABLE_EMPTY_CATALOGUE';
    const additionalModels = baselineAvailable && candidateAvailable
      ? Array.from(candidateNames).filter(name => !baselineNames.has(name)).sort()
      : [];
    const missingModels = baselineAvailable && candidateAvailable
      ? Array.from(baselineNames).filter(name => !candidateNames.has(name)).sort()
      : [];
    const baselineIamInspected = Boolean(
      baseline &&
      baseline.metadata.status === 'INSPECTED' &&
      baseline.iam.status === 'INSPECTED'
    );
    const additionalProjectRoles = baselineIamInspected
      ? Array.from(new Set(candidate.iam.projectRoles.map(row => row.role)))
        .filter(role => !baselineRoles.has(role))
        .sort()
      : [];

    return {
      label: candidate.label,
      modelCatalog: !baselineAvailable || !candidateAvailable
        ? 'BASELINE_UNAVAILABLE'
        : additionalModels.length === 0 && missingModels.length === 0
          ? 'MATCH'
          : 'DIFFERENT',
      additionalModels,
      missingModels,
      additionalProjectRoles,
      keyTypeDifference: baseline && baseline.metadata.status === 'INSPECTED' &&
        candidate.metadata.status === 'INSPECTED'
        ? baseline.metadata.keyType !== candidate.metadata.keyType
        : null
    };
  });
}

export async function auditGoogleCredentialBatch(
  rawInput: unknown,
  dependencies: GoogleCredentialAuditDependencies = {}
): Promise<GoogleCredentialAuditReport> {
  const request = dependencies.request || safeOutboundRequest;
  const runGcloud = dependencies.runGcloud || defaultGcloudRunner;
  const body = asRecord(rawInput);
  if (!Array.isArray(body.candidates) || body.candidates.length < 1 || body.candidates.length > MAX_CANDIDATES) {
    throw new GoogleCredentialAuditInputError('Provide between 1 and 5 candidate keys.');
  }

  const baseline = body.baseline === null || body.baseline === undefined
    ? null
    : normalizeCredential(body.baseline, 'Standard Gemini control');
  const candidates = body.candidates.map((item: unknown, index: number) =>
    normalizeCredential(item, 'Special key ' + (index + 1))
  );

  const all = baseline ? [baseline, ...candidates] : candidates;
  const fingerprints = new Set<string>();
  for (const credential of all) {
    if (fingerprints.has(credential.fingerprint)) {
      throw new GoogleCredentialAuditInputError(credential.label + ': duplicate key supplied; each comparison slot must use a distinct credential.');
    }
    fingerprints.add(credential.fingerprint);
  }

  const policyCache = new Map<string, CachedProjectPolicy>();
  const inspectOne = async (credential: NormalizedCredential): Promise<GoogleCredentialAuditRecord> => {
    const [modelProbe, evidence] = await Promise.all([
      probeGeminiModels(credential, request),
      Promise.resolve(inspectMetadata(credential, runGcloud, policyCache))
    ]);
    const risk = makeRisk(
      evidence.metadata.keyType,
      evidence.metadata.apiRestrictionState,
      evidence.metadata.applicationRestrictionState,
      evidence.iam.highRiskRoles,
      evidence.metadata.status,
      evidence.iam.status
    );
    return {
      label: credential.label,
      fingerprint: credential.fingerprint,
      modelProbe,
      metadata: evidence.metadata,
      iam: evidence.iam,
      risk
    };
  };

  const baselineResult = baseline ? await inspectOne(baseline) : null;
  const candidateResults: GoogleCredentialAuditRecord[] = [];
  for (const candidate of candidates) {
    candidateResults.push(await inspectOne(candidate));
  }

  const allResults = baselineResult ? [baselineResult, ...candidateResults] : candidateResults;
  return {
    generatedAt: new Date().toISOString(),
    baseline: baselineResult,
    candidates: candidateResults,
    comparisons: compareRecords(baselineResult, candidateResults),
    summary: {
      candidatesTested: candidateResults.length,
      reachableGeminiCatalogues: allResults.filter(record =>
        record.modelProbe.status === 'REACHABLE' ||
        record.modelProbe.status === 'REACHABLE_EMPTY_CATALOGUE'
      ).length,
      authorizationKeysConfirmed: allResults.filter(record =>
        record.metadata.status === 'INSPECTED' &&
        record.metadata.keyType === 'AUTHORIZATION_KEY'
      ).length,
      highRiskServiceAccounts: allResults.filter(record => record.risk.level === 'HIGH').length,
      quotaLimited: allResults.filter(record => record.modelProbe.status === 'QUOTA_LIMITED').length,
      metadataInspected: allResults.filter(record => record.metadata.status === 'INSPECTED').length
    },
    boundaries: {
      inferenceRequestsMade: 0,
      cloudRunResourceOperationsMade: 0,
      iamMutationsMade: 0,
      containerLaunchesMade: 0,
      rawKeysPersisted: false,
      cloudRunKeyAuth: 'NOT_TESTED_UNSUPPORTED_BY_DOCUMENTED_AUTHORIZATION_KEY_APIS',
      notes: [
        'The only key-authenticated request is GET /v1beta/models on the fixed Gemini API endpoint.',
        'Model catalogue visibility does not prove paid-tier entitlement, inference success, or a specific RPM/TPM/RPD quota.',
        'No generateContent request is made; no inference tokens or model charges are intentionally consumed.',
        'Optional API-key metadata and project IAM reads use this application runtime gcloud identity, not the candidate API key.',
        'IAM evidence includes direct project-level bindings only; inherited organization/folder grants and resource-level policies are not evaluated.',
        'Google documents authorization-key support for Gemini API and Vertex AI API. Cloud Run resource creation is not probed with API keys.',
        'The auditor does not rotate, create, delete, pool or reuse credentials to evade rate limits.'
      ]
    }
  };
}
