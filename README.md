# Attendance Control

Attendance Control is a Cloudflare Worker application for administrator reporting and employee attendance. It uses vinext, React, D1, and private R2 evidence storage.

## Requirements

- Node.js `>=22.13.0`
- Cloudflare D1 binding named `DB`
- Private R2 binding named `EVIDENCE`

## Local setup

```bash
npm install
npm run dev
```

Admin sign-in uses a case-insensitive username, not the contact email. To set
the seeded Super Admin password on first sign-in, put the following in the
ignored `.dev.vars` file before starting the dev server:

```txt
ADMIN_BOOTSTRAP_USERNAME=superadmin
ADMIN_BOOTSTRAP_PASSWORD=<random password, minimum 12 characters>
```

No default password or signing secret exists. Create each employee PIN through the Super Admin/HR Admin employee form before mobile login.

## Production configuration

Required:

```txt
APP_ENV=production
ADMIN_BOOTSTRAP_USERNAME=superadmin
ADMIN_BOOTSTRAP_PASSWORD=<bootstrap secret; remove after credential creation>
FACE_VERIFICATION_URL=https://provider.example/verify
FACE_VERIFICATION_API_KEY=<provider secret>
EVIDENCE_RETENTION_DAYS=90
```

Native Android/iOS builds also require device attestation in production:

```txt
DEVICE_ATTESTATION_VERIFY_URL=https://provider.example/attest
DEVICE_ATTESTATION_API_KEY=<provider secret>
MOBILE_REQUIRE_DEVICE_ATTESTATION=true
```

Optional local enforcement flags:

```txt
MOBILE_REQUIRE_FACE_VERIFICATION=true
MOBILE_REQUIRE_DEVICE_ATTESTATION=true
```

The outlet editor uses OpenStreetMap tiles and a submit-based Indonesian location search. Set `LOCATION_SEARCH_URL` only when routing searches through a self-hosted or contracted Nominatim-compatible provider; otherwise the public Nominatim endpoint is used for low-volume admin searches.

Production attendance fails closed when the face provider or private R2 evidence binding is unavailable. Native clients fail closed when attestation is unavailable. Browser sessions use `HttpOnly`, `SameSite=Strict` cookies; native clients receive opaque access and rotating refresh tokens.

## Database and deployment

```bash
npm run db:generate
npm run build
npm start
```

Apply every SQL file in `drizzle/` to the target D1 database before serving traffic. `.openai/hosting.json` declares `DB` and `EVIDENCE` bindings. The custom Worker entry at `worker/index.ts` injects bindings into the application and adds CSP, HSTS, clickjacking, referrer, permissions, and MIME-sniffing headers.

Existing admin passwords are preserved. The seeded admin (`adm-1`) signs in as
`superadmin`; other existing accounts receive `admin-<rowid>` usernames that
Super Admins can view or change in **Daftar admin**.

Health check: `GET /api/health`. A `503` means D1, R2, or a production verification provider is unavailable.

Evidence retention: a Super Admin calls `POST /api/admin/maintenance/retention`. The endpoint deletes at most 1,000 expired evidence objects per call and records the action in the append-only audit log. Repeat while `hasMore` is true. Automate this call from an authenticated operations job.

## Backup and restore

- Export D1 before every migration and at least daily with the Cloudflare D1 export workflow.
- Enable R2 object versioning or replication appropriate to the deployment account.
- Encrypt backup artifacts, restrict operators, and test restoration quarterly in an isolated environment.
- Keep D1 and R2 snapshots from the same maintenance window so evidence references remain consistent.
- Never copy production face evidence into developer machines.

## Security operations

- Rotate provider and bootstrap secrets immediately after exposure.
- Disable an employee or reset its PIN to revoke all mobile sessions.
- Reset an admin password to revoke its current sessions.
- Review `audit_logs` for authentication, master-data, attendance-adjustment, attendance-submit, and retention events.
- Do not make the R2 evidence bucket public. Evidence is served only through the authenticated, outlet-scoped API.

## Verification commands

```bash
npx tsc --noEmit
npm run lint
npm test
npm audit
```

Both production and development dependency trees must remain at zero known vulnerabilities. The `esbuild` override keeps Drizzle Kit's legacy loader on the current patched compiler; verify `npm run db:generate` whenever that override changes.

Mobile API contract: `docs/mobile-attendance-api.md`. Machine-readable contract: `docs/openapi.yaml`.
