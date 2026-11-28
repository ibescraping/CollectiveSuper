import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { parse } from '@babel/parser';
import { generateProjectManifest } from '../workspaceManifest.ts';
import { readJsonStore, writeJsonStore } from './persistence.ts';
import { ProjectPassport } from './types.ts';

const PASSPORT_FILE = 'project-passport.json';

function walkBabelAst(
  node: any,
  collector: {
    functions: Set<string>;
    components: Set<string>;
    classes: Set<string>;
    exports: Set<string>;
    imports: Set<string>;
    calls: Set<string>;
    apiRoutes: Array<{ method: string; path: string; line: number }>;
    schemas: Array<{ name: string; kind: string }>;
  }
) {
  if (!node || typeof node !== 'object') return;

  if (node.type === 'ImportDeclaration' && node.source?.value) {
    collector.imports.add(String(node.source.value));
  } else if (node.type === 'FunctionDeclaration' && node.id?.name) {
    const name = String(node.id.name);
    collector.functions.add(name);
    if (/^[A-Z]/.test(name)) collector.components.add(name);
  } else if (node.type === 'VariableDeclarator' && node.id?.name && node.init) {
    const name = String(node.id.name);
    if (
      node.init.type === 'ArrowFunctionExpression' ||
      node.init.type === 'FunctionExpression'
    ) {
      collector.functions.add(name);
      if (/^[A-Z]/.test(name)) collector.components.add(name);
    }
  } else if (node.type === 'ClassDeclaration' && node.id?.name) {
    collector.classes.add(String(node.id.name));
  } else if (node.type === 'TSInterfaceDeclaration' || node.type === 'TSTypeAliasDeclaration') {
    if (node.id?.name) {
      collector.schemas.push({ name: String(node.id.name), kind: node.type });
    }
  } else if (node.type === 'ExportNamedDeclaration') {
    if (node.declaration?.id?.name) collector.exports.add(String(node.declaration.id.name));
    if (node.declaration?.declarations) {
      for (const d of node.declaration.declarations) {
        if (d.id?.name) collector.exports.add(String(d.id.name));
      }
    }
    if (Array.isArray(node.specifiers)) {
      for (const s of node.specifiers) {
        if (s.exported?.name) collector.exports.add(String(s.exported.name));
      }
    }
  } else if (node.type === 'CallExpression') {
    const callee = node.callee;
    if (callee?.type === 'Identifier') {
      collector.calls.add(callee.name);
    } else if (callee?.type === 'MemberExpression') {
      const objName = callee.object?.name || callee.object?.property?.name || '';
      const propName = callee.property?.name || '';
      if (objName && propName) {
        collector.calls.add(`${objName}.${propName}`);
      }
      // Discover Express API routes (app.get/post/put/delete/patch('/api/...'))
      if (
        objName === 'app' &&
        ['get', 'post', 'put', 'delete', 'patch'].includes(propName) &&
        node.arguments?.[0]?.type === 'StringLiteral'
      ) {
        collector.apiRoutes.push({
          method: propName.toUpperCase(),
          path: node.arguments[0].value,
          line: node.loc?.start?.line || 0
        });
      }
    }
  }

  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') continue;
    const child = node[key];
    if (Array.isArray(child)) {
      for (const item of child) {
        if (item && typeof item === 'object') walkBabelAst(item, collector);
      }
    } else if (child && typeof child === 'object') {
      walkBabelAst(child, collector);
    }
  }
}

function parsePythonFileAst(fullPath: string): {
  functions: string[];
  classes: string[];
  imports: string[];
  calls: string[];
} {
  const pyScript = `
import ast, json, sys
with open(sys.argv[1], 'r', encoding='utf-8') as f:
    tree = ast.parse(f.read(), filename=sys.argv[1])
funcs, classes, imports, calls = [], [], [], []
for node in ast.walk(tree):
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
        funcs.append(node.name)
    elif isinstance(node, ast.ClassDef):
        classes.append(node.name)
    elif isinstance(node, ast.Import):
        for n in node.names: imports.append(n.name)
    elif isinstance(node, ast.ImportFrom) and node.module:
        imports.append(node.module)
    elif isinstance(node, ast.Call):
        if isinstance(node.func, ast.Name): calls.append(node.func.id)
        elif isinstance(node.func, ast.Attribute): calls.append(node.func.attr)
print(json.dumps({"functions": sorted(set(funcs)), "classes": sorted(set(classes)), "imports": sorted(set(imports)), "calls": sorted(set(calls))}))
`;
  try {
    const out = execFileSync('python3', ['-c', pyScript, fullPath], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return JSON.parse(out);
  } catch {
    return { functions: [], classes: [], imports: [], calls: [] };
  }
}

/**
 * Build or reconcile the persistent Project Passport directly from actual AST & source evidence.
 */
export function buildOrReconcileProjectPassport(workspaceRoot: string = process.cwd()): ProjectPassport {
  const previous = readJsonStore<ProjectPassport | null>(PASSPORT_FILE, null);
  const manifest = generateProjectManifest(workspaceRoot, 'super-collective');

  const fileHashes: Record<string, string> = {};
  for (const f of manifest.files) {
    fileHashes[f.relativePath] = f.sha256;
  }

  let pkgJson: any = { dependencies: {}, devDependencies: {} };
  try {
    pkgJson = JSON.parse(fs.readFileSync(path.join(workspaceRoot, 'package.json'), 'utf8'));
  } catch {
    // ignore
  }

  const tsSymbols: ProjectPassport['tsSymbols'] = [];
  const pythonSymbols: ProjectPassport['pythonSymbols'] = [];
  const apiRoutes: ProjectPassport['apiRoutes'] = [];
  const databaseSchemas: ProjectPassport['databaseSchemas'] = [];
  const dependencyGraph: Record<string, string[]> = {};
  const callGraphEdges: ProjectPassport['callGraphEdges'] = [];
  const tests: string[] = [];
  const deploymentConfig: string[] = [];

  for (const file of manifest.files) {
    const rel = file.relativePath;
    const fullPath = path.join(workspaceRoot, rel);

    if (rel.startsWith('test/') || rel.includes('.test.') || rel.includes('.spec.')) {
      tests.push(rel);
    }
    if (rel === 'Dockerfile' || rel.startsWith('deploy/') || rel.startsWith('scripts/')) {
      deploymentConfig.push(rel);
    }

    if (/\.(ts|tsx|js|jsx)$/.test(rel)) {
      try {
        const code = fs.readFileSync(fullPath, 'utf8');
        const ast = parse(code, {
          sourceType: 'module',
          plugins: ['typescript', 'jsx']
        });

        const collector = {
          functions: new Set<string>(),
          components: new Set<string>(),
          classes: new Set<string>(),
          exports: new Set<string>(),
          imports: new Set<string>(),
          calls: new Set<string>(),
          apiRoutes: [] as Array<{ method: string; path: string; line: number }>,
          schemas: [] as Array<{ name: string; kind: string }>
        };

        walkBabelAst(ast.program, collector);

        const importsArr = Array.from(collector.imports);
        dependencyGraph[rel] = importsArr;

        for (const c of Array.from(collector.calls).slice(0, 30)) {
          callGraphEdges.push({ callerFile: rel, symbol: c });
        }

        for (const r of collector.apiRoutes) {
          apiRoutes.push({ ...r, file: rel });
        }
        for (const s of collector.schemas) {
          if (rel.includes('Types') || rel.includes('types') || rel.includes('schema')) {
            databaseSchemas.push({ name: s.name, sourceFile: rel, kind: s.kind });
          }
        }

        tsSymbols.push({
          file: rel,
          functions: Array.from(collector.functions),
          components: Array.from(collector.components),
          classes: Array.from(collector.classes),
          exports: Array.from(collector.exports),
          imports: importsArr,
          calls: Array.from(collector.calls).slice(0, 40)
        });
      } catch {
        // non-blocking on unparseable files
      }
    } else if (/\.py$/.test(rel)) {
      const pyRes = parsePythonFileAst(fullPath);
      dependencyGraph[rel] = pyRes.imports;
      pythonSymbols.push({ file: rel, ...pyRes });
    }
  }

  const passport: ProjectPassport = {
    projectId: 'super-collective',
    generatedAt: new Date().toISOString(),
    workspaceRoot,
    sourceRevision: manifest.revision,
    manifestSha256: manifest.manifestSha256,
    fileHashes,
    architectureSummary: {
      runtime: `Node.js ${process.version} + Express + WebSocket (ws) + Vite 8`,
      frontendFramework: 'React 19 + TypeScript + Tailwind CSS v4',
      backendFramework: 'Express 4 + Server-Side @google/genai + BIG5 Ed25519 Control Plane',
      entryPoints: ['server.ts', 'src/main.tsx', 'src/App.tsx']
    },
    dependencies: {
      runtime: pkgJson.dependencies || {},
      dev: pkgJson.devDependencies || {}
    },
    apiRoutes,
    databaseSchemas,
    tsSymbols,
    pythonSymbols,
    dependencyGraph,
    callGraphEdges: callGraphEdges.slice(0, 400),
    tests,
    deploymentConfig,
    decisions: previous?.decisions || [
      'Ed25519 cryptographic identities stored outside browser bundles under .data/sef/keys',
      'Zero host-shell fallback in AI Studio; Cloud Run Gen2 sandbox CLI enforced',
      'Deterministic zero-LLM-token BIG5 coordination protocol'
    ],
    knownFailures: previous?.knownFailures || [],
    openIssues: previous?.openIssues || [],
    verifiedFixes: previous?.verifiedFixes || [],
    agentHandoffs: previous?.agentHandoffs || []
  };

  writeJsonStore(PASSPORT_FILE, passport);
  return passport;
}

/**
 * Analyze downstream change impact for a given file path against the reconciled Project Passport.
 */
export function analyzeChangeImpact(relativePath: string): {
  targetFile: string;
  reconciledRevision: string;
  directDependents: string[];
  affectedApiRoutes: Array<{ method: string; path: string; file: string }>;
  definedSymbols: string[];
} {
  const passport = buildOrReconcileProjectPassport();
  const baseNoExt = relativePath.replace(/\.(ts|tsx|js|jsx)$/, '');
  const baseName = path.basename(baseNoExt);

  const directDependents: string[] = [];
  for (const [file, imports] of Object.entries(passport.dependencyGraph)) {
    if (file === relativePath) continue;
    if (imports.some(imp => imp.includes(baseName) || imp.includes(baseNoExt))) {
      directDependents.push(file);
    }
  }

  const affectedFiles = new Set([relativePath, ...directDependents]);
  const affectedApiRoutes = passport.apiRoutes.filter(r => affectedFiles.has(r.file));
  const targetEntry = passport.tsSymbols.find(s => s.file === relativePath);
  const definedSymbols = targetEntry
    ? [...targetEntry.functions, ...targetEntry.classes, ...targetEntry.exports]
    : [];

  return {
    targetFile: relativePath,
    reconciledRevision: passport.sourceRevision,
    directDependents,
    affectedApiRoutes,
    definedSymbols
  };
}

export function searchPassportSource(query: string, workspaceRoot: string = process.cwd()): Array<{
  file: string;
  line: number;
  snippet: string;
}> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const passport = buildOrReconcileProjectPassport(workspaceRoot);
  const matches: Array<{ file: string; line: number; snippet: string }> = [];

  for (const rel of Object.keys(passport.fileHashes)) {
    if (!/\.(ts|tsx|js|jsx|py|md|json|yaml|yml|sh)$/.test(rel)) continue;
    try {
      const lines = fs.readFileSync(path.join(workspaceRoot, rel), 'utf8').split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(q)) {
          matches.push({ file: rel, line: i + 1, snippet: lines[i].trim().slice(0, 180) });
          if (matches.length >= 60) return matches;
        }
      }
    } catch {
      // skip
    }
  }
  return matches;
}

export function recordPassportNote(params: {
  category: 'decision' | 'knownFailure' | 'openIssue' | 'verifiedFix' | 'handoff';
  text: string;
  from?: string;
  to?: string;
}): ProjectPassport {
  const passport = buildOrReconcileProjectPassport();
  if (params.category === 'decision') passport.decisions.push(params.text);
  else if (params.category === 'knownFailure') passport.knownFailures.push(params.text);
  else if (params.category === 'openIssue') passport.openIssues.push(params.text);
  else if (params.category === 'verifiedFix') passport.verifiedFixes.push(params.text);
  else if (params.category === 'handoff') {
    passport.agentHandoffs.push({
      timestamp: new Date().toISOString(),
      from: params.from || 'agent',
      to: params.to || 'next-agent',
      summary: params.text
    });
  }
  writeJsonStore(PASSPORT_FILE, passport);
  return passport;
}

/**
 * AST Skeletonizer: compresses a TS/TSX/JS source file to its architectural surface
 * (imports, exported types/interfaces, function/class signatures, HTTP routes) to cut token usage ~65-80%.
 */
export function extractAstSkeleton(
  relPath: string,
  workspaceRoot: string = process.cwd()
):
  | {
      ok: true;
      path: string;
      originalChars: number;
      skeletonChars: number;
      reductionPercent: number;
      skeleton: string;
    }
  | { ok: false; error: string } {
  const normalized = path.posix.normalize(String(relPath || '').replace(/\\/g, '/')).replace(/^\/+/, '');
  if (!normalized || normalized.startsWith('..') || path.posix.isAbsolute(normalized)) {
    return { ok: false, error: `Invalid workspace path: ${relPath}` };
  }
  if (normalized.startsWith('.env') || normalized.startsWith('.data') || normalized.startsWith('.git')) {
    return { ok: false, error: `Restricted path: ${normalized}` };
  }
  const fullPath = path.resolve(workspaceRoot, normalized);
  if (!fullPath.startsWith(path.resolve(workspaceRoot) + path.sep) || !fs.existsSync(fullPath)) {
    return { ok: false, error: `File not found: ${normalized}` };
  }

  const code = fs.readFileSync(fullPath, 'utf8');
  if (!/\.(ts|tsx|js|jsx)$/.test(normalized)) {
    return {
      ok: true,
      path: normalized,
      originalChars: code.length,
      skeletonChars: Math.min(code.length, 4000),
      reductionPercent: code.length > 4000 ? Math.round((1 - 4000 / code.length) * 100) : 0,
      skeleton: code.slice(0, 4000)
    };
  }

  try {
    const ast = parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'] });
    const lines = code.split('\n');
    const out: string[] = [`// AST Skeleton: ${normalized} (${lines.length} lines)`];

    for (const stmt of ast.program.body as any[]) {
      const startLine = stmt.loc?.start?.line || 0;
      const endLine = stmt.loc?.end?.line || startLine;

      if (stmt.type === 'ImportDeclaration') {
        out.push(`import ... from '${stmt.source?.value}'; // L${startLine}`);
      } else if (stmt.type === 'TSInterfaceDeclaration' || stmt.type === 'TSTypeAliasDeclaration') {
        const declText = lines.slice(startLine - 1, Math.min(endLine, startLine + 12)).join('\n');
        out.push(declText + (endLine - startLine > 12 ? '\n  // ...' : ''));
      } else if (stmt.type === 'ExportNamedDeclaration' || stmt.type === 'ExportDefaultDeclaration') {
        const inner = stmt.declaration || stmt;
        if (inner?.type === 'FunctionDeclaration') {
          const sigLine = lines[startLine - 1] || `export function ${inner.id?.name || 'anon'}(...)`;
          out.push(`${sigLine.replace(/\{[\s\S]*$/, '{ /* ... */ }')} // L${startLine}-${endLine}`);
        } else if (inner?.type === 'VariableDeclaration') {
          const sigLine = lines[startLine - 1] || '';
          out.push(`${sigLine.slice(0, 120)} // L${startLine}-${endLine}`);
        } else if (inner?.type === 'TSInterfaceDeclaration' || inner?.type === 'TSTypeAliasDeclaration') {
          const declText = lines.slice(startLine - 1, Math.min(endLine, startLine + 10)).join('\n');
          out.push(declText + (endLine - startLine > 10 ? '\n  // ...' : ''));
        } else if (inner?.type === 'ClassDeclaration') {
          const members = (inner.body?.body || [])
            .map((m: any) => (m.key?.name ? `  ${m.key.name}(); // L${m.loc?.start?.line}` : null))
            .filter(Boolean);
          out.push(`export class ${inner.id?.name || 'Anon'} {\n${members.join('\n')}\n} // L${startLine}-${endLine}`);
        } else {
          out.push(`${lines[startLine - 1] || ''} // L${startLine}`);
        }
      } else if (stmt.type === 'FunctionDeclaration') {
        const sigLine = lines[startLine - 1] || `function ${stmt.id?.name || 'anon'}(...)`;
        out.push(`${sigLine.replace(/\{[\s\S]*$/, '{ /* ... */ }')} // L${startLine}-${endLine}`);
      }
    }

    const skeleton = out.join('\n');
    const reductionPercent =
      code.length > 0 ? Math.max(0, Math.round((1 - skeleton.length / code.length) * 100)) : 0;

    return {
      ok: true,
      path: normalized,
      originalChars: code.length,
      skeletonChars: skeleton.length,
      reductionPercent,
      skeleton
    };
  } catch (err: any) {
    return { ok: false, error: `AST parse error: ${err?.message || String(err)}` };
  }
}

export interface ParsedTypeScriptDiagnostic {
  file: string;
  line: number;
  column: number;
  code: string;
  message: string;
}

export function parseTypeScriptDiagnostics(output: string): ParsedTypeScriptDiagnostic[] {
  const diagnostics: ParsedTypeScriptDiagnostic[] = [];
  const regex = /^([^\s:(]+)\((\d+),(\d+)\):\s+error\s+(TS\d+):\s+(.+)$/gm;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(output)) !== null) {
    diagnostics.push({
      file: match[1],
      line: Number(match[2]),
      column: Number(match[3]),
      code: match[4],
      message: match[5].trim()
    });
    if (diagnostics.length >= 30) break;
  }
  return diagnostics;
}

