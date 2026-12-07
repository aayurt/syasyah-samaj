# Deployment & DevOps — syasyah-samaj

Production: <https://syasyahsamaj.com/> (Cloudflare → VPS `PersonalVPS`, PM2 app `syasha-samaj`, port 8085).

## Golden rule: the VPS never builds

**The VPS never runs `next build` (or any build).** It is a low-memory box — `next build` starves it until sshd stops answering, so every deploy must build locally and ship only artifacts:

```
local machine:        pnpm run build   →  rsync .next/ and apps/billing/dist/
server (PersonalVPS): pnpm install + pnpm rebuild sharp  →  pm2 reload
```

`LocalSyncDeployer.sh` automates exactly this path and contains no server-side build step. If you are tempted to `ssh` in and run `pnpm build` or `next build` on the server because something looks stale — don't. Rebuild locally and re-run the deploy script instead. There is no supported server-side build path.

**Why:** the VPS has low memory; a `next build` spikes it past what sshd needs, so the box stops answering mid-build and the deploy hangs. Shipping prebuilt `.next/` avoids the problem entirely.

## Prerequisites

| Item | Value |
| --- | --- |
| SSH alias | `PersonalVPS` (from `~/.ssh/config`) |
| Remote repo | `/var/www/syasyah-samaj` |
| Branch | `main` |
| PM2 apps | `syasha-samaj` (prod, :8085), `syasha-samaj-staging` (staging, :8086) |
| Public URL | `https://syasyahsamaj.com/` |
| Local tools | `pnpm`, `git`, `rsync`, `ssh` |

All of these are overridable without editing the script:

```bash
SYASYA_SERVER=PersonalVPS \
SYASYA_REMOTE_PATH=/var/www/syasyah-samaj \
SYASYA_BRANCH=main \
SYASYA_PM2_APP=syasha-samaj \
SYASYA_PUBLIC_URL=https://syasyahsamaj.com/ \
NODE_OPTIONS_BUILD=--max_old_space_size=3072 \
./LocalSyncDeployer.sh
```

## Standard deploy

```bash
# 1. Always dry-run first when changing the script/config
./LocalSyncDeployer.sh --dry-run

# 2. Real deploy (default message: "deploy: YYYY-MM-DD HH:MM")
./LocalSyncDeployer.sh --message="fix: describe the change"
```

What it does, in order:

1. **Local build** — `pnpm run build` (Next.js; also runs `postbuild` → `next-sitemap`) and `pnpm --dir apps/billing build` (Vite SPA, base `/app/`). The build ID is `git short SHA + timestamp`, exposed via `version.json` for client reload prompts.
2. **Ship source** — in git mode (default): `git add -A`, commit, `git push origin main`. In `--rsync` mode: `rsync -az --delete` of the source tree (excludes `.git`, `node_modules`, `.next`, `apps/billing/dist`, `.env`, media, Tauri target).
3. **Ship build artifacts** — `rsync -az --delete` of `.next/` (excludes `cache`, `standalone`, `trace`) and `apps/billing/dist/` into the same paths on the server. Also ships `public/robots.txt` and `public/sitemap*.xml`.
4. **Server update** — `git fetch` + `git checkout main` + `git pull --ff-only` (fallback `git reset --hard origin/main`), then `pnpm install --frozen-lockfile` (fallback `pnpm install`) and `pnpm rebuild sharp`.
5. **Reload** — `pm2 reload ecosystem.config.cjs --update-env` (reloads **both** prod and staging) followed by `pm2 save`.

### Flags

| Flag | Effect |
| --- | --- |
| `--dry-run` | Print the local commands and the server script; execute nothing. |
| `--message="..."` | Custom commit message for git mode. |
| `--skip-build` | Skip both local builds — use when shipping a source-only change whose build output is already current. |
| `--rsync` | Skip git entirely; rsync source to the server. Useful when the working tree has unrelated uncommitted work. |
| `--sync-env` | Copy local `.env` to the server and force `BETTER_AUTH_URL` / `NEXT_PUBLIC_SERVER_URL` back to the prod URL. **Overwrites prod config** — only use deliberately. |

⚠️ **Watch out for `git add -A`.** In git mode the script commits *everything* in the working tree, including unrelated uncommitted edits from parallel agents. Check `git status --short` first. If there is work you don't own, use the surgical SPA-only deploy below, or `--rsync`, or commit your change yourself and use `--skip-build`.

## Surgical deploys

### SPA-only fix (billing UI, no backend change)

The hosted app serves `apps/billing/dist` via `src/app/app/[...path]/route.ts`. A change confined to `apps/billing/src` only needs the rebuilt SPA shipped — no `.next` rebuild, no dependency install:

```bash
# Commit just your files, then push (never git add -A here)
git add apps/billing/src/pages/AuditLog.tsx
git commit -m "fix(api): leading slash on audit endpoint"
git push origin main

# Ship the built SPA and reload prod only
rsync -az --delete apps/billing/dist/ \
  PersonalVPS:/var/www/syasyah-samaj/apps/billing/dist/
ssh PersonalVPS 'cd /var/www/syasyah-samaj && git pull --ff-only origin main && pm2 reload syasha-samaj --update-env && pm2 save'
```

Rebuild the SPA first if the source changed: `pnpm --dir apps/billing build`. If an unrelated source edit appeared after your build, **do not rebuild** — the existing `dist` may be exactly the clean artifact you want. Verify with:

```bash
node -e "const fs=require('fs');const f=fs.readdirSync('apps/billing/dist/assets').find(x=>x.startsWith('index-')&&x.endsWith('.js'));console.log(fs.readFileSync('apps/billing/dist/assets/'+f,'utf8').includes('/audit-logs'))"
```

### Backend/source-only change with an already-current build

```bash
./LocalSyncDeployer.sh --skip-build --message="fix: backend change"
```

## Database migrations

Schema changes must have a migration in `src/migrations/`, registered in `src/migrations/index.ts`. Naming: `YYYYMMDD_HHMMSS_description.ts` with `up`/`down` exports using `sql` from `@payloadcms/db-postgres`. Dev picks up collection field changes via Payload push; **deployed DBs do not** — a missing migration causes runtime errors like `column "level" does not exist`.

On the server, after deploying the migration files:

```bash
ssh PersonalVPS 'cd /var/www/syasyah-samaj && source ~/.nvm/nvm.sh && pnpm payload migrate'
```

If the column already exists (e.g. an emergency manual fix) but the migration is not recorded, insert bookkeeping so it never re-runs — use `MAX(batch) + 1`:

```sql
ALTER TABLE "account_groups" ADD COLUMN IF NOT EXISTS "level" numeric DEFAULT 0;
INSERT INTO payload_migrations (name, batch, updated_at, created_at)
SELECT '20261117_120000_account_groups_level', 12, now(), now()
WHERE NOT EXISTS (
  SELECT 1 FROM payload_migrations WHERE name = '20261117_120000_account_groups_level'
);
SELECT MAX(batch) FROM payload_migrations;  -- check first; use MAX+1
```

Real incident: `account_groups.level` was added to the collection in `f76d1937` without a migration. Prod P&L failed on `select ... "level" ... from "account_groups" where id in (...)`. Fixed by adding the column + migration row; `20261117_120000_account_groups_level` now carries the bookkeeping.

## Native modules & platform drift

- Local dev is macOS/arm64 with a newer Node; the VPS is linux/x64 on Node 18.19.1. **Never rsync `node_modules` across platforms.**
- `sharp` is pinned to `^0.33.0` in `package.json` (supports Node ^18.17.0). The server-side `pnpm install` builds the correct linux-x64 binding. A darwin binary shipped by mistake makes every PATCH return `500 HTML`; healthy state is `403 JSON` (auth required) instead.
- The deploy log prints `WARN Unsupported engine ... wanted node ^18.20.2 || >=20.9.0 (current v18.19.1)` — expected on the VPS; not a failure.

## Verification checklist

After any deploy:

```bash
# Process health
ssh PersonalVPS 'pm2 list | grep syasha; pm2 logs syasha-samaj --lines 30 --nostream | grep -i error'

# HTTP smoke (use a valid session cookie for authenticated endpoints)
curl -s -o /dev/null -w 'home %{http_code}\n' https://syasyahsamaj.com/
curl -s -o /dev/null -w 'app  %{http_code}\n' https://syasyahsamaj.com/app
curl -s -o /dev/null -w 'pnl  %{http_code}\n' https://syasyahsamaj.com/app/reports/pnl
curl -s -o /dev/null -w 'audit %{http_code}\n' https://syasyahsamaj.com/app/audit

# Authenticated API smoke
curl -s -b '...session cookie...' 'https://syasyahsamaj.com/api/account-groups?limit=1&depth=0'
curl -s -b '...session cookie...' 'https://syasyahsamaj.com/api/audit-logs?depth=0&limit=5'
```

Triage rules that have bitten us before:

- `{"error":"Unauthorized"}` after login → check whether `/app` is serving a stale `apps/billing/dist` (sign-out logic and access gates live in the SPA bundle).
- `403` on collection reads → viewer users need a `tenants` mapping (or singular `tenant`) for `tenantScoped.ts` to resolve scope.
- `404` on a path like `/apiaudit-logs` → a caller passed `'audit-logs'` instead of `'/audit-logs'` to `api()`; `doFetch` builds `${API_BASE}/api${path}` and does not insert the slash. **Always pass a leading slash.**

## Rollback

```bash
# See what's deployed
ssh PersonalVPS 'cd /var/www/syasyah-samaj && git log --oneline -5'

# Point the server at a known-good commit, reload, and verify
ssh PersonalVPS 'cd /var/www/syasyah-samaj && git checkout <sha> && pm2 reload syasha-samaj --update-env && pm2 save'

# Also roll back main locally/origin if the bad commit should not stay
git revert <sha> && git push origin main
```

Because build artifacts are rsynced separately from git, a source-only checkout does **not** restore an older SPA or `.next` build. To fully roll back a shipped build, restore the previous `apps/billing/dist` (and/or `.next`) from a backup or rebuild from the reverted commit and re-run the deploy.

## Migrations, schema mirror & data copy (2026-12-07)

Production DB now mirrors the local seeded database (schema **and** data) after the
AI-Import deploy: 11 companies, 24 users, 2,464 GL accounts, 64 vouchers,
64 journal entries, 9 fixed assets. Migration history is stamped for every file in
`src/migrations/index.ts` (batch 1); the old `dev` row is gone.

Lessons / runbook for the next time prod is (re)seeded:

- **`payload migrate` cannot run on the VPS as-is**: the VPS runs Node 18.19.1 and
  Payload 3.75 pulls undici 7, which crashes at import with
  `ReferenceError: File is not defined`. Run migrations from the workstation with the
  prod URI instead:

  ```bash
  PROD_URI=$(grep '^DATABASE_URI=' .env | head -1 | cut -d= -f2-)
  printf 'y\n' | DATABASE_URI="$PROD_URI" pnpm payload migrate   # 'y' answers the dev-mode prompt
  ```

  Fixing the VPS is preferable long-term: install Node 20/22 with nvm and reinstall
  native modules (`pnpm rebuild sharp`).
- **Never leave test/helper files in `src/migrations/`**: `readMigrationFiles` imports every
  `.ts` in that directory (non-recursive). Integration tests and shared SQL helpers now live in
  `src/migrations/__tests__/` and `src/migrations/helpers/`; only timestamped migrations plus
  `index.ts` may sit at the top level.
- Several historical migrations had been edited **after** being applied on prod (e.g.
  `20260903_fiscal_years` gained `bs_year`, and `20261201_080000_coa_templates` called a
  non-existent `payload.createCollection`). If drift is widespread, rebuilding prod from the
  local dump is safer than patching migration by migration:

  ```bash
  # 1. backup prod (always)
  ssh SuperVPS 'docker exec nepse-postgres-1 pg_dump -U nepse -d syasha -Fc' > logs/backups/prod-$(date +%F).dump
  # 2. dump local schema + data (keep migration/preference/job/session tables out of the data dump)
  docker exec syasyah-samaj-db-1 pg_dump -U postgres -d syasyah --schema-only --no-owner --no-privileges --no-acl --schema=public > /tmp/local-schema.sql
  docker exec syasyah-samaj-db-1 pg_dump -U postgres -d syasyah --data-only --no-owner --no-privileges --no-acl \
    --exclude-table=payload_migrations --exclude-table=payload_preferences --exclude-table=payload_preferences_rels \
    --exclude-table=payload_locked_documents --exclude-table=payload_locked_documents_rels \
    --exclude-table=payload_jobs --exclude-table=payload_jobs_log --exclude-table=payload_kv \
    --exclude-table=sessions --exclude-table=verifications > /tmp/local-data.sql
  # 3. drop + restore schema, stamp migration rows, load data with triggers disabled
  ssh SuperVPS "docker exec -i nepse-postgres-1 psql -U nepse -d syasha -c 'DROP SCHEMA public CASCADE;'"
  ssh SuperVPS 'docker exec -i nepse-postgres-1 psql -U nepse -d syasha -v ON_ERROR_STOP=1 -f -' < /tmp/local-schema.sql
  ssh SuperVPS 'docker exec -i nepse-postgres-1 psql -U nepse -d syasha -v ON_ERROR_STOP=1 -f -' < /tmp/migration-rows.sql
  { echo 'SET session_replication_role = replica;'; cat /tmp/local-data.sql; echo 'SET session_replication_role = default;'; } \
    | ssh SuperVPS 'docker exec -i nepse-postgres-1 psql -U nepse -d syasha -v ON_ERROR_STOP=1 -f -'
  ssh PersonalVPS 'pm2 reload syasha-samaj --update-env'
  ```

  `DROP SCHEMA public CASCADE` is destructive: take the dump first. Because schema comes from
  local, prod ends up byte-identical to local column-wise (verified with an
  `information_schema.columns` diff).
- After a mirror, prod logins are the local seed logins. `aayurtshrestha@gmail.com` keeps its
  password (same hash in both DBs); `admin@`/`moderator@`/`member@`/`demo@` reset to
  `Admin2026!`/`Mod2026!`/`Member2026!`/`SyashaDemo2026!`.
- Better-auth login endpoint is `/api/auth/sign-in/email` (POST). `/api/users/login` answers 403
  in this setup.

## Known gaps

- Worktree git metadata written inside containers uses container-relative paths; host-side `git` may report them as prunable even though container-side git is fine.
- The Vite dev server logs `@fontsource/inter` "outside of Vite serving allow list" warnings; pre-existing and unrelated to deploys.
