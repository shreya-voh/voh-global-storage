# VOH Global Storage

Private storage for the Design & Media team. SharePoint is the active workspace. Finished projects are archived to AWS S3 Glacier Instant Retrieval. Users work through our own dashboard (Next.js + Node.js + PostgreSQL). Every employee with a company Microsoft account can use it. There is one role.

## Status

**Phase 0 — done.** **Phase 1 — AWS foundation created and verified** (account 654240962242, Mumbai): buckets, KMS key, IAM roles. Still to do on AWS: budget alerts, CloudTrail selector, CORS for the real website address.
**The application is fully built, with plain folders like a PC** (any name, any depth, any file type): API (folders, files, uploads with resume, downloads with cost check, archive of a whole local folder, usage summary; 139 tests with a simulated S3) and the Next.js dashboard (sign-in, Files, search, file page, archive a folder, downloads, activity, usage). Deployment files are in `deploy/`.
**Not yet proven:** a run against the real S3 (`pnpm smoke:s3`, needs the limited test key) and a real Microsoft sign-in (needs the Entra app).

## Documents

| File | What it is |
|---|---|
| `docs/00-concept-guide.html` | Approved concept (business decisions) |
| `docs/01-technical-implementation.html` | Technical blueprint, 30 sections, all phases |
| `docs/phase-0/phase-0-workbook.html` | Phase 0 answers, decision log, next steps |
| `docs/phase-1/phase-1-runbook.html` | Phase 1 step-by-step runbook (AWS setup) |
| `docs/02-deployment-guide.html` | Put it on a server and test it (Docker, Microsoft app, CORS, checklist) |
| `infrastructure/aws/` | AWS setup with the CLI: scripts, policies and `config.env.example`. **One environment only: prod.** Dry run by default (`APPLY=1` to create). Variables: `PREFIX`, `ENV`, `ACCOUNT_ID`, `BUCKET`, `LOGS_BUCKET`, `KEY_ID`, `KEY_ARN` |

## Run it locally

```bash
pnpm install
cp .env.example .env     # fill JWT_SECRET, VOH_INTERNAL_SECRETS, NEXTAUTH_SECRET, AZURE_AD_TENANT_ID
pnpm db:up               # PostgreSQL in Docker (port 5434)
pnpm db:deploy           # apply the migration
pnpm build
cd apps/api && pnpm dev  # API  http://localhost:4005  (GET /health)
cd apps/web && pnpm dev  # Web  http://localhost:3005  (GS_DEMO_SIGN_IN=true shows a demo sign-in box on a laptop)
pnpm test                # needs the database; set TEST_DATABASE_URL, see .env.example
```

## Deploy

See `docs/02-deployment-guide.html` and the `deploy/` folder (Dockerfiles, compose file, env template, Nginx example).

## Plan

The planned layout (pnpm + Turborepo monorepo, same as VOH-Work-Assistant) is in Section 24 of the technical document. 

## Reserved names

| Item | Value |
|---|---|
| API port | 4005 |
| Web port | 3005 |
| Package scope | `@gs/*` |
| Ticket prefix | `GS-` |

Never put real secrets in this folder.
