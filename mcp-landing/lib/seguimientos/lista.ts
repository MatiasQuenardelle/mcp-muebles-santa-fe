// Pestañas, orden y "cuándo escribir" de la lista de Seguimientos. Mismas reglas
// que el panel de Nubera (components/leads/leads-view.tsx y leads-list.tsx).
// Sin base ni red: corre en el navegador y en `npm test`.

import { isDormant, isDue, isPending, writeAt, type Lead } from './vencimientos.ts'

export const ZONA = 'America/Argentina/Buenos_Aires'

export const PESTANAS = [
  { id: 'seguir', label: 'Para seguir' },
  { id: 'ahora', label: 'Escribir ahora' },
  { id: 'caliente', label: 'Calientes' },
  { id: 'tibio', label: 'Tibios' },
  { id: 'frio', label: 'Fríos' },
  { id: 'retomar', label: 'Para retomar' },
  { id: 'todos', label: 'Ver todos' },
  { id: 'clientes', label: 'Clientes' },
  { id: 'descartados', label: 'Descartados' },
] as const
export type Pestana = (typeof PESTANAS)[number]['id']

export function esPestana(value: unknown): value is Pestana {
  return PESTANAS.some((p) => p.id === value)
}

/** Sin analizar todavía, pero el cliente escribió hace poco: igual vale mirarlo. */
const RECIENTE_MS = 3 * 86_400_000

export function valeSeguir(lead: Lead, now: Date): boolean {
  if (lead.archived || lead.customer) return false
  if (lead.scheduledAt || lead.draft || isPending(lead)) return true
  return (
    !lead.status &&
    !!lead.lastInboundAt &&
    now.getTime() - new Date(lead.lastInboundAt).getTime() < RECIENTE_MS
  )
}

export function filtrar(leads: Lead[], pestana: Pestana, now: Date): Lead[] {
  return leads.filter((lead) => {
    switch (pestana) {
      case 'seguir':
        return valeSeguir(lead, now) && !isDormant(lead, now)
      case 'ahora':
        return !lead.archived && !lead.customer && !isDormant(lead, now) && isDue(lead, now)
      case 'caliente':
      case 'tibio':
      case 'frio':
        return valeSeguir(lead, now) && !isDormant(lead, now) && lead.temperature === pestana
      case 'retomar':
        return valeSeguir(lead, now) && isDormant(lead, now)
      case 'todos':
        return !lead.archived && !lead.customer
      case 'clientes':
        return lead.customer && !lead.archived
      case 'descartados':
        return lead.archived
    }
  })
}

const RANGO_ESTADO: Record<string, number> = { responder: 0, seguir: 1, esperando: 2 }
const RANGO_TEMPERATURA: Record<string, number> = { caliente: 0, tibio: 1, sin_datos: 2, frio: 3 }

function ultimaActividad(lead: Lead): number {
  return Math.max(
    lead.lastInboundAt ? new Date(lead.lastInboundAt).getTime() : 0,
    lead.lastOutboundAt ? new Date(lead.lastOutboundAt).getTime() : 0
  )
}

/** Primero lo que vence (quien espera respuesta, después lo más caliente), después lo programado, después el resto. */
export function ordenar(leads: Lead[], now: Date): Lead[] {
  const grupo = (lead: Lead) => (isDue(lead, now) ? 0 : isPending(lead) ? 1 : 2)
  return [...leads].sort((a, b) => {
    const porGrupo = grupo(a) - grupo(b)
    if (porGrupo !== 0) return porGrupo
    if (grupo(a) === 0) {
      const porEstado = (RANGO_ESTADO[a.status ?? ''] ?? 9) - (RANGO_ESTADO[b.status ?? ''] ?? 9)
      if (porEstado !== 0) return porEstado
      const porTemp =
        (RANGO_TEMPERATURA[a.temperature ?? ''] ?? 9) - (RANGO_TEMPERATURA[b.temperature ?? ''] ?? 9)
      if (porTemp !== 0) return porTemp
    }
    if (grupo(a) === 1) {
      return new Date(writeAt(a) ?? 0).getTime() - new Date(writeAt(b) ?? 0).getTime()
    }
    return ultimaActividad(b) - ultimaActividad(a)
  })
}

export type Tramo = 'ya' | 'pronto' | 'hoy' | 'manana' | 'semana' | 'despues' | 'nada'

export interface Cuando {
  tramo: Tramo
  texto: string
}

function diaLocal(date: Date): string {
  return date.toLocaleDateString('en-CA', { timeZone: ZONA })
}

function hora(date: Date): string {
  return date.toLocaleTimeString('es-AR', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', hour12: false })
}

/** La insignia de cada fila: cuándo toca escribirle. */
export function cuando(lead: Lead, now: Date): Cuando {
  if (lead.scheduledAt && lead.customerWaiting) return { tramo: 'ya', texto: 'Ahora · te escribió' }
  if (!lead.scheduledAt && lead.pending && lead.status === 'responder') {
    return { tramo: 'ya', texto: 'Ahora · te espera' }
  }
  if (isDue(lead, now)) return { tramo: 'ya', texto: 'Escribir ya' }
  const at = writeAt(lead)
  if (!isPending(lead) || !at) return { tramo: 'nada', texto: '' }
  const date = new Date(at)
  const ms = date.getTime() - now.getTime()
  if (ms <= 30 * 60_000) return { tramo: 'pronto', texto: `En un rato · ${hora(date)}` }
  const hoy = diaLocal(now)
  const manana = diaLocal(new Date(now.getTime() + 86_400_000))
  const dia = diaLocal(date)
  if (dia === hoy) return { tramo: 'hoy', texto: `Hoy ${hora(date)}` }
  if (dia === manana) return { tramo: 'manana', texto: `Mañana ${hora(date)}` }
  if (ms < 7 * 86_400_000) {
    const nombre = date.toLocaleDateString('es-AR', { timeZone: ZONA, weekday: 'long' })
    return { tramo: 'semana', texto: `${nombre[0].toUpperCase()}${nombre.slice(1)} ${hora(date)}` }
  }
  return {
    tramo: 'despues',
    texto: date.toLocaleDateString('es-AR', { timeZone: ZONA, day: 'numeric', month: 'short' }),
  }
}

/**
 * "Principio de mes": el 1 del mes que viene, corrido al lunes si cae sábado o
 * domingo. Devuelve el día local YYYY-MM-DD.
 */
export function principioDeMes(now: Date): string {
  const [y, m] = diaLocal(now).split('-').map(Number)
  const primero = new Date(Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 1))
  const dow = primero.getUTCDay()
  if (dow === 6) primero.setUTCDate(3)
  if (dow === 0) primero.setUTCDate(2)
  return primero.toISOString().slice(0, 10)
}

/** Los días que ofrece el selector: hoy, los próximos 13 y saltos largos. */
export function diasDelSelector(now: Date): Array<{ dia: string; label: string }> {
  const base = diaLocal(now)
  const sumar = (n: number) => {
    const d = new Date(`${base}T12:00:00Z`)
    d.setUTCDate(d.getUTCDate() + n)
    return d.toISOString().slice(0, 10)
  }
  const etiqueta = (dia: string) =>
    new Date(`${dia}T12:00:00Z`).toLocaleDateString('es-AR', {
      timeZone: 'UTC',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    })
  const dias = Array.from({ length: 14 }, (_, n) => {
    const dia = sumar(n)
    return { dia, label: n === 0 ? 'Hoy' : n === 1 ? 'Mañana' : etiqueta(dia) }
  })
  return [
    ...dias,
    { dia: sumar(21), label: `En 3 semanas (${etiqueta(sumar(21))})` },
    { dia: sumar(30), label: `En 1 mes (${etiqueta(sumar(30))})` },
    { dia: sumar(42), label: `En 6 semanas (${etiqueta(sumar(42))})` },
  ]
}

/** Horas del selector, de 08:00 a 21:30 cada media hora. */
export const HORAS = Array.from({ length: 28 }, (_, i) => {
  const minutos = 8 * 60 + i * 30
  return `${String(Math.floor(minutos / 60)).padStart(2, '0')}:${String(minutos % 60).padStart(2, '0')}`
})

/** "2026-12-03" + "10:30" en hora argentina (UTC-3, sin horario de verano) → ISO. */
export function aInstante(dia: string, horaLocal: string): string {
  return new Date(`${dia}T${horaLocal}:00-03:00`).toISOString()
}

/** El día y la hora local de un instante, para precargar el selector. */
export function partesLocales(iso: string): { dia: string; hora: string } {
  const date = new Date(iso)
  return { dia: diaLocal(date), hora: hora(date) }
}
