'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { patchConversation, postActivity, send } from '@/lib/adminApi'
import { addDaysKey } from '@/lib/adminFormat'

const PROXIMAS = [
  { label: 'Mañana', days: 1 },
  { label: 'En 3 días', days: 3 },
  { label: 'En 1 semana', days: 7 },
]

/**
 * Lo que hay que hacer ahora, con un toque: copiar el mensaje de seguimiento o
 * dejar registrada la llamada. Registrar la llamada también cierra el "Pidió que
 * lo llamen" y el seguimiento de hoy, así el chat sale de la cola, y ofrece agendar
 * la próxima.
 */
export default function SiguientePaso({
  id,
  mensaje,
  proximoPaso,
  atenderAlLlamar,
  seguimientoDeHoy,
}: {
  id: string
  mensaje: string
  proximoPaso: string | null
  atenderAlLlamar: boolean
  seguimientoDeHoy: boolean
}) {
  const router = useRouter()
  const [copiado, setCopiado] = useState(false)
  const [llamada, setLlamada] = useState<'no' | 'guardando' | 'lista'>('no')
  const [proxima, setProxima] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function copiar() {
    setError(null)
    try {
      await navigator.clipboard.writeText(mensaje)
      setCopiado(true)
      setTimeout(() => setCopiado(false), 2000)
    } catch {
      setError('No se pudo copiar. Mantené apretado el mensaje para copiarlo.')
    }
  }

  async function registrar() {
    setLlamada('guardando')
    setError(null)
    const fallo =
      (await postActivity(id, 'llamada', null)) ??
      (atenderAlLlamar
        ? await send('POST', '/api/admin/whatsapp/atencion', { conversationId: id })
        : null) ??
      (seguimientoDeHoy
        ? await patchConversation(id, { follow_up_on: null, follow_up_note: null })
        : null)
    if (fallo) {
      setLlamada('no')
      setError(fallo)
      return
    }
    setLlamada('lista')
    router.refresh()
  }

  async function agendar(label: string, days: number) {
    setError(null)
    const fallo = await patchConversation(id, {
      follow_up_on: addDaysKey(days),
      follow_up_note: 'Volver a llamar',
    })
    if (fallo) {
      setError(fallo)
      return
    }
    setProxima(label)
    router.refresh()
  }

  return (
    <section className="rounded-2xl border border-brand-gold/60 bg-brand-gold/10 p-4">
      <h2 className="text-sm font-semibold text-brand-dark">Siguiente paso</h2>
      {proximoPaso ? <p className="mt-0.5 text-sm text-brand-dark/85">{proximoPaso}</p> : null}
      <p className="mt-2.5 select-text whitespace-pre-wrap rounded-xl bg-white px-3 py-2 text-sm leading-relaxed text-brand-dark/85">
        {mensaje}
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          onClick={copiar}
          className="min-h-11 flex-1 rounded-xl bg-brand-dark px-3 text-sm font-semibold text-brand-gold"
        >
          {copiado ? '✓ Copiado' : 'Copiar seguimiento'}
        </button>
        <button
          type="button"
          onClick={registrar}
          disabled={llamada !== 'no'}
          className="min-h-11 flex-1 rounded-xl border border-brand-border bg-white px-3 text-sm font-semibold text-brand-dark disabled:opacity-70"
        >
          {llamada === 'lista' ? '✓ Llamada registrada' : llamada === 'guardando' ? 'Guardando…' : '☎ Registrar llamada'}
        </button>
      </div>
      {llamada === 'lista' ? (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-brand-dark">¿Volver a llamar?</span>
          {PROXIMAS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => agendar(p.label, p.days)}
              className={`min-h-9 rounded-full border px-3 text-xs font-semibold ${
                proxima === p.label
                  ? 'border-brand-dark bg-brand-dark text-brand-gold'
                  : 'border-brand-border bg-white text-brand-dark'
              }`}
            >
              {proxima === p.label ? `✓ ${p.label}` : p.label}
            </button>
          ))}
        </div>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-xs text-red-700">{error}</p> : null}
    </section>
  )
}
