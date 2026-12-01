import { createClient, type User } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return json({ message: 'Method not allowed.' }, 405)

  const authorization = request.headers.get('Authorization')
  if (!authorization) return json({ message: 'Authentication is required.' }, 401)

  const url = Deno.env.get('SUPABASE_URL')
  const publicKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !publicKey || !serviceRoleKey) {
    return json({ message: 'The invitation function is missing Supabase server configuration.' }, 500)
  }

  const authClient = createClient(url, publicKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const adminClient = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data: userData, error: userError } = await authClient.auth.getUser()
  if (userError || !userData.user) return json({ message: userError?.message ?? 'Invalid session.' }, 401)

  let body: unknown
  try { body = await request.json() } catch {
    return json({ message: 'Request must contain valid JSON.' }, 400)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ message: 'Request must contain an email address.' }, 400)
  }
  const requestBody = body as Record<string, unknown>
  const actionValue = requestBody.action
  const action = typeof actionValue === 'string' ? actionValue : 'invite-member'
  if (action !== 'invite-member' && action !== 'list-accounts') {
    return json({ message: 'Unsupported invitation action.' }, 400)
  }

  const { data: inviterMembership, error: membershipError } = await adminClient
    .from('workspace_members')
    .select('workspace_id')
    .eq('user_id', userData.user.id)
    .eq('role', 'admin')
    .limit(1)
    .maybeSingle()
  if (membershipError) return json({ message: membershipError.message }, 500)
  if (!inviterMembership) return json({ message: 'Only workspace administrators can invite members.' }, 403)

  if (action === 'list-accounts') {
    try {
      const users = await listAllUsers(adminClient)
      return json({
        accounts: users.map((user) => ({
          id: user.id,
          email: user.email ?? null,
          createdAt: user.created_at,
          lastSignInAt: user.last_sign_in_at ?? null,
          emailConfirmedAt: user.email_confirmed_at ?? null,
        })),
      }, 200)
    } catch (error) {
      return json({ message: error instanceof Error ? error.message : String(error) }, 500)
    }
  }

  const emailValue = requestBody.email
  const email = typeof emailValue === 'string' ? emailValue.trim().toLowerCase() : ''
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ message: 'Enter a valid email address.' }, 400)
  }
  if (email === userData.user.email?.toLowerCase()) {
    return json({ message: 'You are already a member of this workspace.' }, 409)
  }

  let invitedUser: Awaited<ReturnType<typeof findUserByEmail>>
  let invitationSent = false
  try { invitedUser = await findUserByEmail(adminClient, email) } catch (error) {
    return json({ message: error instanceof Error ? error.message : String(error) }, 500)
  }
  if (!invitedUser) {
    const { data, error } = await adminClient.auth.admin.inviteUserByEmail(email)
    if (error) return json({ message: error.message }, 400)
    invitedUser = data.user
    invitationSent = true
  }
  if (!invitedUser) return json({ message: 'Supabase did not return the invited user.' }, 500)

  const { data: existingMemberships, error: existingMembershipError } = await adminClient
    .from('workspace_members')
    .select('workspace_id')
    .eq('user_id', invitedUser.id)
  if (existingMembershipError) return json({ message: existingMembershipError.message }, 500)

  if (existingMemberships.some((membership) => membership.workspace_id === inviterMembership.workspace_id)) {
    return json({ message: 'This account already belongs to the shared workspace.' }, 409)
  }

  if (existingMemberships.length) {
    if (existingMemberships.length !== 1) {
      return json({ message: 'This account belongs to multiple workspaces; an administrator must resolve that first.' }, 409)
    }
    const { error } = await adminClient.rpc('merge_invited_member_workspace', {
      source_workspace: existingMemberships[0].workspace_id,
      target_workspace: inviterMembership.workspace_id,
      member_user: invitedUser.id,
    })
    if (error) return json({ message: error.message }, 409)
  } else {
    const { error } = await adminClient.from('workspace_members').insert({
      workspace_id: inviterMembership.workspace_id,
      user_id: invitedUser.id,
      role: 'editor',
    })
    if (error) return json({ message: error.message }, 500)
  }

  return json({
    message: invitationSent ? `Invitation sent to ${email}.` : `${email} was added to the shared workspace.`,
  }, 200)
})

async function findUserByEmail(client: ReturnType<typeof createClient>, email: string) {
  for (let page = 1; page <= 50; page += 1) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw error
    const user = data.users.find((candidate) => candidate.email?.toLowerCase() === email)
    if (user) return user
    if (data.users.length < 1000) return null
  }
  throw new Error('Could not locate the account after checking 50,000 users.')
}

async function listAllUsers(client: ReturnType<typeof createClient>): Promise<User[]> {
  const users: User[] = []
  for (let page = 1; page <= 50; page += 1) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw error
    users.push(...data.users)
    if (data.users.length < 1000) return users
  }
  throw new Error('Could not list all accounts after checking 50,000 users.')
}

function json(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
