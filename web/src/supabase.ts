import { createClient } from '@supabase/supabase-js'

export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://khgqpszngxllwizwzncv.supabase.co'
export const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_r2vL2edYpRsaHC0BrBEaBg_LiPOSbcm'

export const supabaseConfigError = !supabaseUrl || !publishableKey
  ? 'Falta configurar la URL pública y la publishable key de Supabase.'
  : null

export const supabase = supabaseConfigError
  ? null
  : createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  })
