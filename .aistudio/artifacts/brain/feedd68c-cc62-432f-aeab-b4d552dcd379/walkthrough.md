# Security Summary

**Reviewed Files**: 17
**Issues Resolved**: 11

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Missing Route Auth | `server.ts` | 514 | Privileged SEF control-plane routes, sandbox mutation endpoints, `/api/gemini/chief-engineer`, and `/ws/terminal` accepted requests without authentication. | Critical | Fixed | Added `requireOperatorAuth` HMAC-SHA256 Bearer verification across all SEF and sandbox mutation endpoints, `/api/gemini/chief-engineer`, and `/ws/terminal` connections backed by scrypt first-run passcode claim or `SEF_OPERATOR_PASSCODE`. |
| Sender Identity Impersonation | `server.ts` | 708 | `/api/sef/big5/messages/send` previously allowed a caller-supplied `senderId` body field to sign messages on behalf of arbitrary system identities. | Critical | Fixed | Bound message signing strictly to `req.authPrincipal.principalId` and explicitly reject mismatched `senderId` values with HTTP `403 IDENTITY_IMPERSONATION_REJECTED`. |
| Plaintext Private Keys at Rest | `src/server/sef/persistence.ts` | 291 | Ed25519 private keys were stored unencrypted on disk under `.data/sef/keys/`. | High | Fixed | Encrypted all newly enrolled, rotated, and legacy migrated private keys with AES-256-GCM (`SEF_ENC_ED25519_V1`) authenticated by `keyId` AAD. |
| Missing Key Rotation & Retirement | `src/server/sef/big5.ts` | 159 | Identities had no key rotation workflow and previously issued keys could not be retired while preserving identity continuity. | Medium | Fixed | Added `rotateIdentityKey` inside a SQLite `BEGIN IMMEDIATE` transaction and rejected retired `keyId` envelopes with `KEY_RETIRED`. |
| Blind SSH Host Key Trust | `src/server/sef/infrastructure.ts` | 500 | SSH client previously accepted any host key presented on first connect without out-of-band fingerprint verification. | High | Fixed | Removed blind first-connect trust; `executeRemoteSshCommand` and `openPersistentSshPtySession` refuse connections with `HOST_KEY_UNVERIFIED` until `hostFingerprintSha256` is explicitly pinned and verified. |
| Unauthenticated Worker Endpoints | `src/server/sef/agentWorkerProcess.ts` | 69 | Standalone worker HTTP endpoints (`/task/execute`, `/artifacts/:filename`, `/big5/deliver`) lacked caller authentication. | High | Fixed | Enforced timing-safe per-worker Bearer tokens or Ed25519 signed `X-BIG5-Transport-Sig` headers (with ±120s timestamp window and tenant check) on every worker execution and artifact route. |
| Single-Process JSON Concurrency | `src/server/sef/persistence.ts` | 54 | Plain JSON file writes risked race conditions, stale fencing tokens, and partial writes under concurrent requests. | High | Fixed | Replaced control-plane storage with Node's native `node:sqlite` (`DatabaseSync`) configured with `PRAGMA journal_mode = WAL`, `synchronous = FULL`, `busy_timeout = 5000`, `BEGIN IMMEDIATE` lease acquisition, and unique `(idempotency_key)` / `(sender_id, sequence)` / `fencing_token` constraints. |
| Client Worker URL SSRF Exposure | `src/server/sef/auth.ts` | 212 | Outbound worker URLs and governed integration endpoints could target cloud metadata IPs (`169.254.169.254`, `metadata.google.internal`), RFC1918 subnets, or non-HTTP schemes. | High | Fixed | Added `validateSafeOutboundUrl` to block link-local metadata addresses, private RFC1918 ranges, loopback targets, and non-HTTP/HTTPS protocols before saving integrations or worker URLs. |
| Cross-Worktree File Lock Gap | `src/server/sef/workforceAndFactory.ts` | 334 | Concurrent edits to the same relative source path across separate worktrees were not checked globally during lock acquisition. | Medium | Fixed | Checked `file_locks` by `relative_path` inside `BEGIN IMMEDIATE` so concurrent missions cannot lock the same workspace file simultaneously. |
| Stateful Regex Secret Redaction Bug | `src/server/sef/observability.ts` | 24 | Global `/g` regexes were reused across trace checks without resetting `lastIndex`, causing intermittent redaction skips, and Bearer/PEM/query secrets were uncovered. | Medium | Fixed | Reset `lastIndex = 0` before each pattern pass and added redaction rules for Bearer headers, PEM private keys, and sensitive URL query parameters. |
| Unverified Knowledge Publishing | `src/server/sef/providers.ts` | 378 | Knowledge packages were written without verifying SPDX license allowlists, live workspace file hashes, or retrieval-time disk integrity. | Medium | Fixed | Enforced cleared SPDX licenses, live SHA-256 hashing of referenced workspace files inside containment bounds, immutable `.kpkg.json` bundles, SQLite uniqueness, and hash re-verification on retrieval. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Cloud Run Sandbox Isolation | `src/server/sandboxAdapter.ts` | Verifies `/usr/local/gcp/bin/sandbox`, uses `execFile`/`spawn` with `shell: false` and argument arrays, strips sensitive parent env vars, and refuses host-shell fallback in AI Studio Build Mode (`BACKEND_UNAVAILABLE`). |
| Worktree Self-Modification Gate | `src/server/sef/workforceAndFactory.ts` | Normalizes paths to block directory traversal outside git worktrees and blocks autonomous self-modification of protected auth, transport, persistence, BIG5, and sandbox modules. |
| In-Memory Client Token Handling | `src/utils/operatorSession.ts` | Holds the signed operator Bearer token strictly in memory without persisting credentials into `localStorage` or `sessionStorage`. |
| Deterministic Control-Plane Audit | `src/server/sef/providers.ts` | Marks unconfigured Gemini/Anthropic adapters strictly as `supported` rather than `operational`, isolating deterministic BIG5 verification from model availability. |

## PoC Verification

### Unauthenticated Control Plane & Spoofed Identity Dispatch

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing API authentication and caller identity impersonation |
| Impact | High |
| Affected File | `server.ts:514` and `server.ts:708` |
| Test Scenario | Unauthenticated `GET /api/sef/overview`, unauthenticated `WS /ws/terminal?sessionId=test`, and authenticated `POST /api/sef/big5/messages/send` supplying `senderId: "machine:control-plane"` |

#### How It Was Fixed
Added `requireOperatorAuth` middleware backed by constant-time scrypt passcode verification and HMAC-SHA256 Bearer tokens, enforced token validation on `/ws/terminal` upgrades, and locked `/api/sef/big5/messages/send` to `req.authPrincipal.principalId`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated `GET /api/sef/overview` enters `requireOperatorAuth` (`src/server/sef/auth.ts:197`) | Returns HTTP `401 UNAUTHORIZED` |
| 2 | Unauthenticated `WS /ws/terminal?sessionId=test` enters `wss.on('connection')` (`server.ts:1013`) | Sends `UNAUTHORIZED` error and closes `1008` |
| 3 | Signed-in operator posts `{ senderId: "machine:control-plane" }` to `/api/sef/big5/messages/send` (`server.ts:708`) | Mismatch against `req.authPrincipal.principalId` (`operator:root-admin`) returns HTTP `403 IDENTITY_IMPERSONATION_REJECTED` |

#### Conclusion
**Fix Verified** - Neither unauthenticated requests nor authenticated callers supplying a spoofed `senderId` can access control-plane mutations or sign envelopes on behalf of system identities.

---

### Unpinned SSH Host Keys & Restricted Worker Privilege Escalation

#### Summary
| Field | Value |
|---|---|
| Issue Type | Blind first-connect SSH host trust and missing privilege boundary checks |
| Impact | High |
| Affected File | `src/server/sef/infrastructure.ts:500` |
| Test Scenario | Calling `executeRemoteSshCommand` on an enrolled host without a pinned `hostFingerprintSha256`, and running `sudo id` as `restricted-worker` without an operator grant |

#### How It Was Fixed
Required explicit operator-pinned `hostFingerprintSha256` digests validated in `hostVerifier` on every SSH connection, and gated sudo/escalation commands from `restricted-worker` on time-bounded operator grants.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `executeRemoteSshCommand` checks `machine.sshEndpoint.hostFingerprintSha256` (`src/server/sef/infrastructure.ts:501`) | Absent fingerprint immediately aborts with `HOST_KEY_UNVERIFIED` before network connect |
| 2 | With a pinned fingerprint, `restricted-worker` submits `sudo id` (`src/server/sef/infrastructure.ts:510`) | Escalation regex triggers `validatePrivilegeGrant`, finds no valid grant, returns `PRIVILEGE_ESCALATION_DENIED` |

#### Conclusion
**Fix Verified** - Unverified hosts are rejected prior to handshake, and restricted workers remain confined unless granted a time-bounded operator escalation token.
