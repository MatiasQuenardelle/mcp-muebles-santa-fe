'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { send } from '@/lib/adminApi'
import {
  HORAS,
  aInstante,
  cuando,
  diasDelSelector,
  partesLocales,
  principioDeMes,
  type Tramo,
} from '@/lib/seguimientos/lista'
import { writeAt, type Lead } from '@/lib/seguimientos/vencimientos'

const VENTANA_MS = 24 * 3_600_000

const COLOR_TEMPERATURA: Record<string, string> = {
  caliente: 'bg-red-500',
  tibio: 'bg-amber-400',
  frio: 'bg-sky-400',
  sin_datos: 'bg-gray-300',
}

const ETIQUETA_TEMPERATURA: Record<string, string> = {
  caliente: 'Caliente',
  tibio: 'Tibio',
  frio: 'Frío',
  sin_datos: 'Sin datos',
}

const COLOR_TRAMO: Record<Tramo, string> = {
  ya: 'bg-brand-green text-white',
  pronto: 'bg-brand-green/15 text-brand-green',
  hoy: 'bg-brand-gold/20 text-brand-dark',
  manana: 'bg-brand-cream text-brand-dark',
  semana: 'bg-brand-cream text-brand-muted',
  despues: 'bg-brand-cream text-brand-muted',
  nada: '',
}

interface Advice {
  mensaje: string
  motivo: string
  accion: string
  aviso: string | null
  reparo?: string | null
  esperarHasta: string | null
}

async function accion<T = Record<string, unknown>>(
  id: string,
  body: Record<string, unknown>
): Promise<{ data: T | null; error: string | null }> {
  try {
    const response = await fetch(`/api/admin/seguimientos/${id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = (await response.json().catch(() => ({}))) as T & { error?: string }
    return response.ok ? { data, error: null } : { data: null, error: data.error ?? 'No se pudo hacer.' }
  } catch {
    return { data: null, error: 'No se pudo conectar. Probá de nuevo.' }
  }
}

function whatsappLink(phone: string, text: string): string {
  const digits = phone.replace(/\D/g, '')
  const numero = /^54[1-8]\d{9}$/.test(digits) ? `549${digits.slice(2)}` : digits
  return `https://wa.me/${numero}?text=${encodeURIComponent(text)}`
}

export default function FilaSeguimiento({ lead, now }: { lead: Lead; now: Date }) {
  const router = useRouter()
  const [abierta, setAbierta] = useState(false)
  const [mensaje, setMensaje] = useState(lead.draft ?? '')
  const [consejo, setConsejo] = useState<Advice | null>(null)
  const [instruccion, setInstruccion] = useState('')
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [motivoMomento, setMotivoMomento] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)
  const programado = writeAt(lead)
  const inicial = programado ? partesLocales(programado) : null
  const [dia, setDia] = useState(inicial?.dia ?? '')
  const [hora, setHora] = useState(inicial?.hora ?? '10:00')
  const guardado = useRef(lead.draft ?? '')

  useEffect(() => {
    setMensaje(lead.draft ?? '')
    guardado.current = lead.draft ?? ''
  }, [lead.draft])

  // El borrador se guarda solo, a los 800 ms de dejar de escribir.
  useEffect(() => {
    if (mensaje === guardado.current) return
    const timer = setTimeout(async () => {
      const { error: fallo } = await accion(lead.id, { accion: 'programar', draft: mensaje })
      if (!fallo) guardado.current = mensaje
    }, 800)
    return () => clearTimeout(timer)
  }, [mensaje, lead.id])

  const momento = cuando(lead, now)
  const ventanaAbierta =
    !!lead.lastInboundAt && now.getTime() - new Date(lead.lastInboundAt).getTime() < VENTANA_MS
  const temperatura = lead.temperature ?? 'sin_datos'

  async function hacer(nombre: string, body: Record<string, unknown>, refrescar = true) {
    setOcupado(nombre)
    setError(null)
    const resultado = await accion(lead.id, body)
    setOcupado(null)
    if (resultado.error) {
      setError(resultado.error)
      return null
    }
    if (refrescar) router.refresh()
    return resultado.data
  }

  async function generar(extra: Record<string, unknown> = {}) {
    const futuro = programado && new Date(programado) > now ? programado : null
    const data = await hacer(
      'generar',
      {
        accion: 'redactar',
        writeFor: futuro,
        previousMessage: mensaje || null,
        editMessage: instruccion.trim() ? mensaje || null : null,
        instruction: instruccion.trim() || null,
        ...extra,
      },
      false
    )
    const advice = (data as { advice?: Advice } | null)?.advice
    if (!advice) return
    setConsejo(advice)
    if (advice.mensaje) {
      setMensaje(advice.mensaje)
      guardado.current = advice.mensaje
      setInstruccion('')
    }
    router.refresh()
  }

  async function programarEn(diaElegido: string, horaElegida: string) {
    setDia(diaElegido)
    setHora(horaElegida)
    await hacer('programar', { accion: 'programar', scheduledAt: aInstante(diaElegido, horaElegida) })
  }

  async function queElijaLaIa() {
    const data = (await hacer('momento', { accion: 'momento', draft: mensaje || null }, false)) as {
      at?: string
      reason?: string
    } | null
    if (!data?.at) return
    const partes = partesLocales(data.at)
    setMotivoMomento(data.reason ?? null)
    await programarEn(partes.dia, partes.hora)
  }

  async function enviar() {
    setOcupado('enviar')
    setError(null)
    const fallo = await send('POST', '/api/admin/whatsapp/enviar', { conversationId: lead.id, text: mensaje })
    setOcupado(null)
    if (fallo) {
      setError(fallo)
      return
    }
    router.refresh()
  }

  const dias = diasDelSelector(now)
  if (dia && !dias.some((d) => d.dia === dia)) {
    dias.push({ dia, label: dia.split('-').reverse().join('/') })
  }

  return (
    <li className="rounded-xl border border-brand-border bg-white">
      <button
        type="button"
        onClick={() => setAbierta(!abierta)}
        aria-expanded={abierta}
        className="w-full text-left px-3 py-2.5 flex gap-3 items-start"
      >
        <span
          className={`mt-1.5 h-2.5 w-2.5 rounded-full flex-shrink-0 ${COLOR_TEMPERATURA[temperatura] ?? 'bg-gray-300'}`}
          title={ETIQUETA_TEMPERATURA[temperatura]}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-sm text-brand-dark truncate">
              {lead.name ?? `+${lead.phone}`}
            </span>
            {lead.draft ? (
              <span className="text-[10px] font-semibold uppercase tracking-wide text-brand-green">
                Mensaje listo
              </span>
            ) : null}
            {lead.assignedName ? (
              <span className="text-[11px] text-brand-muted">· {lead.assignedName}</span>
            ) : null}
          </span>
          <span className="block text-xs text-brand-muted line-clamp-2">
            {lead.summary ?? 'Todavía sin analizar'}
          </span>
        </span>
        {momento.tramo !== 'nada' ? (
          <span
            className={`flex-shrink-0 text-[11px] font-semibold rounded-full px-2 py-1 whitespace-nowrap ${COLOR_TRAMO[momento.tramo]}`}
          >
            {momento.texto}
          </span>
        ) : null}
      </button>

      {abierta ? (
        <div className="px-3 pb-3 space-y-3 border-t border-brand-border pt-3">
          {lead.nextStep && lead.pending ? (
            <p className="text-sm text-brand-dark">
              <span className="font-semibold">Próximo paso: </span>
              {lead.nextStep}
            </p>
          ) : null}
          {lead.status === 'perdido' ? (
            <p className="text-xs text-brand-muted">El análisis lo dio por perdido.</p>
          ) : null}

          <div className="flex items-center gap-2 text-xs">
            <Link href={`/admin?c=${lead.id}`} className="font-semibold text-brand-dark underline">
              Ver chat
            </Link>
            <span className="text-brand-muted">+{lead.phone}</span>
            <span className="ml-auto relative">
              <button
                type="button"
                onClick={() => setMenu(!menu)}
                aria-label="Más acciones"
                className="min-h-9 min-w-9 rounded-lg border border-brand-border text-brand-dark font-bold"
              >
                ⋯
              </button>
              {menu ? (
                <span className="absolute right-0 top-10 z-10 w-56 rounded-xl border border-brand-border bg-white shadow-lg p-1 flex flex-col">
                  {lead.draft || lead.scheduledAt || lead.pending ? (
                    <MenuItem onClick={() => hacer('descartar', { accion: 'descartar' })}>
                      Ya lo envié / Descartar
                    </MenuItem>
                  ) : null}
                  {lead.archived ? (
                    <MenuItem onClick={() => hacer('archivar', { accion: 'archivar', archivado: false })}>
                      Recuperar
                    </MenuItem>
                  ) : (
                    <MenuItem onClick={() => hacer('archivar', { accion: 'archivar', archivado: true })}>
                      No me interesa
                    </MenuItem>
                  )}
                  <MenuItem onClick={() => hacer('analizar', { accion: 'analizar' })}>Volver a analizar</MenuItem>
                  {mensaje ? (
                    <MenuItem onClick={() => void navigator.clipboard?.writeText(mensaje)}>Copiar mensaje</MenuItem>
                  ) : null}
                  <span className="px-3 pt-2 pb-1 text-[11px] text-brand-muted">Temperatura</span>
                  {['caliente', 'tibio', 'frio'].map((t) => (
                    <MenuItem key={t} onClick={() => hacer('temperatura', { accion: 'temperatura', temperatura: t })}>
                      {ETIQUETA_TEMPERATURA[t]}
                      {lead.temperatureOwner === t ? ' ✓' : ''}
                    </MenuItem>
                  ))}
                  {lead.temperatureOwner ? (
                    <MenuItem onClick={() => hacer('temperatura', { accion: 'temperatura', temperatura: null })}>
                      Que decida la IA
                    </MenuItem>
                  ) : null}
                </span>
              ) : null}
            </span>
          </div>

          <div className="rounded-xl bg-brand-cream/60 p-2.5 space-y-2">
            <p className="text-xs font-semibold text-brand-dark">Cuándo escribirle</p>
            <div className="flex gap-2">
              <select
                value={dia}
                onChange={(event) => event.target.value && programarEn(event.target.value, hora)}
                aria-label="Día"
                className="flex-1 min-w-0 min-h-11 rounded-lg border border-brand-border bg-white px-2 text-base"
              >
                <option value="">{programado ? 'Elegí un día' : 'Sin programar'}</option>
                {dias.map((d) => (
                  <option key={d.dia} value={d.dia}>
                    {d.label}
                  </option>
                ))}
              </select>
              <select
                value={hora}
                onChange={(event) => (dia ? programarEn(dia, event.target.value) : setHora(event.target.value))}
                aria-label="Hora"
                className="w-24 min-h-11 rounded-lg border border-brand-border bg-white px-2 text-base"
              >
                {HORAS.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex gap-2 flex-wrap">
              <button
                type="button"
                disabled={!!ocupado}
                onClick={queElijaLaIa}
                className="min-h-9 rounded-lg border border-brand-border bg-white px-3 text-xs font-semibold text-brand-dark disabled:opacity-60"
              >
                {ocupado === 'momento' ? 'Pensando…' : 'Que elija la IA'}
              </button>
              <button
                type="button"
                disabled={!!ocupado}
                onClick={() => programarEn(principioDeMes(now), hora)}
                className="min-h-9 rounded-lg border border-brand-border bg-white px-3 text-xs font-semibold text-brand-dark disabled:opacity-60"
              >
                Principio de mes
              </button>
            </div>
            {motivoMomento ? <p className="text-xs text-brand-muted">{motivoMomento}</p> : null}
          </div>

          <div className="space-y-2">
            <textarea
              value={mensaje}
              onChange={(event) => setMensaje(event.target.value)}
              rows={mensaje.length > 120 ? 6 : 3}
              maxLength={4000}
              placeholder="El mensaje para mandarle"
              aria-label="Mensaje para el cliente"
              className="w-full resize-none rounded-xl border border-brand-border bg-white px-3 py-2 text-base text-brand-dark outline-none focus:border-brand-gold"
            />
            {consejo && !consejo.mensaje ? (
              <div className="rounded-lg bg-brand-cream p-2 text-xs text-brand-dark">
                <p>{consejo.motivo}</p>
                <button
                  type="button"
                  onClick={() => generar({ forceMessage: true })}
                  disabled={!!ocupado}
                  className="mt-1 font-semibold underline"
                >
                  Escribir igual
                </button>
              </div>
            ) : null}
            {consejo?.reparo ? <p className="text-xs text-brand-muted">Yo esperaría: {consejo.reparo}</p> : null}
            {consejo?.aviso ? <p className="text-xs text-amber-800">{consejo.aviso}</p> : null}
            <input
              type="text"
              value={instruccion}
              onChange={(event) => setInstruccion(event.target.value)}
              placeholder="Indicación para la IA (opcional): “decile que el lunes le paso el plano”"
              aria-label="Indicación para la IA"
              className="w-full rounded-lg border border-brand-border bg-white px-3 py-2 text-base text-brand-dark outline-none focus:border-brand-gold"
            />
            <div className="flex gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => generar()}
                disabled={!!ocupado}
                className="min-h-11 flex-1 rounded-xl border border-brand-border bg-white text-sm font-semibold text-brand-dark disabled:opacity-60"
              >
                {ocupado === 'generar' ? 'Escribiendo…' : mensaje ? 'Generar otro' : 'Generar mensaje'}
              </button>
              {ventanaAbierta ? (
                <button
                  type="button"
                  onClick={enviar}
                  disabled={!!ocupado || !mensaje.trim()}
                  className="min-h-11 flex-1 rounded-xl bg-brand-green text-sm font-semibold text-white disabled:opacity-60"
                >
                  {ocupado === 'enviar' ? 'Enviando…' : 'Enviar'}
                </button>
              ) : (
                <a
                  href={whatsappLink(lead.phone, mensaje)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-11 flex-1 rounded-xl bg-brand-green text-sm font-semibold text-white flex items-center justify-center"
                >
                  Abrir en WhatsApp
                </a>
              )}
            </div>
            {mensaje ? (
              <div className="flex gap-2">
                {(['corto', 'completo', 'otro'] as const).map((ajuste) => (
                  <button
                    key={ajuste}
                    type="button"
                    disabled={!!ocupado}
                    onClick={() => generar({ adjust: ajuste })}
                    className="text-xs font-semibold text-brand-muted underline disabled:opacity-60"
                  >
                    {ajuste === 'corto' ? 'Más corto' : ajuste === 'completo' ? 'Más completo' : 'Otro enfoque'}
                  </button>
                ))}
              </div>
            ) : null}
            {!ventanaAbierta ? (
              <p className="text-xs text-brand-muted">
                Pasaron más de 24 h desde su último mensaje: desde acá no se puede enviar. Abrilo en tu
                WhatsApp y después tocá ⋯ → “Ya lo envié”.
              </p>
            ) : null}
          </div>
          {error ? <p className="text-xs text-red-700">{error}</p> : null}
        </div>
      ) : null}
    </li>
  )
}

function MenuItem({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-left text-sm text-brand-dark px-3 py-2 rounded-lg hover:bg-brand-cream"
    >
      {children}
    </button>
  )
}
