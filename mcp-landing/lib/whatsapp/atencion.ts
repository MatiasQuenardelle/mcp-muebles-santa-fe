// "Te necesitan": cuándo un chat que atendía el bot quedó esperando a una
// persona. Portado de zapia-cloudflare (src/lib/attention-core.ts), sin el
// sondeo por cron ni los avisos fuera del panel. Sin base ni red: `npm test`.

export const MOTIVOS_ATENCION = {
  handoff: 'El bot pasó el chat a una persona',
  bucle: 'Se frenó el bot: parecía otro bot',
  llamada: 'Pidió que lo llamen: llamar, registrar y cerrar',
} as const

/**
 * El bot sacó la franja para llamar al cliente: el motivo del handoff empieza con
 * "LLAMADA:" (lo pide el prompt). Devuelve lo que sigue, o null si no es eso.
 */
export function pedidoDeLlamada(reason: string | undefined): string | null {
  const match = reason?.match(/^\s*\**\s*llamada\s*\**\s*:\s*([\s\S]+)/i)
  return match ? recortar(match[1]) || null : null
}

export interface HandoffKapso {
  workflowId: string
  /** Id de la charla en Kapso: el evento no trae el teléfono. */
  conversationId: string
  /** Lo que dijo el bot al pasar el chat, si dijo algo. */
  reason?: string
  /** "agent_tool" si el bot pidió una persona; "action_step" si fue un nodo del workflow. */
  source?: string
}

function texto(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}

/** `workflow.execution.handoff`, que llega por el webhook de proyecto de Kapso. */
export function leerHandoff(payload: Record<string, unknown>): HandoffKapso | null {
  const workflowId = texto(payload.workflow_id)
  const conversationId = texto(payload.whatsapp_conversation_id)
  if (!workflowId || !conversationId) {
    return null
  }
  const handoff =
    payload.handoff && typeof payload.handoff === 'object'
      ? (payload.handoff as Record<string, unknown>)
      : {}
  return { workflowId, conversationId, reason: texto(handoff.reason), source: texto(handoff.source) }
}

/**
 * El nodo "Control humano" del workflow corre en cada mensaje de un chat en
 * SUGGEST u OFF: ese handoff es a propósito y no es noticia.
 */
export function esHandoffDeRuteo(source: string | undefined): boolean {
  return source === 'action_step'
}

/** Una línea, sin espacios de más, cortada en un largo que se lea. */
export function recortar(text: string | null | undefined, max = 200): string {
  const linea = (text ?? '').replace(/\s+/g, ' ').trim()
  return linea.length <= max ? linea : `${linea.slice(0, max - 1).trimEnd()}…`
}
