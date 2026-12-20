import { semaforo, type ColorSemaforo } from '@/lib/whatsapp/semaforo'
import type { ModoBot } from '@/lib/whatsapp/modo'

const COLORES: Record<ColorSemaforo, { franja: string; luz: string }> = {
  verde: { franja: 'bg-emerald-50 border-emerald-200 text-emerald-900', luz: 'bg-emerald-500' },
  amarillo: { franja: 'bg-amber-50 border-amber-200 text-amber-900', luz: 'bg-amber-500' },
  rojo: { franja: 'bg-red-50 border-red-200 text-red-900', luz: 'bg-red-500' },
}

/** Fijo arriba del chat: quién contesta y si todavía se puede escribir desde acá. */
export default function EstadoChat({
  general,
  override,
  ultimoEntrante,
}: {
  general: ModoBot
  override: ModoBot | null
  ultimoEntrante: string | null
}) {
  const estado = semaforo(general, override, ultimoEntrante, Date.now())
  const color = COLORES[estado.color]
  return (
    <div
      role="status"
      className={`flex flex-shrink-0 items-center gap-2.5 border-b px-3 sm:px-4 py-2 ${color.franja}`}
    >
      <span aria-hidden className={`h-3 w-3 flex-shrink-0 rounded-full ${color.luz}`} />
      <p className="min-w-0 text-xs leading-snug">
        <strong className="text-sm font-semibold">{estado.titulo}</strong>
        <span className="opacity-80"> · {estado.detalle}</span>
      </p>
    </div>
  )
}
