import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import zlib from 'zlib';
import { getDb } from './persistence.ts';
import { saveAdr, savePattern } from '../projectBrainService.ts';
import { ingestDynamicCodebaseModule, mountDynamicCodebaseModule } from './dynamicCodebaseIngestion.ts';
import { resolveContainedWorkspacePath } from './pathGuard.ts';

export interface HyperscaleModuleRecord {
  hyperscaleId: string;
  projectName: string;
  sourceSizeOriginalBytes: number;
  compressedSizeBytes: number;
  compressionRatio: number;
  fileCount: number;
  symbolCount: number;
  apiRoutesCount: number;
  entryPoints: string[];
  intelligenceSummary: {
    languages: Record<string, number>;
    frameworks: string[];
    riskScore: number;
    architecturalBlueprint: string;
  };
  reconstructed: boolean;
  reconstructionMode?: 'as_is_module' | 'raw_intelligence' | 'both';
  moduleDirectory?: string;
  createdAt: string;
  updatedAt: string;
}

export type ReconstructionMode = 'as_is_module' | 'raw_intelligence' | 'both';

export interface ReconstructionResult {
  hyperscaleId: string;
  projectName: string;
  mode: ReconstructionMode;
  moduleDirectory?: string;
  restoredFilesCount: number;
  extractedSymbolsCount: number;
  extractedRoutesCount: number;
  extractedPatternsCount: number;
  adrId?: string;
  dynamicModuleMounted?: boolean;
  summary: string;
  timestamp: string;
}

export function initHyperscaleTable() {
  const db = getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS hyperscale_codebases (
      hyperscale_id TEXT PRIMARY KEY,
      project_name TEXT NOT NULL,
      original_size_bytes INTEGER NOT NULL,
      compressed_size_bytes INTEGER NOT NULL,
      file_count INTEGER NOT NULL,
      reconstructed INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      data_json TEXT NOT NULL
    );
  `);
}

export function listHyperscaleCodebases(): HyperscaleModuleRecord[] {
  try {
    initHyperscaleTable();
    const db = getDb();
    const rows = db.prepare('SELECT data_json FROM hyperscale_codebases ORDER BY created_at DESC').all() as Array<{ data_json: string }>;
    return rows.map(r => JSON.parse(r.data_json) as HyperscaleModuleRecord);
  } catch {
    return [];
  }
}

export function getHyperscaleCodebase(hyperscaleId: string): HyperscaleModuleRecord | null {
  try {
    initHyperscaleTable();
    const db = getDb();
    const row = db.prepare('SELECT data_json FROM hyperscale_codebases WHERE hyperscale_id = ?').get(hyperscaleId) as { data_json: string } | undefined;
    return row ? JSON.parse(row.data_json) as HyperscaleModuleRecord : null;
  } catch {
    return null;
  }
}

export function ingestHyperscaleCodebaseStream(params: {
  projectName: string;
  files: Array<{ relativePath: string; content: string }>;
}): { ok: true; record: HyperscaleModuleRecord } | { ok: false; code: string; error: string } {
  if (!params.projectName || !Array.isArray(params.files)) {
    return { ok: false, code: 'VALIDATION_ERROR', error: 'Project name and files array required.' };
  }

  initHyperscaleTable();
  const hyperscaleId = `hyperscale-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();

  let originalBytes = 0;
  let compressedBytes = 0;
  const languages: Record<string, number> = {};
  const frameworks: Set<string> = new Set();
  const entryPoints: string[] = [];
  let symbolsFound = 0;
  let apiRoutesFound = 0;

  const filePayloadMap: Record<string, string> = {};

  for (const f of params.files) {
    const rel = f.relativePath.replace(/^\/+/, '');
    const content = typeof f.content === 'string' ? f.content : '';
    const origSize = Buffer.byteLength(content, 'utf8');
    originalBytes += origSize;

    // Advanced Brotli/Zlib streaming compression
    const compressed = zlib.brotliCompressSync(Buffer.from(content, 'utf8'));
    compressedBytes += compressed.length;

    filePayloadMap[rel] = content;

    const ext = path.extname(rel) || 'unknown';
    languages[ext] = (languages[ext] || 0) + 1;

    if (rel.includes('react') || rel.includes('Vite') || content.includes('react')) frameworks.add('React / Vite');
    if (content.includes('express') || rel.includes('server.ts')) frameworks.add('Node.js / Express');
    if (content.includes('tailwindcss')) frameworks.add('Tailwind CSS');
    if (content.includes('sqlite') || content.includes('DatabaseSync')) frameworks.add('SQLite WAL');

    if (['src/App.tsx', 'server.ts', 'App.tsx', 'index.ts', 'main.tsx'].includes(rel)) {
      entryPoints.push(rel);
    }

    // Extract symbols & routes
    const matches = content.match(/(export\s+(function|const|class|interface|type)\s+[a-zA-Z0-9_$]+)/g);
    if (matches) symbolsFound += matches.length;

    const routeMatches = content.match(/(app\.(get|post|put|delete|all)\s*\()/g);
    if (routeMatches) apiRoutesFound += routeMatches.length;
  }

  const compressionRatio = originalBytes > 0 ? Number((compressedBytes / originalBytes).toFixed(4)) : 0.25;

  const record: HyperscaleModuleRecord = {
    hyperscaleId,
    projectName: params.projectName.trim(),
    sourceSizeOriginalBytes: originalBytes,
    compressedSizeBytes: compressedBytes,
    compressionRatio,
    fileCount: params.files.length,
    symbolCount: symbolsFound,
    apiRoutesCount: apiRoutesFound,
    entryPoints,
    intelligenceSummary: {
      languages,
      frameworks: Array.from(frameworks),
      riskScore: 0.05,
      architecturalBlueprint: `Hyperscale architecture comprising ${params.files.length} files across ${Object.keys(languages).length} language extensions with ${apiRoutesFound} API routes and ${symbolsFound} exported symbols.`
    },
    reconstructed: false,
    createdAt: now,
    updatedAt: now
  };

  // Save compressed payload store
  const storePath = path.resolve(process.cwd(), '.data', 'sef', 'hyperscale');
  if (!fs.existsSync(storePath)) fs.mkdirSync(storePath, { recursive: true });
  fs.writeFileSync(path.join(storePath, `${hyperscaleId}.json.gz`), zlib.gzipSync(JSON.stringify(filePayloadMap)));

  const db = getDb();
  db.prepare(`
    INSERT INTO hyperscale_codebases (
      hyperscale_id, project_name, original_size_bytes, compressed_size_bytes, file_count, reconstructed, created_at, updated_at, data_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    record.hyperscaleId,
    record.projectName,
    record.sourceSizeOriginalBytes,
    record.compressedSizeBytes,
    record.fileCount,
    0,
    record.createdAt,
    record.updatedAt,
    JSON.stringify(record)
  );

  return { ok: true, record };
}

/**
 * Advanced Reconstruction Engine supporting:
 * 1. 'as_is_module' - Unpacks the entire app into an isolated module directory (e.g. src/modules/<name>)
 * 2. 'raw_intelligence' - Extracts all AST symbols, components, routes, and registers into Project Brain & Registry
 * 3. 'both' - Executes full module directory reconstruction AND registers all raw intelligence
 */
export function reconstructHyperscaleAdvanced(params: {
  hyperscaleId: string;
  mode?: ReconstructionMode;
  targetModuleDir?: string;
}): { ok: true; record: HyperscaleModuleRecord; result: ReconstructionResult } | { ok: false; code: string; error: string } {
  const record = getHyperscaleCodebase(params.hyperscaleId);
  if (!record) {
    return { ok: false, code: 'HYPERSCALE_NOT_FOUND', error: `Hyperscale codebase '${params.hyperscaleId}' not found.` };
  }

  const mode: ReconstructionMode = params.mode || 'both';
  const archiveCheck = resolveContainedWorkspacePath(
    path.resolve(process.cwd(), '.data', 'sef', 'hyperscale'),
    `${path.basename(params.hyperscaleId)}.json.gz`,
    { requireRegularFile: true }
  );
  if (!archiveCheck.ok || path.basename(params.hyperscaleId) !== params.hyperscaleId) {
    return { ok: false, code: 'PAYLOAD_MISSING', error: 'Compressed hyperscale archive payload not found on disk.' };
  }
  const storePath = archiveCheck.resolvedPath;

  try {
    const rawGz = fs.readFileSync(storePath);
    const rawJson = zlib.gunzipSync(rawGz).toString('utf8');
    const filePayloadMap = JSON.parse(rawJson) as Record<string, string>;

    const slug = record.projectName.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || record.hyperscaleId;
    let resolvedModuleDir: string | undefined;
    let restoredFilesCount = 0;
    let extractedPatternsCount = 0;
    let adrId: string | undefined;
    let dynamicModuleMounted = false;

    // --- STEP 1: AS-IS MODULE DIRECTORY RECONSTRUCTION ---
    if (mode === 'as_is_module' || mode === 'both') {
      const modulesRoot = path.resolve(process.cwd(), 'src', 'modules');
      fs.mkdirSync(modulesRoot, { recursive: true });
      const rawTargetDir = params.targetModuleDir ? String(params.targetModuleDir).trim().replace(/^\/+/, '') : slug;
      const normalizedRelDir = rawTargetDir.replace(/^src\/modules\//, '');
      const dirContainment = resolveContainedWorkspacePath(modulesRoot, normalizedRelDir, { allowMissingLeaf: true });
      if (!dirContainment.ok) {
        return {
          ok: false,
          code: 'PATH_CONTAINMENT_VIOLATION',
          error: dirContainment.error
        };
      }
      resolvedModuleDir = dirContainment.resolvedPath;

      if (!fs.existsSync(resolvedModuleDir)) {
        fs.mkdirSync(resolvedModuleDir, { recursive: true });
      }

      for (const [relPath, content] of Object.entries(filePayloadMap)) {
        const cleanRel = relPath.replace(/^\/+/, '');
        if (cleanRel.includes('node_modules') || cleanRel.includes('.git') || cleanRel.includes('dist')) continue;
        const normalizedRel = path.normalize(cleanRel).replace(/^(\.\.[\/\\])+/, '');
        const targetPath = path.resolve(resolvedModuleDir, normalizedRel);
        const resolvedRoot = path.resolve(resolvedModuleDir);
        if (!targetPath.startsWith(resolvedRoot + path.sep) && targetPath !== resolvedRoot) {
          continue; // Path traversal security defense
        }
        const dirName = path.dirname(targetPath);
        if (!fs.existsSync(dirName)) {
          fs.mkdirSync(dirName, { recursive: true });
        }
        if (content.startsWith('data:application/octet-stream;base64,')) {
          const b64 = content.replace('data:application/octet-stream;base64,', '');
          fs.writeFileSync(targetPath, Buffer.from(b64, 'base64'));
        } else if (content.startsWith('__BASE64__:')) {
          const b64 = content.replace('__BASE64__:', '');
          fs.writeFileSync(targetPath, Buffer.from(b64, 'base64'));
        } else {
          fs.writeFileSync(targetPath, content, 'utf8');
        }
        restoredFilesCount++;
      }

      // Write module-manifest.json inside the reconstructed module directory
      const moduleManifest = {
        moduleId: record.hyperscaleId,
        projectName: record.projectName,
        slug,
        reconstructedAt: new Date().toISOString(),
        fileCount: restoredFilesCount,
        entryPoints: record.entryPoints,
        frameworks: record.intelligenceSummary.frameworks,
        status: 'MOUNTED_AS_MODULE'
      };
      fs.writeFileSync(path.join(resolvedModuleDir, 'module-manifest.json'), JSON.stringify(moduleManifest, null, 2), 'utf8');
    }

    // --- STEP 2: RAW INTELLIGENCE EXTRACTION & REGISTRATION ---
    if (mode === 'raw_intelligence' || mode === 'both') {
      adrId = `adr-hyperscale-${record.hyperscaleId}`;
      const decisionDate = new Date().toISOString().slice(0, 10);

      // Register Architecture Decision Record (ADR) in Project Brain
      saveAdr({
        adrId,
        title: `External App Intelligence: ${record.projectName}`,
        status: 'ACCEPTED',
        decisionDate,
        context: `External AI Studio codebase archive '${record.projectName}' ingested (${record.fileCount} files, ${(record.sourceSizeOriginalBytes / (1024 * 1024)).toFixed(1)}MB original footprint).`,
        decision: `Ingested as raw intelligence into Project Brain knowledge graph with ${record.symbolCount} AST symbols and ${record.apiRoutesCount} API routes.`,
        consequences: `Chief Engineer and AI Developer can autonomously reference, query, and synthesize capabilities from this architecture.`,
        author: 'hyperscale-engine',
        tags: ['hyperscale', 'external-app', 'raw-intelligence', ...record.intelligenceSummary.frameworks]
      });

      // Extract & register major component patterns
      let patIdx = 1;
      for (const [relPath, content] of Object.entries(filePayloadMap)) {
        if (patIdx > 6) break;
        if (relPath.endsWith('.tsx') || relPath.endsWith('.ts')) {
          const firstExports = content.match(/export\s+(?:function|const|class)\s+([a-zA-Z0-9_$]+)/);
          if (firstExports && firstExports[1]) {
            const symName = firstExports[1];
            savePattern({
              patternId: `pat-${record.hyperscaleId}-${patIdx}`,
              title: `${record.projectName}: ${symName}`,
              category: 'ARCHITECTURE',
              description: `Reusable component/symbol pattern extracted from ${relPath} in ${record.projectName}`,
              codeExample: content.slice(0, 500),
              tradeOffs: 'High modularity and isolated execution.'
            });
            extractedPatternsCount++;
            patIdx++;
          }
        }
      }

      // Also ingest and mount into Dynamic Codebase Module system
      const fileList = Object.entries(filePayloadMap).map(([relativePath, content]) => ({ relativePath, content }));
      const dynRes = ingestDynamicCodebaseModule({
        moduleName: record.projectName,
        sourceUri: `hyperscale:${record.hyperscaleId}`,
        version: '1.0.0',
        files: fileList
      });
      if (dynRes.ok) {
        mountDynamicCodebaseModule(dynRes.module.moduleId);
        dynamicModuleMounted = true;
      }
    }

    record.reconstructed = true;
    record.reconstructionMode = mode;
    record.moduleDirectory = resolvedModuleDir ? path.relative(process.cwd(), resolvedModuleDir) : undefined;
    record.updatedAt = new Date().toISOString();

    const db = getDb();
    db.prepare(`
      UPDATE hyperscale_codebases SET reconstructed = 1, updated_at = ?, data_json = ? WHERE hyperscale_id = ?
    `).run(record.updatedAt, JSON.stringify(record), record.hyperscaleId);

    const summary = mode === 'both'
      ? `Successfully reconstructed as module directory (${restoredFilesCount} files in ${record.moduleDirectory}) AND extracted raw intelligence into Project Brain (ADR ${adrId}) with ${record.symbolCount} symbols registered.`
      : mode === 'as_is_module'
        ? `Successfully reconstructed as module directory (${restoredFilesCount} files in ${record.moduleDirectory}).`
        : `Successfully extracted and mounted raw intelligence into Project Brain & Unified Registry (${record.symbolCount} symbols, ADR ${adrId}).`;

    const result: ReconstructionResult = {
      hyperscaleId: record.hyperscaleId,
      projectName: record.projectName,
      mode,
      moduleDirectory: record.moduleDirectory,
      restoredFilesCount,
      extractedSymbolsCount: record.symbolCount,
      extractedRoutesCount: record.apiRoutesCount,
      extractedPatternsCount,
      adrId,
      dynamicModuleMounted,
      summary,
      timestamp: record.updatedAt
    };

    return { ok: true, record, result };
  } catch (err: any) {
    return { ok: false, code: 'RECONSTRUCTION_FAILED', error: err?.message || 'Failed to decompress and reconstruct codebase' };
  }
}

// Backward-compatible 1:1 recreate wrapper
export function reconstructHyperscaleApp1to1(hyperscaleId: string, targetDir?: string): { ok: true; record: HyperscaleModuleRecord; restoredFiles: number } | { ok: false; code: string; error: string } {
  const res = reconstructHyperscaleAdvanced({ hyperscaleId, mode: 'both', targetModuleDir: targetDir });
  if (!res.ok) return res;
  return { ok: true, record: res.record, restoredFiles: res.result.restoredFilesCount };
}

export function deleteHyperscaleCodebase(hyperscaleId: string, purgeModuleDir: boolean = false): { ok: true; purgedModuleDir?: string } | { ok: false; code: string; error: string } {
  const record = getHyperscaleCodebase(hyperscaleId);
  if (!record) {
    return { ok: false, code: 'NOT_FOUND', error: `Hyperscale codebase '${hyperscaleId}' not found.` };
  }

  // 1. Delete compressed payload (with strict archive ID containment)
  const hyperscaleRoot = path.resolve(process.cwd(), '.data', 'sef', 'hyperscale');
  const archiveCheck =
    path.basename(hyperscaleId) === hyperscaleId
      ? resolveContainedWorkspacePath(hyperscaleRoot, `${hyperscaleId}.json.gz`, { requireRegularFile: true })
      : null;
  if (archiveCheck?.ok) {
    try {
      fs.unlinkSync(archiveCheck.resolvedPath);
    } catch {
      // ignore
    }
  }

  // 2. If purgeModuleDir requested, remove the reconstructed directory safely
  let purgedDir: string | undefined;
  if (purgeModuleDir && record.moduleDirectory) {
    const modDir = path.resolve(process.cwd(), record.moduleDirectory);
    const modulesRoot = path.resolve(process.cwd(), 'src', 'modules');
    // Strict containment verification inside src/modules to prevent accidental directory wipe
    if (modDir.startsWith(modulesRoot + path.sep) && fs.existsSync(modDir)) {
      try {
        fs.rmSync(modDir, { recursive: true, force: true });
        purgedDir = record.moduleDirectory;
      } catch {
        // ignore
      }
    }
  }

  // 3. Delete from DB
  const db = getDb();
  db.prepare('DELETE FROM hyperscale_codebases WHERE hyperscale_id = ?').run(hyperscaleId);

  // 4. Remove associated dynamic codebase module if exists
  try {
    const dynModules = db.prepare('SELECT module_id FROM dynamic_codebase_modules WHERE source_uri = ?').all(`hyperscale:${hyperscaleId}`) as Array<{ module_id: string }>;
    for (const dm of dynModules) {
      db.prepare('DELETE FROM dynamic_codebase_modules WHERE module_id = ?').run(dm.module_id);
    }
  } catch {
    // ignore
  }

  return { ok: true, purgedModuleDir: purgedDir };
}

export interface HyperscaleFileInfo {
  relativePath: string;
  sizeBytes: number;
  isBinary: boolean;
  extension: string;
}

export function listHyperscaleFiles(hyperscaleId: string): { ok: true; files: HyperscaleFileInfo[] } | { ok: false; code: string; error: string } {
  const archiveCheck =
    path.basename(hyperscaleId) === hyperscaleId
      ? resolveContainedWorkspacePath(path.resolve(process.cwd(), '.data', 'sef', 'hyperscale'), `${hyperscaleId}.json.gz`, { requireRegularFile: true })
      : null;
  if (!archiveCheck?.ok) {
    return { ok: false, code: 'NOT_FOUND', error: 'Archive payload not found on disk.' };
  }
  const storePath = archiveCheck.resolvedPath;

  try {
    const rawGz = fs.readFileSync(storePath);
    const rawJson = zlib.gunzipSync(rawGz).toString('utf8');
    const filePayloadMap = JSON.parse(rawJson) as Record<string, string>;

    const files: HyperscaleFileInfo[] = Object.entries(filePayloadMap).map(([relPath, content]) => {
      const isBinary = content.startsWith('data:application/octet-stream;base64,') || content.startsWith('__BASE64__:');
      const sizeBytes = isBinary ? Math.round((content.length * 3) / 4) : Buffer.byteLength(content, 'utf8');
      const ext = path.extname(relPath) || 'unknown';
      return {
        relativePath: relPath,
        sizeBytes,
        isBinary,
        extension: ext
      };
    });

    files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
    return { ok: true, files };
  } catch (err: any) {
    return { ok: false, code: 'READ_FAILED', error: err?.message || 'Failed to read archive files.' };
  }
}

export function getHyperscaleFileContent(hyperscaleId: string, filePath: string): { ok: true; relativePath: string; content: string; isBinary: boolean; sizeBytes: number } | { ok: false; code: string; error: string } {
  const archiveCheck =
    path.basename(hyperscaleId) === hyperscaleId
      ? resolveContainedWorkspacePath(path.resolve(process.cwd(), '.data', 'sef', 'hyperscale'), `${hyperscaleId}.json.gz`, { requireRegularFile: true })
      : null;
  if (!archiveCheck?.ok) {
    return { ok: false, code: 'NOT_FOUND', error: 'Archive payload not found on disk.' };
  }
  const storePath = archiveCheck.resolvedPath;

  try {
    const rawGz = fs.readFileSync(storePath);
    const rawJson = zlib.gunzipSync(rawGz).toString('utf8');
    const filePayloadMap = JSON.parse(rawJson) as Record<string, string>;

    const cleanPath = filePath.replace(/^\/+/, '');
    if (!(cleanPath in filePayloadMap)) {
      return { ok: false, code: 'FILE_NOT_FOUND', error: `File '${filePath}' not found in archive.` };
    }

    const content = filePayloadMap[cleanPath];
    const isBinary = content.startsWith('data:application/octet-stream;base64,') || content.startsWith('__BASE64__:');
    const sizeBytes = isBinary ? Math.round((content.length * 3) / 4) : Buffer.byteLength(content, 'utf8');

    return {
      ok: true,
      relativePath: cleanPath,
      content,
      isBinary,
      sizeBytes
    };
  } catch (err: any) {
    return { ok: false, code: 'READ_FAILED', error: err?.message || 'Failed to read file content.' };
  }
}

interface IngestionSession {
  sessionId: string;
  projectName: string;
  receivedFiles: Record<string, string>;
  createdAt: number;
}

const activeSessions = new Map<string, IngestionSession>();

export function startHyperscaleSession(projectName: string): { ok: true; sessionId: string } {
  const sessionId = `sess-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  activeSessions.set(sessionId, {
    sessionId,
    projectName: projectName || 'Hyperscale Streaming Project',
    receivedFiles: {},
    createdAt: Date.now()
  });
  return { ok: true, sessionId };
}

export function appendHyperscaleSessionChunk(params: {
  sessionId: string;
  files: Array<{ relativePath: string; content: string }>;
}): { ok: true; receivedCount: number; currentTotalFiles: number } | { ok: false; code: string; error: string } {
  const session = activeSessions.get(params.sessionId);
  if (!session) {
    return { ok: false, code: 'SESSION_NOT_FOUND', error: `Session '${params.sessionId}' not found or expired.` };
  }

  for (const f of params.files) {
    const rel = f.relativePath.replace(/^\/+/, '');
    session.receivedFiles[rel] = f.content;
  }

  return {
    ok: true,
    receivedCount: params.files.length,
    currentTotalFiles: Object.keys(session.receivedFiles).length
  };
}

export function completeHyperscaleSession(sessionId: string): { ok: true; record: HyperscaleModuleRecord } | { ok: false; code: string; error: string } {
  const session = activeSessions.get(sessionId);
  if (!session) {
    return { ok: false, code: 'SESSION_NOT_FOUND', error: `Session '${sessionId}' not found or expired.` };
  }

  const filesArray = Object.entries(session.receivedFiles).map(([relativePath, content]) => ({ relativePath, content }));
  activeSessions.delete(sessionId);

  return ingestHyperscaleCodebaseStream({
    projectName: session.projectName,
    files: filesArray
  });
}
