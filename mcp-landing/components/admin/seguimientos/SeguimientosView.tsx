'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { PESTANAS, filtrar, ordenar, type Pestana } from '@/lib/seguimientos/lista'
import type { Lead } from '@/lib/seguimientos/vencimientos'
import FilaSeguimiento from './FilaSeguimiento'

interface Props {
  leads: Lead[]
  pestana: Pestana
  pendientes: number
}

/**
 * Seguimientos: la IA lee cada chat de WhatsApp ya enfriado y deja anotado
 * cuándo conviene volver a escribir. Lo que quedó con algo nuevo se analiza solo
 * al abrir esta pantalla, en tandas (no hay cron).
 */
export default function SeguimientosView({ leads, pestana, pendientes }: Props) {
  const router = useRouter()
  const [busqueda, setBusqueda] = useState('')
  const [quedan, setQuedan] = useState(pendientes)
  const [analizando, setAnalizando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const arranco = useRef(false)
  // "Ahora" fijo por render: que una fila no salte de pestaña mientras la mirás.
  const now = useMemo(() => new Date(), [leads])

  async function analizar() {
    setAnalizando(true)
    setError(null)
    let restan = quedan
    for (let ronda = 0; ronda < 15 && restan > 0; ronda++) {
      try {
        const response = await fetch('/api/admin/seguimientos/analizar', { method: 'POST' })
        const data = (await response.json().catch(() => ({}))) as { quedan?: number; error?: string }
        if (!response.ok || data.quedan === undefined) {
          setError(data.error ?? 'No se pudo analizar. Probá de nuevo.')
          break
        }
        restan = data.quedan
        setQuedan(restan)
      } catch {
        setError('No se pudo conectar. Probá de nuevo.')
        break
      }
    }
    setAnalizando(false)
    router.refresh()
  }

  useEffect(() => {
    if (!arranco.current && pendientes > 0) {
      arranco.current = true
      void analizar()
    }
    // Solo al abrir la pantalla.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const conteos = useMemo(
    () => Object.fromEntries(PESTANAS.map((p) => [p.id, filtrar(leads, p.id, now).length])),
    [leads, now]
  )

  const termino = busqueda.trim().toLowerCase()
  const visibles = ordenar(filtrar(leads, pestana, now), now).filter(
    (lead) =>
      !termino ||
      (lead.name ?? '').toLowerCase().includes(termino) ||
      lead.phone.includes(termino.replace(/\D/g, '') || '∅') ||
      (lead.summary ?? '').toLowerCase().includes(termino)
  )

  return (
    <div>
      <div className="flex gap-1.5 overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {PESTANAS.map((p) => (
          <Link
            key={p.id}
            href={p.id === 'seguir' ? '/admin/seguimientos' : `/admin/seguimientos?f=${p.id}`}
            aria-current={p.id === pestana ? 'page' : undefined}
            className={`flex-shrink-0 text-xs font-semibold px-3 py-1.5 rounded-full border whitespace-nowrap ${
              p.id === pestana
                ? 'bg-brand-dark text-brand-gold border-brand-dark'
                : 'bg-white text-brand-muted border-brand-border'
            }`}
          >
            {p.label}
            {conteos[p.id] ? <span className="ml-1 opacity-70">{conteos[p.id]}</span> : null}
          </Link>
        ))}
      </div>

      <div className="flex gap-2 items-center mt-3 mb-3">
        <input
          type="search"
          value={busqueda}
          onChange={(event) => setBusqueda(event.target.value)}
          placeholder="Buscar por nombre, teléfono o resumen"
          aria-label="Buscar"
          className="flex-1 min-w-0 rounded-xl border border-brand-border bg-white px-3 py-2 text-base text-brand-dark outline-none focus:border-brand-gold"
        />
        {quedan > 0 || analizando ? (
          <button
            type="button"
            onClick={analizar}
            disabled={analizando}
            className="flex-shrink-0 min-h-11 rounded-xl bg-brand-dark text-brand-gold text-xs font-semibold px-3 disabled:opacity-70"
          >
            {analizando ? `Analizando… quedan ${quedan}` : `Analizar ${quedan}`}
          </button>
        ) : null}
      </div>
      {error ? <p className="text-xs text-red-700 mb-2">{error}</p> : null}

      {visibles.length === 0 ? (
        <p className="text-sm text-brand-muted text-center py-10">
          {pestana === 'ahora' ? 'No hay nadie para escribir ahora.' : 'No hay contactos en esta lista.'}
        </p>
      ) : (
        <ul className="space-y-2">
          {visibles.map((lead) => (
            <FilaSeguimiento key={lead.id} lead={lead} now={now} />
          ))}
        </ul>
      )}
    </div>
  )
}
