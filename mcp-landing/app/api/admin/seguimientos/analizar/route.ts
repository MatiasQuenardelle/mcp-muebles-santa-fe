import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/session'
import { analizarTanda } from '@/lib/seguimientos/servidor'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// El panel lo llama en tandas mientras queden chats con algo nuevo para leer.
export async function POST(request: Request) {
  const user = await requireAdmin(request)
  if (!user) {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  }
  try {
    return NextResponse.json(await analizarTanda(user))
  } catch (error) {
    console.error('[seguimientos] Tanda', error)
    return NextResponse.json({ error: 'No se pudo analizar. Probá de nuevo.' }, { status: 502 })
  }
}
