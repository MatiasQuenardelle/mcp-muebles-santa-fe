import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/session'
import { leerContacto, redactar } from '@/lib/seguimientos/servidor'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ERROR = 'No se pudo generar la sugerencia. Probá de nuevo.'

// "Sugerir respuesta" del chat: el mismo asesor que Seguimientos (portado de Nubera).
export async function POST(request: Request) {
  const user = await requireAdmin(request)
  if (!user) {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  }

  const body = (await request.json().catch(() => null)) as { conversationId?: unknown } | null
  const conversationId = typeof body?.conversationId === 'string' ? body.conversationId : ''
  if (!UUID_RE.test(conversationId)) {
    return NextResponse.json({ error: 'Id inválido.' }, { status: 400 })
  }
  const contacto = await leerContacto(conversationId, user)
  if (!contacto) {
    return NextResponse.json({ error: 'No se encontró ese chat de WhatsApp.' }, { status: 404 })
  }

  try {
    // Quien toca "Sugerir respuesta" ya decidió escribir: siempre vuelve un mensaje.
    const advice = await redactar(contacto, { forceMessage: true })
    return advice.mensaje
      ? NextResponse.json({ suggestion: advice.mensaje })
      : NextResponse.json({ error: ERROR }, { status: 502 })
  } catch (error) {
    console.error('[whatsapp] Sugerencia', error)
    return NextResponse.json({ error: ERROR }, { status: 502 })
  }
}
