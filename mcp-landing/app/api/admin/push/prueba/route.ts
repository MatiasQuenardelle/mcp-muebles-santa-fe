import { NextResponse } from 'next/server'
import { avisarAlCelular } from '@/lib/push/servidor'
import { requireAdmin } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const user = await requireAdmin(request)
  if (!user) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  const llegaron = await avisarAlCelular(user.id, {
    title: 'Avisos activados',
    body: 'Así te va a llegar cuando te caiga un cliente o alguien pida que lo llamen.',
    url: '/admin/inicio',
    tag: 'prueba',
  })
  return NextResponse.json({ delivered: llegaron })
}
