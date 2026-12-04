import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
}

const allowedAreas = new Set(['Contabilidad', 'Ventas', 'Recursos Humanos', 'Operaciones'])
const allowedUrgency = new Set(['Alta', 'Media', 'Baja'])
const allowedStatus = new Set(['Pendiente', 'En revision', 'Resuelto'])
const submissionWindows = new Map<string, number[]>()
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  const url = Deno.env.get('SUPABASE_URL')
  const publicKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !publicKey || !serviceRoleKey) {
    return json({ error: { code: 'CONFIGURATION_ERROR', message: 'The support report service is missing server configuration.' } }, 500)
  }

  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  if (request.method === 'POST') {
    return createReport(request, admin)
  }

  if (request.method === 'GET') {
    const staff = await authenticateSupportStaff(request, url, publicKey, admin)
    if (!staff.ok) return staff.response
    const { data, error } = await admin
      .from('support_reports')
      .select('id,folio,area,requester_name,equipment_asset,urgency,description,status,created_at,updated_at')
      .order('created_at', { ascending: false })
      .limit(500)
    if (error) return json({ error: { code: 'DATABASE_ERROR', message: 'The reports could not be loaded.' } }, 500)
    return json({ reports: data ?? [] }, 200)
  }

  if (request.method === 'PATCH') {
    const staff = await authenticateSupportStaff(request, url, publicKey, admin)
    if (!staff.ok) return staff.response

    const statusMatch = new URL(request.url).pathname.match(/\/support-reports\/([^/?]+)\/status\/?$/)
    const id = statusMatch?.[1]
    if (!id || !uuidPattern.test(id)) {
      return json({ error: { code: 'VALIDATION_ERROR', message: 'A valid report identifier is required.' } }, 400)
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return json({ error: { code: 'VALIDATION_ERROR', message: 'A valid JSON body is required.' } }, 400)
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: { code: 'VALIDATION_ERROR', message: 'A valid JSON body is required.' } }, 400)
    }
    const status = (body as { status?: unknown }).status
    if (typeof status !== 'string' || !allowedStatus.has(status)) {
      return json({
        error: { code: 'VALIDATION_ERROR', message: 'The status must be Pendiente, En revision, or Resuelto.' },
      }, 400)
    }

    const { data, error } = await admin
      .from('support_reports')
      .update({ status })
      .eq('id', id)
      .select('id,folio,area,requester_name,equipment_asset,urgency,description,status,created_at,updated_at')
      .maybeSingle()
    if (error) return json({ error: { code: 'DATABASE_ERROR', message: 'The report could not be updated.' } }, 500)
    if (!data) return json({ error: { code: 'NOT_FOUND', message: 'The support report was not found.' } }, 404)
    return json({ report: data }, 200)
  }

  return json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.' } }, 405)
})

async function createReport(request: Request, admin: ReturnType<typeof createClient>): Promise<Response> {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || request.headers.get('x-real-ip')
    || 'unknown'
  const now = Date.now()
  const window = (submissionWindows.get(ip) ?? []).filter((timestamp) => now - timestamp < 10 * 60 * 1000)
  if (window.length >= 8) {
    submissionWindows.set(ip, window)
    return json({ error: { code: 'RATE_LIMITED', message: 'Demasiados reportes enviados. Intente de nuevo más tarde.' } }, 429)
  }
  window.push(now)
  submissionWindows.set(ip, window)

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json({ error: { code: 'VALIDATION_ERROR', message: 'A valid JSON body is required.' } }, 400)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: { code: 'VALIDATION_ERROR', message: 'A valid JSON body is required.' } }, 400)
  }

  const input = body as Record<string, unknown>
  const area = stringField(input.area)
  const name = stringField(input.name)
  const equipmentAsset = stringField(input.equipmentAsset)
  const urgency = stringField(input.urgency)
  const description = stringField(input.description)

  if (!allowedAreas.has(area) || name.length < 2 || name.length > 120 ||
    equipmentAsset.length < 1 || equipmentAsset.length > 120 ||
    !allowedUrgency.has(urgency) || description.length < 10 || description.length > 2000) {
    return json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Complete todos los campos con valores válidos.',
        details: {
          area: allowedAreas.has(area),
          name: name.length >= 2 && name.length <= 120,
          equipmentAsset: equipmentAsset.length >= 1 && equipmentAsset.length <= 120,
          urgency: allowedUrgency.has(urgency),
          description: description.length >= 10 && description.length <= 2000,
        },
      },
    }, 400)
  }

  const folio = await nextFolio(admin)
  if (!folio) return json({ error: { code: 'DATABASE_ERROR', message: 'The report folio could not be generated.' } }, 500)

  const { data, error } = await admin
    .from('support_reports')
    .insert({
      folio,
      area,
      requester_name: name,
      equipment_asset: equipmentAsset,
      urgency,
      description,
      status: 'Pendiente',
    })
    .select('id,status,created_at')
    .single()

  if (error || !data) {
    return json({ error: { code: 'DATABASE_ERROR', message: 'The support report could not be saved.' } }, 500)
  }
  return json({ id: data.id, status: data.status, created_at: data.created_at }, 201)
}

async function nextFolio(admin: ReturnType<typeof createClient>): Promise<string | null> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = `SOP-${Math.floor(1000 + Math.random() * 9000)}`
    const { data } = await admin
      .from('support_reports')
      .select('id')
      .eq('folio', candidate)
      .maybeSingle()
    if (!data) return candidate
  }
  return null
}

async function authenticateSupportStaff(
  request: Request,
  url: string,
  publicKey: string,
  admin: ReturnType<typeof createClient>,
): Promise<{ ok: true } | { ok: false; response: Response }> {
  const authorization = request.headers.get('Authorization')
  const accessToken = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]
  if (!accessToken) {
    return { ok: false, response: json({ error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' } }, 401) }
  }

  const userClient = createClient(url, publicKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: userData, error: userError } = await userClient.auth.getUser(accessToken)
  if (userError || !userData.user) {
    return { ok: false, response: json({ error: { code: 'UNAUTHENTICATED', message: 'The session is invalid or expired.' } }, 401) }
  }

  const { data: staff, error: staffError } = await admin
    .from('support_staff')
    .select('user_id,role')
    .eq('user_id', userData.user.id)
    .maybeSingle()
  if (staffError) {
    return { ok: false, response: json({ error: { code: 'DATABASE_ERROR', message: 'Support access could not be verified.' } }, 500) }
  }
  if (!staff) {
    return { ok: false, response: json({ error: { code: 'FORBIDDEN', message: 'Support review access is required.' } }, 403) }
  }
  return { ok: true }
}

function stringField(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function json(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
