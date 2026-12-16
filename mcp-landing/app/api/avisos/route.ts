import { NextResponse } from 'next/server'
import { procesarAvisos } from '@/lib/avisos/equipo'
import { iguales } from '@/lib/whatsapp/webhook'

export const dynamic = 'force-dynamic'

// La llama GitHub Actions cada 10 minutos (.github/workflows/avisos-panel.yml):
// el plan de Vercel solo permite un cron por día. Fuera de horario no hace nada.
export async function GET(request: Request) {
  const secreto = (process.env.CRON_SECRET ?? '').trim()
  const recibido = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!secreto || !iguales(secreto, recibido)) {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  }
  return NextResponse.json(await procesarAvisos())
}
