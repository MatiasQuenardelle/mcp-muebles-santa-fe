// Cuándo vence un seguimiento. Portado de zapia-cloudflare (src/lib/leads-due.ts):
// lo usan la lista (navegador) y el contador de la pestaña (servidor), así el
// número y el "Ahora" de la lista nunca se contradicen. Sin base ni red.

/** Una fila de Seguimientos, ya calculada en el servidor. Fechas en ISO. */
export interface Lead {
  id: string
  name: string | null
  phone: string
  status: string | null
  temperature: string | null
  /** La IA eligió la temperatura (null si la puso una persona). */
  temperatureAi: string | null
  temperatureOwner: string | null
  summary: string | null
  nextStep: string | null
  /** La fecha que propuso la IA. */
  followUpAt: string | null
  /** La fecha que puso una persona: le gana a la de la IA. */
  scheduledAt: string | null
  draft: string | null
  /** El cliente escribió después de que se programó y nadie le contestó. */
  customerWaiting: boolean
  /** Hay algo para hacer según el análisis. */
  pending: boolean
  archived: boolean
  /** Ya compró (etapa "ganado"): soporte, no venta. */
  customer: boolean
  stage: string
  lastInboundAt: string | null
  lastOutboundAt: string | null
  assignedName: string | null
  analyzedAt: string | null
}

/** There's a follow-up to do: a date the owner set, or one the analysis proposed. */
export function isPending(lead: Lead): boolean {
  return !!lead.scheduledAt || lead.pending;
}

/** When to write: the owner's date wins over the analysis'. */
export function writeAt(lead: Lead): string | null {
  return lead.scheduledAt ?? lead.followUpAt;
}

/** A pending follow-up whose time has come. */
export function isDue(lead: Lead, now: Date): boolean {
  if (lead.scheduledAt) return lead.customerWaiting || new Date(lead.scheduledAt) <= now;
  if (!lead.pending) return false;
  return lead.status === "responder" || !lead.followUpAt || new Date(lead.followUpAt) <= now;
}

/** Nobody wrote, on either side, in this long: the lead goes to "Para retomar". */
export const DORMANT_MS = 14 * 86_400_000;

/**
 * An old chat (rescued from history, or one that died out): it waits in "Para retomar"
 * so it doesn't bury today's outreach. A date the owner sets or a new message brings it back.
 */
export function isDormant(lead: Lead, now: Date): boolean {
  if (lead.scheduledAt) return false;
  const { lastInboundAt: i, lastOutboundAt: o } = lead;
  const last = i && o ? (i > o ? i : o) : (i ?? o);
  return !!last && now.getTime() - new Date(last).getTime() >= DORMANT_MS;
}

/** How early the menu starts counting a follow-up, so there's time to get to it. */
export const DUE_SOON_MS = 30 * 60_000;

/**
 * Counts in the menu and on the phone: any sales lead, and a customer only for a message the
 * owner scheduled (an upsell from Seguimientos → Clientes).
 */
export function followsUp(lead: Lead, now: Date): boolean {
  return !lead.archived && (!lead.customer || !!lead.scheduledAt) && !isDormant(lead, now);
}

/** For the menu: due now or within the next half hour. */
export function isDueSoon(lead: Lead, now: Date): boolean {
  return followsUp(lead, now) && isDue(lead, new Date(now.getTime() + DUE_SOON_MS));
}
