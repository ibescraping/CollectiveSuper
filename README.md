# Super Collective — AI Application Engineering Platform

Super Collective is an AI application engineering and multi-agent coordination platform featuring an authorized Linux execution terminal, Cloud Run Sandbox integration, and Gemini Chief Engineer orchestration.

---

## 1. Project Overview & Release History

- **RC1**: `810cc86e63ca96b57ea0c95b1efea37dcde69346bb6e12c146fac9ffcbbd794c`
- **RC2**: `cbd142b417d80245b86efa9ed74e44c2cc6a10a13a9077bee929b49aadc27c0c`
- **RC3**: `72e62aec9ad0c0d1d0aad7a2bbbdd19417a445cd7bb4e2a23799370f8dee3c8a`
- **RC4**: `92dc01079e6e5a8e8899224e557c1f824f45b27007e8b6be220c5f2e1833edab`
- **RC5**: `0489dd2c2ff0723325383e16b56937175a5fc30d9b0d96d2ad763b250d134ce5`
- **RC5.1**: `c968edf2b2ee749958e59546e7d173485cd6a34a8084b646844f42b275a023cc`

---

## 2. Execution Backend Architecture

The platform uses Google Cloud Run second-generation sandboxes as the isolated execution backend for untrusted code execution, dependency management (`npm ci`), builds, and test runs.

- **Documented Executable**: `/usr/local/gcp/bin/sandbox`
- **CLI Commands Supported**:
  - `sandbox do [flags] -- COMMAND ARGS...`
  - `sandbox run [flags] SANDBOX_ID -- COMMAND ARGS...`
  - `sandbox exec [flags] SANDBOX_ID -- COMMAND ARGS...`
  - `sandbox delete --force SANDBOX_ID`
- **Local Dev vs. Cloud Run Distinction**:
  - In Google AI Studio Build Mode, `/usr/local/gcp/bin/sandbox` is not provisioned. The server accurately reports `BACKEND_UNAVAILABLE` and prohibits un-isolated host-shell fallback.
  - When deployed on Cloud Run with `--sandbox-launcher`, the backend automatically transitions to `READY`.

---

## 3. Cryptographic Workspace Verification

Workspaces transferred to execution environments are bound to a verified SHA-256 project manifest (`GET /api/workspace/manifest` and `POST /api/workspace/verify`).

---

## 4. Local Verification

Run the same validation path the repository now enforces in CI:

```bash
bun run check
```

That command runs lint, the full test suite, and the build in sequence. The GitHub Actions workflow at `.github/workflows/ci.yml` executes the same check on every push and pull request to `main`.

---

## 5. Deployment Instructions

Refer to [`deploy/cloud-run/README.md`](deploy/cloud-run/README.md) or execute:

```bash
./scripts/deploy-cloud-run-sandbox.sh
```
