# Integration Plan

## Backend
- Supabase Edge Function: `supabase/functions/support-reports/index.ts`
- Deploy: `supabase functions deploy support-reports`
- Server secrets: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- Never place `SUPABASE_SERVICE_ROLE_KEY` in web or Electron source.
- Public POST is anonymous. GET/PATCH require a Supabase staff session plus `public.support_staff`.

## Database
- Migration: `supabase/migrations/20261202140000_support_reports.sql`
- Mirror: `supabase/schema.sql`
- Tables: `public.support_reports`, `public.support_staff`
- Anonymous and ordinary authenticated table access is revoked; only `service_role` has server access.
- Do not create seed reports or seed support users.
- Add real staff IDs manually to `public.support_staff`.

## Frontend
- Public form: `web/src/components/SupportReport.tsx`
- Public route: `/reporte`
- Support inbox: `web/src/components/SupportInbox.tsx`
- Support route: `/reportes`
- Public form calls the Edge Function directly and never initializes Supabase or exposes database access.
- Build: `npm run build:web`
- Dev: `npm run dev:web`
- Deploy: `.github/workflows/deploy-web.yml`

## API inventory
- `GET /reporte` — public form
- `POST /functions/v1/support-reports` — public report submission
- `GET /functions/v1/support-reports` — authenticated support report list
- `PATCH /functions/v1/support-reports/:id/status` — authenticated support status update

## Integration results

- `2026-12-02`: Verified the migration files and added indexes for `created_at` and `status`.
- Removed the invalid revoke of `public.support_reports_id_seq` because `support_reports.id` is a UUID and has no sequence.
- Mirrored the support trigger and indexes in `supabase/schema.sql`.
- The public report form now sends the public publishable key as `apikey` and bearer credentials; it never sends or initializes access with the service-role key.
- No mock, seed, fixture, or demo support-report data was added or invoked.
- Typecheck passed; 25 Vitest tests passed; web and Electron builds passed.
- Frontend `/reporte` route returned `200` from the local Vite dev server.
- Applied migration `20261202140000_support_reports.sql` to the linked production Supabase project `NovaTCG` after explicit user authorization.
- Deployed `support-reports` Edge Function successfully; Supabase reports it as `ACTIVE` with gateway JWT verification disabled so anonymous report submissions reach the function.
- Fixed support authentication to validate the bearer token from the request with `auth.getUser(accessToken)`; deployed Edge Function version 2.
- Fixed support inbox loading to invoke `support-reports` with HTTP GET; the SDK defaults to POST when no method is specified.
- The inbox now reports the server's HTTP status/message and does not display the empty state when loading fails.
- Verified the migration dry-run reports no pending migrations.
- Smoke tests against the deployed function: anonymous GET returns HTTP 401; invalid public POST returns HTTP 400 with field validation details. Neither request creates a report.
- Read-only database check confirms both tables exist; current counts are 1 report and 1 authorized support staff account.
- Local `/reporte` and `/reportes` routes return HTTP 200.
- A valid production submission was not sent during validation to avoid creating an unsolicited test report.
- Docker Desktop did not start, so local Supabase emulation remains unavailable; it is not required for the deployed remote service.

## External actions required

- Deploy the updated web frontend to GitHub Pages before external reporters use the public URL.
- Provide authenticated staff credentials only when the restricted review endpoint is exercised; never share passwords with the assistant.

## Validation
- Run `npm run typecheck`
- Run `npm test`
- Run `npm run build:web`
- Run `npm run build`
