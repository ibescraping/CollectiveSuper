# Security Summary

**Reviewed Files**: 26
**Issues Resolved**: 5

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Outbound URL Filtering | `src/server/sef/auth.ts` | 341 | Outbound URL validation only inspected IPv4 addresses and an unbracketed `::1` string, allowing bracketed IPv6 loopback (`[::1]`), IPv4-mapped metadata addresses (`[::ffff:169.254.169.254]`), link-local (`fe80::/10`), private ULA (`fc00::/7`), and credential-bearing URLs through. | High | Fixed | Parsed and classified full IPv6 addresses (including bracket-stripping, `::` expansion, and embedded IPv4 quads), blocked private/link-local/metadata/multicast IPv6 ranges, blocked `.internal`/`.local`/`.localhost`, and rejected embedded URL credentials. |
| Proxy Probe & Tunnel Handling | `src/server/sef/githubUsernameScanner.ts` | 681 | Proxy health checks followed HTTP redirects automatically, stored proxy endpoints were not re-checked immediately prior to dialing, and HTTP targets over a proxy tunnel were sent through an HTTPS client. | Medium | Fixed | Re-validated proxy URLs right before dialing, disabled automatic redirect following (`redirect: 'manual'`) during proxy health probes, selected `http` vs `https` matching the target scheme, and added complete tunnel socket cleanup. |
| File Path Containment | `src/server/sef/hyperscaleCodebaseEngine.ts` | 226 | Codebase module reconstruction resolved `targetModuleDir` directly against the workspace root without checking boundaries, allowing relative `../` sequences to write restored files outside `src/modules`, while archive lookups concatenated `hyperscaleId` directly into file paths. | High | Fixed | Enforced segment-by-segment symlink-safe path confinement strictly inside `src/modules` for `targetModuleDir` and inside `.data/sef/hyperscale` for archive reads and deletions. |
| Manifest Integrity Check Access & Paths | `server.ts` & `src/server/workspaceManifest.ts` | 328 | `POST /api/workspace/verify` lacked sign-in enforcement despite its registry policy, and manifest file verification joined client-supplied `relativePath` values directly onto the workspace root without checking traversal or symlinks. | Medium | Fixed | Protected `POST /api/workspace/verify` with operator authentication and confined every verified `relativePath` strictly inside the workspace root using canonical path checks. |
| Local Worker Service Access & Limits | `src/server/cloudRunContainerLauncher.ts` & `src/server/sandboxAdapter.ts` | 377 | The local sandbox worker HTTP server accepted unauthenticated session/command requests, read JSON request bodies without a size cap, and accepted arbitrary `cwd` values in its fallback execution path. | High | Fixed | Issued a cryptographic per-launch Bearer token enforced with constant-time comparison across all worker control endpoints, capped request bodies at 2 MB, and confined fallback working directories to the workspace or temp root. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Dependency Vulnerability Scan | `package.json` & `bun.lock` | `bun audit` verified all 286 installed packages with zero known vulnerabilities. |
| Server-Side AI Credentials | `src/server/sef/providers.ts` | Gemini API credentials are read exclusively from server `process.env`, redacted from error responses, and never exposed to browser clients. |
| Database Queries & Key Storage | `src/server/sef/persistence.ts` | Uses SQLite WAL with parameterized prepared statements and encrypts identity private keys on disk using AES-256-GCM authenticated encryption. |
| Operator Sessions & Token Storage | `src/server/sef/auth.ts` & `src/App.tsx` | Signs operator and scoped agent Bearer tokens with HMAC-SHA256 using scrypt-hashed passcodes; browser client keeps session tokens strictly in memory. |
| Safe Rendering & External Links | `src/components/` | React JSX text bindings prevent unsafe HTML injection across UI views, and outbound account links pass through `encodeURIComponent`. |

## PoC Verification

### IPv6 & Redirect Bypass in Outbound URL Filtering

#### Summary
| Field | Value |
|---|---|
| Issue Type | Incomplete Outbound Network Address Validation |
| Impact | High |
| Affected File | `src/server/sef/auth.ts:341`, `src/server/sef/githubUsernameScanner.ts:681` |
| Test Scenario | `validateSafeOutboundUrl('http://[::ffff:169.254.169.254]/latest/meta-data/')`, `validateSafeOutboundUrl('http://[::1]:3000/')`, and `addProxyNode({ label: 'Mapped Metadata', endpointUrl: 'http://[::ffff:169.254.169.254]/latest/meta-data/' })` |

#### How It Was Fixed
Added full IPv6 parsing (`expandIpv6Words` and `classifyIpv6`) in `validateSafeOutboundUrl`, stripping URL brackets and translating embedded IPv4-mapped/compatible tails (`::ffff:a.b.c.d`) through the same metadata, loopback, and private-network rules used for IPv4, while disabling redirect following in `diagnoseSingleProxy` and re-validating proxy URLs right before dialing.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Test URL `'http://[::ffff:169.254.169.254]/latest/meta-data/'` arrives at `addProxyNode` or `validateSafeOutboundUrl` | Parsed with `new URL()`, yielding bracketed hostname `'[::ffff:169.254.169.254]'` |
| 2 | `validateSafeOutboundUrl` strips brackets (`bareHost`) and invokes `classifyIpv6`, which expands `::ffff:169.254.169.254` and maps its low 32 bits to IPv4 `[169, 254, 169, 254]` | Classified as `'metadata'` (`169.254.0.0/16`) |
| 3 | Final result at `src/server/sef/auth.ts:482` returns `{ ok: false, error: 'IPv6 link-local metadata endpoints are strictly blocked.' }` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Bracketed IPv6 loopback, link-local, unique-local, IPv4-mapped metadata addresses, and HTTP redirects during proxy probes are rejected before any outbound socket opens.

---

### Unconstrained Directory Path in Module Reconstruction & Manifest Verification

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unbounded File Path Resolution & Missing Route Sign-In Gate |
| Impact | High |
| Affected File | `src/server/sef/hyperscaleCodebaseEngine.ts:226`, `src/server/workspaceManifest.ts:94`, `server.ts:328` |
| Test Scenario | `reconstructHyperscaleAdvanced({ hyperscaleId, mode: 'as_is_module', targetModuleDir: '../../tmp/hs-escape-test' })`, `verifyWorkspaceAgainstManifest(cwd, { files: [{ relativePath: '../../etc/passwd', ... }] })`, and unauthenticated `POST /api/workspace/verify` |

#### How It Was Fixed
Bound `targetModuleDir` inside `src/modules` and archive IDs inside `.data/sef/hyperscale` using `resolveContainedWorkspacePath` (with segment-by-segment symlink checking), applied the same path confinement to every entry checked by `verifyWorkspaceAgainstManifest`, and enforced `requireOperatorAuth` on `POST /api/workspace/verify`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Traversal string `'../../tmp/hs-escape-test'` enters `reconstructHyperscaleAdvanced` (`hyperscaleCodebaseEngine.ts:226`) | Normalized and passed to `resolveContainedWorkspacePath(modulesRoot, ...)` |
| 2 | `path.posix.normalize` identifies leading `'../'` escape at `src/server/sef/pathGuard.ts:47` | Containment check returns `PATH_CONTAINMENT_VIOLATION` |
| 3 | Function exits immediately with `{ ok: false, code: 'PATH_CONTAINMENT_VIOLATION' }` before `mkdirSync` or `writeFileSync` executes | **Handled Safely** |

#### Conclusion
**Fix Verified** - Neither module reconstruction nor manifest verification can escape its base directory or run unauthenticated over `/api/workspace/verify`.

---

### Unauthenticated Local Worker HTTP Control Surface

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Worker Endpoint Authentication & Unbounded Request Body |
| Impact | High |
| Affected File | `src/server/cloudRunContainerLauncher.ts:377`, `src/server/sandboxAdapter.ts:35` |
| Test Scenario | `fetch('http://127.0.0.1:3099/api/exec', { method: 'POST', body: JSON.stringify({ command: 'whoami' }) })` without an authorization header |

#### How It Was Fixed
Generated a per-launch random 256-bit Bearer secret in `launchCloudRunContainer`, passed it exclusively in memory to `setConfiguredWorkerUrl` in `sandboxAdapter.ts`, required constant-time Bearer token verification on every worker `/api/*` endpoint, capped JSON bodies at 2 MB in `readJsonBody`, and restricted fallback `cwd` values to workspace or temporary directories.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated `POST /api/exec` arrives at the local worker HTTP handler (`cloudRunContainerLauncher.ts:384`) | Passes `/health` check and reaches Bearer gate |
| 2 | `verifyWorkerBearerToken` compares missing/invalid `Authorization` header against `workerAuthToken` with `crypto.timingSafeEqual` | Token check returns `false` |
| 3 | Worker returns HTTP `401 UNAUTHORIZED` before reading body or spawning any command | **Handled Safely** |

#### Conclusion
**Fix Verified** - Local processes or unauthenticated requests targeting the container worker port cannot invoke `/api/session/*` or `/api/exec` without the runtime Bearer secret.
