// El estado de un chat de un vistazo. Sin base ni red: corre con `npm test`.

import { ventanaAbierta, type ModoBot } from './modo.ts'

export type ColorSemaforo = 'verde' | 'amarillo' | 'rojo'

export interface Semaforo {
  color: ColorSemaforo
  titulo: string
  detalle: string
}

const HORA = 3_600_000

function restante(ms: number): string {
  const minutos = Math.max(1, Math.floor(ms / 60_000))
  return minutos < 60 ? `${minutos} min` : `${Math.floor(minutos / 60)} h`
}

/**
 * Fuera de 24 h va primero: ahí no importa el bot, porque ni él ni el panel
 * pueden escribir.
 */
export function semaforo(
  general: ModoBot,
  override: ModoBot | null,
  ultimoEntrante: string | Date | null,
  ahora: number
): Semaforo {
  if (!ultimoEntrante || !ventanaAbierta(ultimoEntrante, ahora)) {
    return {
      color: 'rojo',
      titulo: 'Fuera de 24 h',
      detalle: 'Escribile desde la app de WhatsApp o llamalo.',
    }
  }
  const queda = `Quedan ${restante(new Date(ultimoEntrante).getTime() + 24 * HORA - ahora)} para escribirle desde acá.`
  if ((override ?? general) === 'AUTO') {
    return { color: 'verde', titulo: 'Bot activo', detalle: `Contesta solo. ${queda}` }
  }
  return override && general === 'AUTO'
    ? { color: 'amarillo', titulo: 'Pausado por humana', detalle: `Contestás vos. ${queda}` }
    : { color: 'amarillo', titulo: 'Bot sin contestar', detalle: `Contestás vos. ${queda}` }
}
