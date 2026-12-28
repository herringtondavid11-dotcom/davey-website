// login-activity: the signed-in user's recent sessions (device from the stored user agent).
// Approximate location comes from the current request headers only. No paid geolocation API.
// verify_jwt stays false; this function checks the caller itself.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { appCorsHeaders } from '../_shared/http.ts'

function locationFrom(req: Request): string | undefined {
  const city = req.headers.get('cf-ipcity') ?? req.headers.get('x-vercel-ip-city') ?? req.headers.get('x-city')
  const region = req.headers.get('cf-region') ?? req.headers.get('x-vercel-ip-country-region') ?? req.headers.get('x-region')
  const country = req.headers.get('cf-ipcountry') ?? req.headers.get('x-vercel-ip-country') ?? req.headers.get('x-country')
  const parts = [city, region, country].map((p) => p?.trim()).filter((p) => p && p !== 'XX' && p !== 'T1')
  return parts.length ? parts.join(', ') : undefined
}

function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (legacy) return legacy
  const keys = Deno.env.get('SUPABASE_SECRET_KEYS')
  if (keys) {
    const parsed = JSON.parse(keys) as Record<string, string>
    const first = parsed.default ?? Object.values(parsed)[0]
    if (first) return first
  }
  throw new Error('No Supabase service key in environment')
}

Deno.serve(async (req) => {
  const cors = appCorsHeaders(req.headers.get('Origin'))
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  const headers = { ...cors, 'Content-Type': 'application/json' }
  if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'method_not_allowed' }), { status: 405, headers })

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  })
  const { data: u } = await supabase.auth.getUser()
  if (!u.user) return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers })

  const key = serviceKey()
  const response = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/login_activity`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_user: u.user.id, p_limit: 20 }),
  })
  if (!response.ok) return new Response(JSON.stringify({ error: 'database_error' }), { status: 500, headers })
  const events = await response.json()
  const location = locationFrom(req)
  const country = req.headers.get('cf-ipcountry') ?? req.headers.get('x-vercel-ip-country') ?? undefined
  return new Response(JSON.stringify({ events: events ?? [], location, country }), { headers })
})
