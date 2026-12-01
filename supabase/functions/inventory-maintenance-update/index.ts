import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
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
    return json({ message: 'The maintenance function is missing Supabase server configuration.' }, 500)
  }

  const userClient = createClient(url, publicKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const adminClient = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data: userData, error: userError } = await userClient.auth.getUser()
  if (userError || !userData.user) return json({ message: userError?.message ?? 'Invalid session.' }, 401)

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json({ message: 'The request body must be valid JSON.' }, 400)
  }
  if (!isRecord(body) ||
    typeof body.equipmentId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.equipmentId)) {
    return json({ message: 'A valid equipment ID is required.' }, 400)
  }

  const updates: Record<string, string | boolean | null> = { updated_at: new Date().toISOString() }
  const hasMaintenanceUpdate = Object.prototype.hasOwnProperty.call(body, 'maintenanceDone')
  const hasIpUpdate = Object.prototype.hasOwnProperty.call(body, 'ipAddress')
  if (!hasMaintenanceUpdate && !hasIpUpdate) {
    return json({ message: 'Provide a maintenance status or an IP address to update.' }, 400)
  }
  if (hasMaintenanceUpdate) {
    if (typeof body.maintenanceDone !== 'boolean') {
      return json({ message: 'The maintenance status must be a boolean.' }, 400)
    }
    const lastMaintenanceDate = body.maintenanceDone ? body.lastMaintenanceDate ?? null : null
    if (lastMaintenanceDate !== null &&
      (typeof lastMaintenanceDate !== 'string' || !isDateOnly(lastMaintenanceDate))) {
      return json({ message: 'The maintenance date is invalid.' }, 400)
    }
    updates.maintenance_done = body.maintenanceDone
    updates.last_maintenance_date = lastMaintenanceDate
  }
  if (hasIpUpdate) {
    if (typeof body.ipAddress !== 'string' || body.ipAddress.trim().length > 255) {
      return json({ message: 'The IP address must be text with at most 255 characters.' }, 400)
    }
    updates.ip_address = body.ipAddress.trim()
  }

  const { data: membership, error: membershipError } = await adminClient
    .from('workspace_members')
    .select('workspace_id,role')
    .eq('user_id', userData.user.id)
    .order('role', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (membershipError) return json({ message: membershipError.message }, 500)
  if (!membership || (membership.role !== 'admin' && membership.role !== 'editor')) {
    return json({ message: 'Your account is not an editor of a shared inventory workspace.' }, 403)
  }

  const { data: equipment, error: updateError } = await adminClient
    .from('equipment')
    .update(updates)
    .eq('id', body.equipmentId)
    .eq('workspace_id', membership.workspace_id)
    .is('deleted_at', null)
    .select('id,ip_address,maintenance_done,last_maintenance_date')
    .maybeSingle()
  if (updateError) return json({ message: updateError.message }, 500)
  if (!equipment) return json({ message: 'The equipment was not found in your workspace.' }, 404)

  return json(equipment, 200)
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function json(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
