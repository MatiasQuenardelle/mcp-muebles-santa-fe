'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { send } from '@/lib/adminApi'

/** "Te necesitan": el motivo arriba del chat y el botón para darlo por atendido. */
export default function AtencionBanner({
  conversationId,
  motivo,
  nota,
}: {
  conversationId: string
  motivo: string
  nota: string | null
}) {
  const router = useRouter()
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function atendido() {
    setOcupado(true)
    const fallo = await send('POST', '/api/admin/whatsapp/atencion', { conversationId })
    setOcupado(false)
    if (fallo) {
      setError(fallo)
      return
    }
    router.refresh()
  }

  return (
    <div className="rounded-xl border border-red-300 bg-red-50 px-3 py-2.5 flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-red-900">🙋 Te necesitan: {motivo}</p>
        {nota ? <p className="text-xs text-red-900/80 mt-0.5">Nota del bot: {nota}</p> : null}
        {error ? <p className="text-xs text-red-700 mt-1">{error}</p> : null}
      </div>
      <button
        type="button"
        onClick={atendido}
        disabled={ocupado}
        className="flex-shrink-0 min-h-9 rounded-lg bg-white border border-red-300 px-3 text-xs font-semibold text-red-900 disabled:opacity-60"
      >
        {ocupado ? '…' : 'Ya lo atendí'}
      </button>
    </div>
  )
}
