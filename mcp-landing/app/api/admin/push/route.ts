import { NextResponse } from 'next/server'
import { borrarSuscripcion, guardarSuscripcion, tieneSuscripcion } from '@/lib/push/servidor'
import { requireAdmin } from '@/lib/session'

export const dynamic = 'force-dynamic'

// GET ?endpoint=…: si el servidor todavía tiene ese celular (borra los muertos).
export async function GET(request: Request) {
  const user = await requireAdmin(request)
  if (!user) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  const endpoint = new URL(request.url).searchParams.get('endpoint')
  return NextResponse.json({ subscribed: endpoint ? await tieneSuscripcion(user.id, endpoint) : false })
}

function leerSuscripcion(body: unknown) {
  const b = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null
  const endpoint = typeof b?.endpoint === 'string' ? b.endpoint : ''
  const p256dh = typeof b?.keys?.p256dh === 'string' ? b.keys.p256dh : ''
  const auth = typeof b?.keys?.auth === 'string' ? b.keys.auth : ''
  if (!endpoint.startsWith('https://') || endpoint.length > 1000 || !p256dh || !auth) return null
  return { endpoint, p256dh, auth }
}

export async function POST(request: Request) {
  const user = await requireAdmin(request)
  if (!user) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  const sub = leerSuscripcion(await request.json().catch(() => null))
  if (!sub) return NextResponse.json({ error: 'Suscripción inválida.' }, { status: 400 })
  await guardarSuscripcion(user.id, sub)
  return NextResponse.json({ ok: true })
}

export async function DELETE(request: Request) {
  const user = await requireAdmin(request)
  if (!user) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  const body = (await request.json().catch(() => null)) as { endpoint?: unknown } | null
  if (typeof body?.endpoint === 'string') await borrarSuscripcion(user.id, body.endpoint)
  return NextResponse.json({ ok: true })
}
