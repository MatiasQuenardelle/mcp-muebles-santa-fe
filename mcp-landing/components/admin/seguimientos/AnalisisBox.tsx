'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

const TEMPERATURAS: Record<string, string> = {
  caliente: 'Caliente',
  tibio: 'Tibio',
  frio: 'Frío',
  sin_datos: 'Sin datos',
}

const ESTADOS: Record<string, string> = {
  responder: 'Espera respuesta',
  seguir: 'Para seguir',
  esperando: 'Esperando al cliente',
  sin_venta: 'Sin venta en juego',
  ganado: 'Ganado',
  perdido: 'Perdido',
  sin_respuesta: 'Sin respuesta',
}

/** El análisis de Seguimientos en la ficha de un chat de WhatsApp. */
export default function AnalisisBox({
  conversationId,
  resumen,
  temperatura,
  estado,
  proximoPaso,
  seguirEl,
}: {
  conversationId: string
  resumen: string | null
  temperatura: string | null
  estado: string | null
  proximoPaso: string | null
  seguirEl: string | null
}) {
  const router = useRouter()
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function analizar() {
    setOcupado(true)
    setError(null)
    try {
      const response = await fetch(`/api/admin/seguimientos/${conversationId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accion: 'analizar' }),
      })
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string }
        setError(data.error ?? 'No se pudo analizar.')
      } else {
        router.refresh()
      }
    } catch {
      setError('No se pudo conectar. Probá de nuevo.')
    }
    setOcupado(false)
  }

  const cuando = seguirEl
    ? new Date(seguirEl).toLocaleString('es-AR', {
        timeZone: 'America/Argentina/Buenos_Aires',
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : null

  return (
    <section className="bg-white rounded-2xl border border-brand-border p-4">
      <div className="flex items-center gap-2 mb-2">
        <h2 className="text-sm font-semibold text-brand-dark flex-1">Seguimiento (IA)</h2>
        <button
          type="button"
          onClick={analizar}
          disabled={ocupado}
          className="text-xs font-semibold text-brand-dark underline disabled:opacity-60"
        >
          {ocupado ? 'Analizando…' : resumen ? 'Volver a analizar' : 'Analizar'}
        </button>
      </div>
      {resumen ? (
        <>
          <p className="text-sm text-brand-dark/85 leading-relaxed">{resumen}</p>
          <p className="text-xs text-brand-muted mt-2">
            {[temperatura ? TEMPERATURAS[temperatura] : null, estado ? ESTADOS[estado] : null, cuando ? `Escribirle: ${cuando}` : null]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {proximoPaso ? (
            <p className="text-sm text-brand-dark mt-2">
              <span className="font-semibold">Próximo paso: </span>
              {proximoPaso}
            </p>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-brand-muted">
          Todavía sin analizar. Se analiza solo cuando el chat lleva 20 minutos quieto y abrís
          Seguimientos.
        </p>
      )}
      <Link href="/admin/seguimientos" className="inline-block mt-3 text-xs font-semibold text-brand-dark underline">
        Ir a Seguimientos
      </Link>
      {error ? <p className="text-xs text-red-700 mt-2">{error}</p> : null}
    </section>
  )
}
