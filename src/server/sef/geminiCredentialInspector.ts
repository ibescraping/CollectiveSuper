import crypto from 'crypto';
import express from 'express';
import { GoogleGenAI } from '@google/genai';
import { AuthenticatedRequest, requireOperatorAuth } from './auth.ts';
import {
  getConfiguredServerGeminiKey,
  getServerGeminiClient,
  invokeSharedGeminiGenerate
} from './providers.ts';

export const GEMINI_CARBON_MODEL_ID = 'gemini-4-carbon';
export const GEMINI_CARBON_EXPECTED_MARKER = 'CARBON_READY';
export const GEMINI_CREDENTIAL_CANDIDATE_LIMIT = 5;

const INSPECT_TIMEOUT_MS = 12_000;
const PAID_PROBE_TIMEOUT_MS = 18_000;
const MAX_CREDENTIAL_LENGTH = 512;
const REQUEST_WINDOW_MS = 60_000;
const requestWindows = new Map<string, { inspect: number[]; paidProbe: number[] }>();

export type GeminiCredentialInspectorState =
  | 'SYSTEM_KEY_MISSING'
  | 'INVALID_INPUT'
  | 'INVALID_CREDENTIAL'
  | 'MODEL_DISCOVERED'
  | 'MODEL_NOT_DISCOVERED'
  | 'FREE_TIER_QUOTA'
  | 'PAID_QUOTA_EXHAUSTED'
  | 'RATE_LIMITED'
  | 'BILLING_BLOCKED'
  | 'MODEL_RESTRICTED'
  | 'PROVIDER_UNAVAILABLE'
  | 'INFERENCE_FAILED'
  | 'MODEL_VERSION_MISMATCH'
  | 'PAID_MODEL_SUCCESS'
  | 'DUPLICATE_CREDENTIAL'
  | 'CREDENTIAL_CHANGED';

export type GeminiCredentialInspectorSource = 'system' | 'candidate';

export interface GeminiCredentialModelMetadata {
  name: string;
  displayName: string | null;
  inputTokenLimit: number | null;
  outputTokenLimit: number | null;
  supportsGenerateContent: boolean | null;
}

export interface GeminiCredentialInspectionResult {
  id: string;
  source: GeminiCredentialInspectorSource;
  label: string;
  fingerprint: string | null;
  state: GeminiCredentialInspectorState;
  message: string;
  checkedAt: string;
  model: GeminiCredentialModelMetadata | null;
  duplicateOf?: string;
}

export interface GeminiCarbonPaidProbeResult {
  id: string;
  source: GeminiCredentialInspectorSource;
  state: GeminiCredentialInspectorState;
  message: string;
  modelId: string;
  fingerprint: string | null;
  billableInferenceAttempted: boolean;
  markerMatched: boolean;
  modelVersionMatches: boolean;
  modelVersion: string | null;
  responseId: string | null;
  finishReason: string | null;
  usage: {
    promptTokens: number | null;
    candidateTokens: number | null;
    totalTokens: number | null;
    thinkingTokens: number | null;
  } | null;
  checkedAt: string;
}

export interface CredentialFailureClassification {
  state: GeminiCredentialInspectorState;
  message: string;
  httpStatus: number | null;
}

function safeNumber(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function errorSignals(error: any): { status: number | null; text: string } {
  const responseBody =
    error?.response?.body ??
    error?.response?.data ??
    error?.error?.details ??
    error?.details ??
    null;
  let bodyText = '';
  try {
    bodyText = responseBody === null ? '' : JSON.stringify(responseBody);
  } catch {
    bodyText = '';
  }
  const sourceText = [
    typeof error === 'string' ? error : error?.message,
    error?.status,
    error?.code,
    error?.error?.message,
    error?.error?.status,
    bodyText
  ].filter(value => value !== undefined && value !== null).join(' ');
  const explicitStatus = Number(
    typeof error === 'string'
      ? NaN
      : error?.status ??
        error?.response?.status ??
        error?.error?.code ??
        (typeof error?.code === 'number' ? error.code : NaN)
  );
  const messageStatus = sourceText.match(/\bHTTP\s+(\d{3})\b/i);
  const status = Number.isFinite(explicitStatus) && explicitStatus > 0
    ? explicitStatus
    : messageStatus
      ? Number(messageStatus[1])
      : null;
  return { status, text: sourceText.toLowerCase() };
}

export function classifyGeminiCredentialError(error: any): CredentialFailureClassification {
  const { status, text } = errorSignals(error);

  if (status === 401 || /unauthenticated|unauthorized|invalid api key|api key not valid|api_key_invalid/.test(text)) {
    return {
      state: 'INVALID_CREDENTIAL',
      httpStatus: status,
      message: 'Google rejected this credential. A newly created authorization key may need up to one minute to activate; retry once after that interval.'
    };
  }

  if (status === 403 || /permission[_ ]denied|forbidden|access[_ ]denied/.test(text)) {
    const billingDenied = /billing|payment|prepay|spend|credit balance|billing account/.test(text);
    return {
      state: billingDenied ? 'BILLING_BLOCKED' : 'MODEL_RESTRICTED',
      httpStatus: status,
      message: billingDenied
        ? 'Google denied this request because billing or payment access is blocked for the project.'
        : 'The credential reached Google, but Google denied access to this model or API operation.'
    };
  }

  if (status === 404 || /model.*not found|not_found|unknown model/.test(text)) {
    return {
      state: 'MODEL_NOT_DISCOVERED',
      httpStatus: status,
      message: 'Google did not expose Gemini 4 Carbon to this credential.'
    };
  }

  if (status === 429 || /resource_exhausted|too many requests|quota exceeded/.test(text)) {
    const freeTier = /free[ _-]?tier|free_tier_|free tier quota/.test(text);
    const paidQuotaOrBilling = /paid[ _-]?tier|billing|spend|prepay|pre-paid|payment|budget|credit balance|per[_ -]?day|daily quota/.test(text);
    if (freeTier) {
      return {
        state: 'FREE_TIER_QUOTA',
        httpStatus: status,
        message: 'Google reported a Free Tier quota limit. This result does not establish paid-tier inference access.'
      };
    }
    if (paidQuotaOrBilling) {
      return {
        state: 'PAID_QUOTA_EXHAUSTED',
        httpStatus: status,
        message: 'Google reported a paid quota, spend-cap, prepaid-balance, or daily project limit. Review the project billing and rate-limit settings.'
      };
    }
    return {
      state: 'RATE_LIMITED',
      httpStatus: status,
      message: 'Google rate-limited this credential. Retry after the provider cooldown rather than treating this as proof of paid access.'
    };
  }

  if (status === 502 || status === 503 || status === 504 || /service unavailable|temporarily unavailable|high demand|overloaded/.test(text)) {
    return {
      state: 'PROVIDER_UNAVAILABLE',
      httpStatus: status,
      message: 'Google reported a temporary service or capacity problem. The credential entitlement remains undetermined.'
    };
  }

  if (status === 400 && /unsupported|not supported|not enabled|model.*access/.test(text)) {
    return {
      state: 'MODEL_RESTRICTED',
      httpStatus: status,
      message: 'Google rejected the model operation for this credential. Check model availability and project permissions.'
    };
  }

  return {
    state: 'INFERENCE_FAILED',
    httpStatus: status,
    message: 'Google returned an error that the inspector could not classify safely. The raw provider response was withheld.'
  };
}

export function fingerprintGeminiCredential(credential: string): string {
  return crypto.createHash('sha256').update(credential, 'utf8').digest('hex').slice(0, 16);
}

export function evaluateCarbonProbeResponse(response: any): {
  state: GeminiCredentialInspectorState;
  message: string;
  markerMatched: boolean;
  modelVersionMatches: boolean;
  modelVersion: string | null;
  finishReason: string | null;
  responseId: string | null;
  usage: GeminiCarbonPaidProbeResult['usage'];
} {
  const generatedText = String(response?.text ?? '').trim();
  const modelVersion = typeof response?.modelVersion === 'string' ? response.modelVersion : null;
  const finishReasonValue = response?.candidates?.[0]?.finishReason;
  const finishReason = typeof finishReasonValue === 'string' ? finishReasonValue : null;
  const markerMatched = generatedText === GEMINI_CARBON_EXPECTED_MARKER;
  const modelVersionMatches = Boolean(
    modelVersion && modelVersion.toLowerCase().startsWith(GEMINI_CARBON_MODEL_ID)
  );
  const usageMetadata = response?.usageMetadata;
  const usage = usageMetadata
    ? {
        promptTokens: safeNumber(usageMetadata.promptTokenCount),
        candidateTokens: safeNumber(usageMetadata.candidatesTokenCount),
        totalTokens: safeNumber(usageMetadata.totalTokenCount),
        thinkingTokens: safeNumber(usageMetadata.thoughtsTokenCount)
      }
    : null;
  const responseId = typeof response?.responseId === 'string'
    ? response.responseId.slice(0, 160)
    : null;

  if (!modelVersionMatches) {
    return {
      state: 'MODEL_VERSION_MISMATCH',
      message: 'Generation returned without a verifiable Gemini 4 Carbon modelVersion. Paid-model access is not confirmed.',
      markerMatched,
      modelVersionMatches,
      modelVersion,
      finishReason,
      responseId,
      usage
    };
  }

  if (!markerMatched || (finishReason !== 'STOP' && finishReason !== 'MAX_TOKENS')) {
    return {
      state: 'INFERENCE_FAILED',
      message: 'A Carbon response was received, but the exact success marker and completed response checks did not both pass.',
      markerMatched,
      modelVersionMatches,
      modelVersion,
      finishReason,
      responseId,
      usage
    };
  }

  return {
    state: 'PAID_MODEL_SUCCESS',
    message: 'Verified: Gemini 4 Carbon generated the exact success marker and returned a Carbon modelVersion.',
    markerMatched,
    modelVersionMatches,
    modelVersion,
    finishReason,
    responseId,
    usage
  };
}

function createTransientGeminiClient(credential: string, timeoutMs: number = INSPECT_TIMEOUT_MS): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: credential,
    httpOptions: {
      timeout: timeoutMs,
      retryOptions: { attempts: 1 },
      headers: { 'User-Agent': 'aistudio-build' }
    }
  });
}

function modelMetadata(model: any): GeminiCredentialModelMetadata {
  const actions = Array.isArray(model?.supportedActions) ? model.supportedActions : null;
  return {
    name: typeof model?.name === 'string' ? model.name : GEMINI_CARBON_MODEL_ID,
    displayName: typeof model?.displayName === 'string' ? model.displayName : null,
    inputTokenLimit: safeNumber(model?.inputTokenLimit),
    outputTokenLimit: safeNumber(model?.outputTokenLimit),
    supportsGenerateContent: actions ? actions.includes('generateContent') : null
  };
}

async function inspectOneCredential(params: {
  id: string;
  source: GeminiCredentialInspectorSource;
  label: string;
  credential: string;
  fingerprint: string;
  client?: GoogleGenAI;
}): Promise<GeminiCredentialInspectionResult> {
  const checkedAt = new Date().toISOString();
  const ai = params.client || createTransientGeminiClient(params.credential);
  try {
    const model = await ai.models.get({ model: GEMINI_CARBON_MODEL_ID });
    const metadata = modelMetadata(model);
    if (metadata.supportsGenerateContent === false) {
      return {
        id: params.id,
        source: params.source,
        label: params.label,
        fingerprint: params.fingerprint,
        state: 'MODEL_RESTRICTED',
        message: 'Carbon metadata was returned, but the model did not advertise generateContent support for this credential.',
        checkedAt,
        model: metadata
      };
    }
    return {
      id: params.id,
      source: params.source,
      label: params.label,
      fingerprint: params.fingerprint,
      state: 'MODEL_DISCOVERED',
      message: 'Carbon model metadata is accessible. Paid inference access remains unverified until the separate billable probe succeeds.',
      checkedAt,
      model: metadata
    };
  } catch (error: any) {
    const failure = classifyGeminiCredentialError(error);
    return {
      id: params.id,
      source: params.source,
      label: params.label,
      fingerprint: params.fingerprint,
      state: failure.state,
      message: failure.message,
      checkedAt,
      model: null
    };
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(items.length, Math.max(1, concurrency));
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await worker(items[index]);
    }
  }));
  return results;
}

let inspectorOperationInFlight = false;

async function withInspectorLock<T>(operation: () => Promise<T>): Promise<T> {
  if (inspectorOperationInFlight) {
    const error: any = new Error('Credential inspector is already processing another request.');
    error.code = 'INSPECTOR_BUSY';
    throw error;
  }
  inspectorOperationInFlight = true;
  try {
    return await operation();
  } finally {
    inspectorOperationInFlight = false;
  }
}

export function consumeGeminiCredentialInspectorBudget(
  actorId: string,
  operation: 'inspect' | 'paid-probe'
): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const key = String(actorId || 'unknown').slice(0, 160);
  const window = requestWindows.get(key) || { inspect: [], paidProbe: [] };
  window.inspect = window.inspect.filter(timestamp => now - timestamp < REQUEST_WINDOW_MS);
  window.paidProbe = window.paidProbe.filter(timestamp => now - timestamp < REQUEST_WINDOW_MS);

  const events = operation === 'inspect' ? window.inspect : window.paidProbe;
  const limit = operation === 'inspect' ? 5 : 2;
  if (events.length >= limit) {
    const retryAfterMs = Math.max(1000, REQUEST_WINDOW_MS - (now - events[0]));
    requestWindows.set(key, window);
    return { allowed: false, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) };
  }

  events.push(now);
  requestWindows.set(key, window);
  if (requestWindows.size > 512) {
    const oldestKey = requestWindows.keys().next().value;
    if (oldestKey) requestWindows.delete(oldestKey);
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export async function inspectGeminiCredentials(
  candidateValues: unknown[]
): Promise<{
  modelId: string;
  metadataOnly: true;
  paidInferenceRequiresConfirmation: true;
  results: GeminiCredentialInspectionResult[];
}> {
  if (!Array.isArray(candidateValues) || candidateValues.length > GEMINI_CREDENTIAL_CANDIDATE_LIMIT) {
    throw new Error('INVALID_CANDIDATE_COUNT');
  }

  return withInspectorLock(async () => {
    const systemKey = getConfiguredServerGeminiKey();
    const systemFingerprint = systemKey ? fingerprintGeminiCredential(systemKey) : null;
    const systemClient = systemKey ? getServerGeminiClient({ timeoutMs: INSPECT_TIMEOUT_MS, retryAttempts: 1 }) : null;
    const systemResult: GeminiCredentialInspectionResult = !systemKey || !systemClient
      ? {
          id: 'system',
          source: 'system',
          label: 'Existing server credential',
          fingerprint: null,
          state: 'SYSTEM_KEY_MISSING',
          message: 'The existing server-side GEMINI_API_KEY route is not configured in this runtime.',
          checkedAt: new Date().toISOString(),
          model: null
        }
      : await inspectOneCredential({
          id: 'system',
          source: 'system',
          label: 'Existing server credential',
          credential: systemKey,
          fingerprint: systemFingerprint!,
          client: systemClient
        });

    const seenFingerprints = new Map<string, string>();
    if (systemFingerprint) seenFingerprints.set(systemFingerprint, 'system');

    const prepared = candidateValues.map((value, index) => {
      // Candidate identity is positional and server-owned; caller IDs must not collide.
      const id = `candidate-${index + 1}`;
      const raw = typeof value === 'string'
        ? value
        : value && typeof value === 'object' && typeof (value as any).key === 'string'
          ? (value as any).key
          : '';
      const candidateNumber = Number(id.split('-')[1]);
      const credential = raw.trim();
      if (credential.length < 16 || credential.length > MAX_CREDENTIAL_LENGTH) {
        return {
          id,
          result: {
            id,
            source: 'candidate' as const,
            label: `Candidate ${candidateNumber}`,
            fingerprint: null,
            state: 'INVALID_INPUT' as const,
            message: 'The candidate must contain between 16 and 512 characters.',
            checkedAt: new Date().toISOString(),
            model: null
          }
        };
      }
      const fingerprint = fingerprintGeminiCredential(credential);
      const duplicateOf = seenFingerprints.get(fingerprint);
      if (duplicateOf) {
        return {
          id,
          result: {
            id,
            source: 'candidate' as const,
            label: `Candidate ${candidateNumber}`,
            fingerprint,
            state: 'DUPLICATE_CREDENTIAL' as const,
            message: `This credential matches ${duplicateOf}; the duplicate was skipped.`,
            checkedAt: new Date().toISOString(),
            model: null,
            duplicateOf
          }
        };
      }
      seenFingerprints.set(fingerprint, id);
      return {
        id,
        credential,
        fingerprint,
        result: null
      };
    });

    const activeCandidates = prepared.filter(
      (entry): entry is { id: string; credential: string; fingerprint: string; result: null } =>
        Boolean((entry as any).credential)
    );
    const checkedCandidates = await mapWithConcurrency(activeCandidates, 2, async candidate => {
      return inspectOneCredential({
        id: candidate.id,
        source: 'candidate',
        label: `Candidate ${Number(candidate.id.split('-')[1])}`,
        credential: candidate.credential,
        fingerprint: candidate.fingerprint
      });
    });
    const resultById = new Map(checkedCandidates.map(result => [result.id, result]));
    const candidateResults = prepared.map(entry =>
      (entry as any).result || resultById.get(entry.id)!
    );

    return {
      modelId: GEMINI_CARBON_MODEL_ID,
      metadataOnly: true,
      paidInferenceRequiresConfirmation: true,
      results: [systemResult, ...candidateResults]
    };
  });
}

export async function runGeminiCarbonPaidProbe(params: {
  source: GeminiCredentialInspectorSource;
  candidateKey?: string;
  expectedFingerprint: string;
  confirmBillable: boolean;
}): Promise<GeminiCarbonPaidProbeResult> {
  return withInspectorLock(async () => {
    const checkedAt = new Date().toISOString();
    if (params.confirmBillable !== true) {
      throw new Error('BILLABLE_CONFIRMATION_REQUIRED');
    }

    const resultId = `carbon-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const systemKey = getConfiguredServerGeminiKey();
    const credential = params.source === 'system'
      ? systemKey
      : typeof params.candidateKey === 'string'
        ? params.candidateKey.trim()
        : '';
    if (credential && (credential.length < 16 || credential.length > MAX_CREDENTIAL_LENGTH)) {
      return {
        id: resultId,
        source: params.source,
        state: 'INVALID_INPUT',
        message: 'The credential must contain between 16 and 512 characters.',
        modelId: GEMINI_CARBON_MODEL_ID,
        fingerprint: null,
        billableInferenceAttempted: false,
        markerMatched: false,
        modelVersionMatches: false,
        modelVersion: null,
        responseId: null,
        finishReason: null,
        usage: null,
        checkedAt
      };
    }
    const fingerprint = credential ? fingerprintGeminiCredential(credential) : null;
    if (!credential) {
      return {
        id: resultId,
        source: params.source,
        state: params.source === 'system' ? 'SYSTEM_KEY_MISSING' : 'INVALID_INPUT',
        message: params.source === 'system'
          ? 'The existing server-side Gemini credential is not configured.'
          : 'A candidate credential is required for this probe.',
        modelId: GEMINI_CARBON_MODEL_ID,
        fingerprint: null,
        billableInferenceAttempted: false,
        markerMatched: false,
        modelVersionMatches: false,
        modelVersion: null,
        responseId: null,
        finishReason: null,
        usage: null,
        checkedAt
      };
    }

    if (!params.expectedFingerprint || fingerprint !== params.expectedFingerprint) {
      return {
        id: resultId,
        source: params.source,
        state: 'CREDENTIAL_CHANGED',
        message: 'The credential differs from the one previously inspected. Re-run metadata inspection before authorizing a paid request.',
        modelId: GEMINI_CARBON_MODEL_ID,
        fingerprint,
        billableInferenceAttempted: false,
        markerMatched: false,
        modelVersionMatches: false,
        modelVersion: null,
        responseId: null,
        finishReason: null,
        usage: null,
        checkedAt
      };
    }

    try {
      let response: any;
      let billableInferenceAttempted = false;

      if (params.source === 'system') {
        const gatewayResult = await invokeSharedGeminiGenerate({
          agentId: 'chief-engineer',
          modelId: GEMINI_CARBON_MODEL_ID,
          contents: 'Return exactly CARBON_READY and nothing else.',
          config: {
            candidateCount: 1,
            maxOutputTokens: 8
          },
          maxRetriesPerModel: 1,
          allowFallback: false,
          timeoutMs: PAID_PROBE_TIMEOUT_MS,
          retryAttempts: 1
        });

        if (!gatewayResult.ok) {
          const failure = gatewayResult.code === 'CONCURRENCY_LIMIT'
            ? {
                state: 'RATE_LIMITED' as const,
                message: 'The shared Gemini gateway is at capacity. No Google inference request was sent.'
              }
            : gatewayResult.code === 'GEMINI_KEY_MISSING'
              ? {
                  state: 'SYSTEM_KEY_MISSING' as const,
                  message: 'The existing server-side Gemini credential is unavailable in this runtime.'
                }
              : classifyGeminiCredentialError(gatewayResult.error);

          billableInferenceAttempted =
            gatewayResult.code !== 'CONCURRENCY_LIMIT' &&
            gatewayResult.code !== 'GEMINI_KEY_MISSING';

          return {
            id: resultId,
            source: params.source,
            state: failure.state,
            message: failure.message,
            modelId: GEMINI_CARBON_MODEL_ID,
            fingerprint,
            billableInferenceAttempted,
            markerMatched: false,
            modelVersionMatches: false,
            modelVersion: null,
            responseId: null,
            finishReason: null,
            usage: null,
            checkedAt
          };
        }

        billableInferenceAttempted = true;
        response = gatewayResult.response;
      } else {
        const candidateClient = createTransientGeminiClient(credential, PAID_PROBE_TIMEOUT_MS);
        billableInferenceAttempted = true;
        response = await candidateClient.models.generateContent({
          model: GEMINI_CARBON_MODEL_ID,
          contents: 'Return exactly CARBON_READY and nothing else.',
          config: {
            candidateCount: 1,
            maxOutputTokens: 8
          }
        });
      }

      const verification = evaluateCarbonProbeResponse(response);
      return {
        id: resultId,
        source: params.source,
        state: verification.state,
        message: verification.message,
        modelId: GEMINI_CARBON_MODEL_ID,
        fingerprint,
        billableInferenceAttempted,
        markerMatched: verification.markerMatched,
        modelVersionMatches: verification.modelVersionMatches,
        modelVersion: verification.modelVersion,
        responseId: verification.responseId,
        finishReason: verification.finishReason,
        usage: verification.usage,
        checkedAt
      };
    } catch (error: any) {
      const failure = classifyGeminiCredentialError(error);
      return {
        id: resultId,
        source: params.source,
        state: failure.state,
        message: failure.message,
        modelId: GEMINI_CARBON_MODEL_ID,
        fingerprint,
        billableInferenceAttempted: true,
        markerMatched: false,
        modelVersionMatches: false,
        modelVersion: null,
        responseId: null,
        finishReason: null,
        usage: null,
        checkedAt
      };
    }
  });
}

function setNoStore(res: express.Response): void {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
}

export function requireGeminiCredentialInspectorJson(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  setNoStore(res);
  if (!req.is('application/json')) {
    res.status(415).json({ error: 'Credential inspector endpoints accept application/json requests only.' });
    return;
  }
  next();
}

export function createGeminiCredentialInspectorRouter(): express.Router {
  const router = express.Router();

  // Apply no-store before authentication so even rejected requests cannot be cached.
  router.use((_req, res, next) => {
    setNoStore(res);
    next();
  });

  router.post('/inspect', requireOperatorAuth, async (req: AuthenticatedRequest, res: express.Response) => {
    const candidates = Array.isArray(req.body?.candidates) ? req.body.candidates : [];
    if (candidates.length > GEMINI_CREDENTIAL_CANDIDATE_LIMIT) {
      return res.status(400).json({ error: 'A maximum of five candidate credentials may be inspected per request.' });
    }
    const actorId = req.authPrincipal?.principalId || req.ip || 'operator';
    const budget = consumeGeminiCredentialInspectorBudget(actorId, 'inspect');
    if (!budget.allowed) {
      res.setHeader('Retry-After', String(budget.retryAfterSeconds));
      return res.status(429).json({ error: `Inspection rate limit reached. Retry in ${budget.retryAfterSeconds} seconds.` });
    }
    try {
      const report = await inspectGeminiCredentials(candidates);
      return res.json(report);
    } catch (error: any) {
      if (error?.code === 'INSPECTOR_BUSY') {
        return res.status(409).json({ error: 'The credential inspector is busy with another request.' });
      }
      if (String(error?.message || '') === 'INVALID_CANDIDATE_COUNT') {
        return res.status(400).json({ error: 'Invalid candidate credential count.' });
      }
      return res.status(500).json({ error: 'Credential inspection failed. Sensitive input was discarded.' });
    }
  });

  router.post('/paid-probe', requireOperatorAuth, async (req: AuthenticatedRequest, res: express.Response) => {
    const body = req.body || {};
    if (body.confirmBillable !== true) {
      return res.status(400).json({ error: 'Explicit confirmation is required before a potentially billable Carbon inference request.' });
    }
    if (body.source !== 'system' && body.source !== 'candidate') {
      return res.status(400).json({ error: 'Credential source must be system or candidate.' });
    }
    if (typeof body.expectedFingerprint !== 'string' || !/^[a-f0-9]{16}$/i.test(body.expectedFingerprint)) {
      return res.status(400).json({ error: 'A valid inspection fingerprint is required.' });
    }
    if (body.source === 'candidate' && typeof body.candidateKey !== 'string') {
      return res.status(400).json({ error: 'A candidate credential is required.' });
    }
    const actorId = req.authPrincipal?.principalId || req.ip || 'operator';
    const budget = consumeGeminiCredentialInspectorBudget(actorId, 'paid-probe');
    if (!budget.allowed) {
      res.setHeader('Retry-After', String(budget.retryAfterSeconds));
      return res.status(429).json({ error: `Paid probe rate limit reached. Retry in ${budget.retryAfterSeconds} seconds.` });
    }
    try {
      const result = await runGeminiCarbonPaidProbe({
        source: body.source,
        candidateKey: body.candidateKey,
        expectedFingerprint: body.expectedFingerprint,
        confirmBillable: body.confirmBillable
      });
      if (result.state === 'CREDENTIAL_CHANGED') {
        return res.status(409).json({ result });
      }
      return res.json({ result });
    } catch (error: any) {
      if (error?.code === 'INSPECTOR_BUSY') {
        return res.status(409).json({ error: 'The credential inspector is busy with another request.' });
      }
      return res.status(500).json({ error: 'Paid probe failed before a result could be produced.' });
    }
  });

  return router;
}
