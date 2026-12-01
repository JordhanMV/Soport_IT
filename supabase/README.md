# Shared Supabase workspace

The initial `schema.sql` creates the inventory tables. After that, run
`shared-workspace-migration.sql` in the Supabase SQL Editor to assign existing
records to workspaces, update row-level security, and create the invite/merge
functions.

For an existing Supabase project, also run `ip-address-migration.sql` once to
add the optional IP address field to equipment. New installs already get this
column from `schema.sql`.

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
