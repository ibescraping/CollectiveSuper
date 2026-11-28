import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getDb } from './persistence.ts';

export interface DynamicCodebaseModuleRecord {
  moduleId: string;
  moduleName: string;
  sourceUri: string;
  version: string;
  fileCount: number;
  totalSizeBytes: number;
  entryPoints: string[];
  detectedCapabilities: string[];
  mounted: boolean;
  createdAt: string;
  updatedAt: string;
  fileIndex: Record<string, string>; // relativePath -> content
}

export function initDynamicCodebaseTable() {
  const db = getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS dynamic_codebase_modules (
      module_id TEXT PRIMARY KEY,
      module_name TEXT NOT NULL,
      source_uri TEXT NOT NULL,
      version TEXT NOT NULL,
      file_count INTEGER NOT NULL,
      total_size_bytes INTEGER NOT NULL,
      mounted INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      data_json TEXT NOT NULL
    );
  `);
}

export function listDynamicCodebaseModules(): DynamicCodebaseModuleRecord[] {
  try {
    initDynamicCodebaseTable();
    const db = getDb();
    const rows = db.prepare('SELECT data_json FROM dynamic_codebase_modules ORDER BY created_at DESC').all() as Array<{ data_json: string }>;
    return rows.map(r => JSON.parse(r.data_json) as DynamicCodebaseModuleRecord);
  } catch {
    return [];
  }
}

export function getDynamicCodebaseModule(moduleId: string): DynamicCodebaseModuleRecord | null {
  try {
    initDynamicCodebaseTable();
    const db = getDb();
    const row = db.prepare('SELECT data_json FROM dynamic_codebase_modules WHERE module_id = ?').get(moduleId) as { data_json: string } | undefined;
    return row ? JSON.parse(row.data_json) as DynamicCodebaseModuleRecord : null;
  } catch {
    return null;
  }
}

export function ingestDynamicCodebaseModule(params: {
  moduleName: string;
  sourceUri?: string;
  version?: string;
  files: Array<{ relativePath: string; content: string }>;
}): { ok: true; module: DynamicCodebaseModuleRecord } | { ok: false; code: string; error: string } {
  if (!params.moduleName || !Array.isArray(params.files) || params.files.length === 0) {
    return { ok: false, code: 'VALIDATION_ERROR', error: 'Module name and non-empty files array are required.' };
  }

  initDynamicCodebaseTable();
  const moduleId = `mod-dyn-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();

  let totalBytes = 0;
  const fileIndex: Record<string, string> = {};
  const entryPoints: string[] = [];
  const detectedCapabilities: string[] = [];

  for (const f of params.files) {
    const rel = f.relativePath.replace(/^\/+/, '');
    const content = typeof f.content === 'string' ? f.content : '';
    fileIndex[rel] = content;
    totalBytes += Buffer.byteLength(content, 'utf8');

    if (['src/App.tsx', 'server.ts', 'App.tsx', 'index.ts', 'main.tsx'].includes(rel)) {
      entryPoints.push(rel);
    }
    if (rel.includes('router') || rel.includes('api') || rel.includes('service')) {
      detectedCapabilities.push(`capability:${rel.replace(/\.[^/.]+$/, '').replace(/[\/\\]/g, '.')}`);
    }
  }

  const record: DynamicCodebaseModuleRecord = {
    moduleId,
    moduleName: params.moduleName.trim(),
    sourceUri: params.sourceUri || 'ai-studio-workspace-zip',
    version: params.version || '1.0.0',
    fileCount: Object.keys(fileIndex).length,
    totalSizeBytes: totalBytes,
    entryPoints,
    detectedCapabilities: detectedCapabilities.length > 0 ? detectedCapabilities : ['capability:workspace.dynamic'],
    mounted: false,
    createdAt: now,
    updatedAt: now,
    fileIndex
  };

  const db = getDb();
  db.prepare(`
    INSERT INTO dynamic_codebase_modules (
      module_id, module_name, source_uri, version, file_count, total_size_bytes, mounted, created_at, updated_at, data_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    record.moduleId,
    record.moduleName,
    record.sourceUri,
    record.version,
    record.fileCount,
    record.totalSizeBytes,
    0,
    record.createdAt,
    record.updatedAt,
    JSON.stringify(record)
  );

  return { ok: true, module: record };
}

export function mountDynamicCodebaseModule(moduleId: string): { ok: true; module: DynamicCodebaseModuleRecord } | { ok: false; code: string; error: string } {
  const mod = getDynamicCodebaseModule(moduleId);
  if (!mod) {
    return { ok: false, code: 'MODULE_NOT_FOUND', error: `Dynamic module '${moduleId}' not found.` };
  }

  mod.mounted = true;
  mod.updatedAt = new Date().toISOString();

  const db = getDb();
  db.prepare(`
    UPDATE dynamic_codebase_modules SET mounted = 1, updated_at = ?, data_json = ? WHERE module_id = ?
  `).run(mod.updatedAt, JSON.stringify(mod), mod.moduleId);

  return { ok: true, module: mod };
}

export function unmountDynamicCodebaseModule(moduleId: string): { ok: true; module: DynamicCodebaseModuleRecord } | { ok: false; code: string; error: string } {
  const mod = getDynamicCodebaseModule(moduleId);
  if (!mod) {
    return { ok: false, code: 'MODULE_NOT_FOUND', error: `Dynamic module '${moduleId}' not found.` };
  }

  mod.mounted = false;
  mod.updatedAt = new Date().toISOString();

  const db = getDb();
  db.prepare(`
    UPDATE dynamic_codebase_modules SET mounted = 0, updated_at = ?, data_json = ? WHERE module_id = ?
  `).run(mod.updatedAt, JSON.stringify(mod), mod.moduleId);

  return { ok: true, module: mod };
}
