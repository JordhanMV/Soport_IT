import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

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
    return json({ message: 'The inventory function is missing Supabase server configuration.' }, 500)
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

  const { data: membership, error: membershipError } = await userClient
    .from('workspace_members')
    .select('workspace_id')
    .eq('user_id', userData.user.id)
    .limit(1)
    .maybeSingle()
  if (membershipError) return json({ message: membershipError.message }, 500)
  if (!membership) return json({ message: 'Your account is not a member of a shared inventory workspace.' }, 403)

  const { data: workspaceId, error: workspaceError } = await userClient.rpc('ensure_user_workspace')
  if (workspaceError) return json({ message: workspaceError.message }, 500)
  if (typeof workspaceId !== 'string') return json({ message: 'The shared inventory workspace could not be identified.' }, 500)

  try {
    const [areas, people, equipment, pendingNotes, maintenanceRecords] = await Promise.all([
      fetchWorkspaceRows(adminClient, 'areas', 'id,name', workspaceId, 'name'),
      fetchWorkspaceRows(adminClient, 'people', 'id,name,email,phone,status,area_id', workspaceId, 'name'),
      fetchWorkspaceRows(adminClient, 'equipment', 'id,asset_tag,device_type,laptop_brand,serial_number,purchase_date,supplier,purchase_price,warranty_expiry_date,ip_address,processor,memory_gb,graphics_card,disk_capacity_gb,disk_type,operating_system,status,person_id,maintenance_done,last_maintenance_date,notes', workspaceId, 'asset_tag'),
      fetchWorkspaceRows(adminClient, 'pending_notes', 'id,title,content,completed', workspaceId, 'created_at'),
      fetchWorkspaceRows(adminClient, 'maintenance_records', 'id,equipment_id,maintenance_date,maintenance_type,technician,description,cost,next_maintenance_date', workspaceId, 'maintenance_date'),
    ])
    return json({ areas, people, equipment, pendingNotes, maintenanceRecords }, 200)
  } catch (error) {
    return json({ message: error instanceof Error ? error.message : String(error) }, 500)
  }
})

async function fetchWorkspaceRows(
  client: SupabaseClient,
  table: string,
  columns: string,
  workspaceId: string,
  orderColumn: string,
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = []
  for (let page = 0; page < 50; page += 1) {
    const from = page * 1000
    const { data, error } = await client
      .from(table)
      .select(columns)
      .eq('workspace_id', workspaceId)
      .is('deleted_at', null)
      .order(orderColumn, { ascending: true })
      .range(from, from + 999)
    if (error) throw error
    if (!Array.isArray(data)) throw new Error(`Supabase returned an invalid response for ${table}.`)
    for (const item of data) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error(`Supabase returned an invalid row for ${table}.`)
      }
      rows.push(item as Record<string, unknown>)
    }
    if (data.length < 1000) return rows
  }
  throw new Error(`The inventory table ${table} contains more than 50,000 rows.`)
}

function json(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
