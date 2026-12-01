import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/session'
import {
  archivar,
  descartar,
  elegirMomento,
  leerContacto,
  ponerTemperatura,
  programar,
  reanalizar,
  redactar,
} from '@/lib/seguimientos/servidor'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const AJUSTES = ['corto', 'completo', 'otro'] as const
const TEMPERATURAS = ['caliente', 'tibio', 'frio']
const MAX_MENSAJE = 4000

type Body = Record<string, unknown>

const texto = (value: unknown, max = MAX_MENSAJE) =>
  typeof value === 'string' ? value.slice(0, max) : null

function fechaValida(value: unknown): Date | null | undefined {
  if (value === null) return null
  if (typeof value !== 'string') return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

/**
 * Una sola ruta para las acciones de una fila de Seguimientos. `accion`:
 * analizar · redactar · momento · programar · descartar · archivar · temperatura.
 */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const user = await requireAdmin(request)
  if (!user) {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  }
  if (!UUID_RE.test(params.id)) {
    return NextResponse.json({ error: 'Id inválido.' }, { status: 400 })
  }
  const contacto = await leerContacto(params.id, user)
  if (!contacto) {
    return NextResponse.json({ error: 'No se encontró ese chat.' }, { status: 404 })
  }
  const body = ((await request.json().catch(() => null)) ?? {}) as Body

  try {
    switch (body.accion) {
      case 'analizar':
        await reanalizar(contacto.id, user)
        return NextResponse.json({ ok: true })

      case 'redactar': {
        const writeFor = fechaValida(body.writeFor) ?? null
        const advice = await redactar(contacto, {
          adjust: AJUSTES.find((a) => a === body.adjust) ?? null,
          instruction: texto(body.instruction, 500),
          previousMessage: texto(body.previousMessage),
          editMessage: texto(body.editMessage),
          forceMessage: body.forceMessage === true,
          writeFor,
        })
        // El mensaje queda guardado como borrador: se ve en la lista y no se pierde.
        if (advice.mensaje) {
          await programar(contacto.id, {
            draft: advice.mensaje,
            ...(writeFor ? { scheduledAt: writeFor } : {}),
          })
        }
        return NextResponse.json({ advice })
      }

      case 'momento': {
        const momento = await elegirMomento(contacto, texto(body.draft))
        return NextResponse.json({ at: momento.at.toISOString(), reason: momento.reason })
      }

      case 'programar': {
        const scheduledAt = fechaValida(body.scheduledAt)
        const draft = body.draft === undefined ? undefined : texto(body.draft)?.trim() || null
        if (scheduledAt === undefined && draft === undefined) {
          return NextResponse.json({ error: 'Nada para guardar.' }, { status: 400 })
        }
        await programar(contacto.id, {
          ...(scheduledAt !== undefined ? { scheduledAt } : {}),
          ...(draft !== undefined ? { draft } : {}),
        })
        return NextResponse.json({ ok: true })
      }

      case 'descartar':
        await descartar(contacto.id)
        return NextResponse.json({ ok: true })

      case 'archivar':
        await archivar(contacto.id, body.archivado !== false)
        return NextResponse.json({ ok: true })

      case 'temperatura': {
        const t = typeof body.temperatura === 'string' && TEMPERATURAS.includes(body.temperatura)
          ? body.temperatura
          : null
        await ponerTemperatura(contacto.id, t)
        return NextResponse.json({ ok: true })
      }

      default:
        return NextResponse.json({ error: 'Acción desconocida.' }, { status: 400 })
    }
  } catch (error) {
    console.error('[seguimientos]', body.accion, error)
    return NextResponse.json(
      { error: 'La IA no pudo hacerlo esta vez. Probá de nuevo en un momento.' },
      { status: 502 }
    )
  }
}
