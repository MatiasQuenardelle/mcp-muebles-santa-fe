import { NextResponse } from 'next/server'
import { getConversation } from '@/lib/db'
import { requireAdmin } from '@/lib/session'
import { limpiarAtencion } from '@/lib/whatsapp/db'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// "Ya lo atendí": saca el chat de "Te necesitan".
export async function POST(request: Request) {
  const user = await requireAdmin(request)
  if (!user) {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  }
  const body = (await request.json().catch(() => null)) as { conversationId?: unknown } | null
  const id = typeof body?.conversationId === 'string' ? body.conversationId : ''
  if (!UUID_RE.test(id) || !(await getConversation(id, user))) {
    return NextResponse.json({ error: 'No se encontró ese chat.' }, { status: 404 })
  }
  await limpiarAtencion(id)
  return NextResponse.json({ ok: true })
}
