import express from 'express';
import {
  createBenchmark,
  getBenchmark,
  listBenchmarks,
  updateBenchmarkStatus,
  createBaseline,
  freezeBaseline,
  getBaseline,
  listBaselines,
  evaluateCandidate,
  getEvaluation,
  listEvaluations,
  replayEvaluation,
  proposeBenchmark,
  generateProposalsFromRuntimeEvidence,
  decideProposal,
  listProposals,
  BenchmarkTargetType,
  BenchmarkStatus
} from './evaluationIntegrityService.ts';
import { verifyOperatorBearerHeader } from './auth.ts';

export function createEvaluationIntegrityRouter(): express.Router {
  const router = express.Router();

  const getPrincipal = (req: express.Request) => {
    const authHeader = req.headers.authorization;
    return verifyOperatorBearerHeader(authHeader);
  };

  // Create Benchmark
  router.post('/benchmarks', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) {
      return res.status(401).json({ ok: false, error: 'Authorization required' });
    }
    try {
      const body = req.body || {};
      if (!body.benchmarkName || !body.purpose || !body.targetType) {
        return res.status(400).json({ ok: false, error: 'benchmarkName, purpose, and targetType are required' });
      }
      const bm = createBenchmark({
        benchmarkName: body.benchmarkName,
        purpose: body.purpose,
        targetType: body.targetType as BenchmarkTargetType,
        targetId: body.targetId,
        inputs: body.inputs,
        expectedOutcomes: body.expectedOutcomes,
        baselineBehavior: body.baselineBehavior,
        negativeControls: body.negativeControls,
        actor: principal.principalId
      });
      res.status(201).json({ ok: true, benchmark: bm });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // List Benchmarks
  router.get('/benchmarks', (req, res) => {
    try {
      const filter = {
        targetType: req.query.targetType as BenchmarkTargetType | undefined,
        status: req.query.status as BenchmarkStatus | undefined,
        targetId: req.query.targetId as string | undefined
      };
      const items = listBenchmarks(filter);
      res.json({ ok: true, count: items.length, benchmarks: items });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Get Benchmark
  router.get('/benchmarks/:id', (req, res) => {
    try {
      const bm = getBenchmark(req.params.id);
      if (!bm) return res.status(404).json({ ok: false, error: 'Benchmark not found' });
      res.json({ ok: true, benchmark: bm });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Update Benchmark Status
  router.post('/benchmarks/:id/status', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) return res.status(401).json({ ok: false, error: 'Authorization required' });
    try {
      const body = req.body || {};
      if (!body.status) return res.status(400).json({ ok: false, error: 'status is required' });
      const result = updateBenchmarkStatus(req.params.id, body.status as BenchmarkStatus, principal.principalId);
      if (!result.ok) return res.status(404).json(result);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Create Baseline
  router.post('/baselines', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) return res.status(401).json({ ok: false, error: 'Authorization required' });
    try {
      const body = req.body || {};
      if (!body.benchmarkId || !body.targetId) {
        return res.status(400).json({ ok: false, error: 'benchmarkId and targetId are required' });
      }
      const baseline = createBaseline({
        benchmarkId: body.benchmarkId,
        targetId: body.targetId,
        metrics: body.metrics,
        expectedState: body.expectedState,
        negativeControlResults: body.negativeControlResults,
        actor: principal.principalId
      });
      res.status(201).json({ ok: true, baseline });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Freeze Baseline
  router.post('/baselines/:id/freeze', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) return res.status(401).json({ ok: false, error: 'Authorization required' });
    try {
      const result = freezeBaseline(req.params.id, principal.principalId);
      if (!result.ok) return res.status(404).json(result);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // List Baselines
  router.get('/baselines', (req, res) => {
    try {
      const benchmarkId = req.query.benchmarkId as string | undefined;
      const baselines = listBaselines(benchmarkId);
      res.json({ ok: true, count: baselines.length, baselines });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Get Baseline
  router.get('/baselines/:id', (req, res) => {
    try {
      const baseline = getBaseline(req.params.id);
      if (!baseline) return res.status(404).json({ ok: false, error: 'Baseline not found' });
      res.json({ ok: true, baseline });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Execute Evaluation on Candidate
  router.post('/evaluate', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) return res.status(401).json({ ok: false, error: 'Authorization required' });
    try {
      const body = req.body || {};
      if (!body.benchmarkId || !body.targetType || !body.targetId) {
        return res.status(400).json({ ok: false, error: 'benchmarkId, targetType, and targetId are required' });
      }
      const evaluation = evaluateCandidate({
        benchmarkId: body.benchmarkId,
        baselineId: body.baselineId,
        targetType: body.targetType as BenchmarkTargetType,
        targetId: body.targetId,
        candidateVersion: body.candidateVersion,
        candidateExecutionResult: body.candidateExecutionResult,
        candidateObservedState: body.candidateObservedState,
        simulateNegativeControlFailure: body.simulateNegativeControlFailure,
        actor: principal.principalId
      });
      res.status(201).json({ ok: true, evaluation });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // List Evaluations
  router.get('/evaluations', (req, res) => {
    try {
      const filter = {
        benchmarkId: req.query.benchmarkId as string | undefined,
        targetId: req.query.targetId as string | undefined,
        status: req.query.status as string | undefined,
        regressionOnly: req.query.regressionOnly === 'true'
      };
      const evals = listEvaluations(filter);
      res.json({ ok: true, count: evals.length, evaluations: evals });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Get Evaluation
  router.get('/evaluations/:id', (req, res) => {
    try {
      const ev = getEvaluation(req.params.id);
      if (!ev) return res.status(404).json({ ok: false, error: 'Evaluation not found' });
      res.json({ ok: true, evaluation: ev });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Replay Evaluation
  router.get('/evaluations/:id/replay', (req, res) => {
    try {
      const replay = replayEvaluation(req.params.id);
      res.json({ ok: true, replay });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Propose Benchmark (Manual)
  router.post('/proposals', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) return res.status(401).json({ ok: false, error: 'Authorization required' });
    try {
      const body = req.body || {};
      if (!body.title || !body.purpose || !body.targetType || !body.sourceTrigger) {
        return res.status(400).json({ ok: false, error: 'title, purpose, targetType, and sourceTrigger are required' });
      }
      const prop = proposeBenchmark({
        title: body.title,
        purpose: body.purpose,
        targetType: body.targetType as BenchmarkTargetType,
        targetId: body.targetId,
        sourceTrigger: body.sourceTrigger,
        inputs: body.inputs,
        expectedOutcomes: body.expectedOutcomes,
        negativeControls: body.negativeControls,
        confidenceScore: body.confidenceScore,
        actor: principal.principalId
      });
      res.status(201).json({ ok: true, proposal: prop });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Generate Proposals From Runtime Evidence
  router.post('/proposals/generate', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) return res.status(401).json({ ok: false, error: 'Authorization required' });
    try {
      const generated = generateProposalsFromRuntimeEvidence(principal.principalId);
      res.json({ ok: true, generatedCount: generated.length, proposals: generated });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // List Proposals
  router.get('/proposals', (req, res) => {
    try {
      const filter = {
        status: req.query.status as any,
        targetType: req.query.targetType as any
      };
      const proposals = listProposals(filter);
      res.json({ ok: true, count: proposals.length, proposals });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Accept or Reject Proposal
  router.post('/proposals/:id/decision', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) return res.status(401).json({ ok: false, error: 'Authorization required' });
    try {
      const body = req.body || {};
      if (!body.decision || !['accepted', 'rejected'].includes(body.decision)) {
        return res.status(400).json({ ok: false, error: "decision must be 'accepted' or 'rejected'" });
      }
      const result = decideProposal(req.params.id, body.decision, principal.principalId, body.reason);
      if (!result.ok) return res.status(404).json(result);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // List Regressions
  router.get('/regressions', (_req, res) => {
    try {
      const regressions = listEvaluations({ regressionOnly: true });
      res.json({ ok: true, count: regressions.length, regressions });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  return router;
}
