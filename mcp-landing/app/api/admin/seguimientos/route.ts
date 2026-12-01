import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/session'
import { isDueSoon, listarSeguimientos } from '@/lib/seguimientos/servidor'

export const dynamic = 'force-dynamic'

// Para la insignia de la pestaña: cuántos vencen ahora o en la próxima media hora.
export async function GET(request: Request) {
  const user = await requireAdmin(request)
  if (!user) {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  }
  const now = new Date()
  const leads = await listarSeguimientos(user)
  return NextResponse.json({ vencidos: leads.filter((lead) => isDueSoon(lead, now)).length })
}
