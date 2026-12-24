---
name: benom-release-gate
description: Mandatory pre-commit and pre-deploy verification gate for benom hub (TypeScript, Vite build without circular chunks, secret-leak scan, RBAC/dedup tests, and latency smoke check on Windows PowerShell 5.1). Use before reporting done on any feature, refactor, or before git commit/push.
---

# benom hub — Release & Verification Gate

Run this gate after every feature, refactor, or bug fix in `app/` before committing or deploying to Render Free.

## 1. PowerShell 5.1 Rules
- The workspace shell is Windows PowerShell 5.1: **never use `&&` or `||`**. Use `;` and check `$LASTEXITCODE`.
- Always check schema/audit parity if any DB table or `logAudit` entity was added (`app/server/routes/adminSystem.mjs` backup/system-status + `app/src/components/AuditLogModal.tsx`).

## 2. Standard Verification Sequence
```powershell
Set-Location "app"
npx tsc --noEmit
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$leaks = @(Select-String -Path ".\dist\assets\*.js" -Pattern "benom2026" -SimpleMatch).Count
Write-Host "LEAK_COUNT=$leaks"
```

## 3. Pass Criteria (All Must Be Green)
1. **TypeScript:** `npx tsc --noEmit` exits `0` with `0` errors.
2. **Vite Production Build:**
   - `0` Rollup circular chunk warnings (`vendor-react`, `vendor-icons`, `vendor-charts` stay clean).
   - Main entry chunk (`index-*.js`) stays `< 20 kB` gzip.
   - Modals, secondary sub-tab boards, and heavy panels are lazy-loaded (`React.lazy` + `<Suspense>`).
3. **Secret-Leak Scan:** `LEAK_COUNT=0` (no default passwords or dev shortcuts in `dist/assets/*.js`).
4. **Backend Syntax & Runtime Parity:**
   - Run `node --check` on every modified `.mjs` file.
   - Verify targeted API routes (including `423 Locked` guards, `require_install = 0` KTV clearing, and `clearServerCache()` after mutations).
   - Clean up any temporary test rows before finishing.
5. **Atomic Knowledge Base:**
   - Non-trivial bugs → new standalone `07_knowledge_base/incidents/CS-XXX-*.md` + register in `07_knowledge_base/INDEX.md`.
   - New feature phases → new standalone `07_knowledge_base/evolution/PHASE-XX-*.md` + register in `07_knowledge_base/INDEX.md`.
