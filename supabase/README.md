# Shared Supabase workspace

The initial `schema.sql` creates the inventory tables. After that, run
`shared-workspace-migration.sql` in the Supabase SQL Editor to assign existing
records to workspaces, update row-level security, and create the invite/merge
functions.

For an existing Supabase project, also run `ip-address-migration.sql` once to
add the optional IP address field to equipment. New installs already get this
column from `schema.sql`.

To sync and display monitor serial numbers in an existing Supabase project,
apply `migrations/20261203081000_equipment_monitor_serial_number.sql` with
`npx supabase db push` or the Supabase SQL Editor. New installs get the column
from `schema.sql`.

The migration preserves every existing record. Inviting an account with an
existing personal workspace moves its records into the inviting workspace.
If an area name or equipment identifier collides, the operation stops and
reports the conflict rather than deleting or merging records.

Deploy `functions/invite-member` as a Supabase Edge Function. It uses the
project's server-side `SUPABASE_SERVICE_ROLE_KEY`; never put that secret in
Electron or the renderer. Add the key in the Supabase Dashboard under Edge
Functions secrets, then deploy from the repository root with:

```powershell
supabase functions deploy invite-member
```

The function only adds/invites a user after verifying the caller is a workspace
administrator. It also lets a workspace administrator list the project's
registered accounts, showing their email, creation date, confirmation state,
and last sign-in. To let a newly invited user set their password, configure the
Supabase Auth invitation redirect to a page that supports accepting the invite;
this desktop app does not currently handle invitation links or password setup.

If the shared-workspace migration was run before its `service_role` grants were
added, apply these grants in the SQL Editor:

```sql
grant usage on schema public to service_role;
grant select, insert, update, delete on public.workspaces, public.workspace_members,
  public.areas, public.people, public.equipment, public.components, public.pending_notes to service_role;
grant execute on function public.merge_invited_member_workspace(uuid, uuid, uuid) to service_role;
```

## Public support reports

Apply `migrations/20261202140000_support_reports.sql` to the linked Supabase
project with `npx supabase db push`, or use the Supabase SQL Editor. This
migration creates `public.support_reports` and `public.support_staff`.
Anonymous and ordinary authenticated clients receive no table grants; report
reads and writes are performed only by the server-side Edge Function.

Deploy the support function from the repository root:

```powershell
supabase functions deploy support-reports
```

The function public POST action accepts reports without a user session. It
requires `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and
`SUPABASE_SERVICE_ROLE_KEY` as Edge Function secrets. Do not expose the
`SUPABASE_SERVICE_ROLE_KEY` in `VITE_*` variables or the web source.

To authorize a staff account for the support inbox, insert its auth user ID:

```sql
insert into public.support_staff (user_id, role)
values ('<AUTH_USER_UUID>', 'support')
on conflict (user_id) do update set role = excluded.role;
```

This is configuration data, not seed data. No support reports or sample staff
accounts are created by the scaffold.
