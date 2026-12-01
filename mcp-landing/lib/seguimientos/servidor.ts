// Server-only: Seguimientos contra la base y OpenAI. La lógica (qué analizar,
// cuándo vence, qué dice el prompt) está en los *-core.ts, portados de Nubera.

import { SITE_ID, db, type Viewer } from '@/lib/db'
import { MODELO_OPENAI, opcionesDeModelo } from '@/lib/modeloOpenAI'
import { WHATSAPP_PROMPT } from '@/lib/whatsapp/prompt.mjs'
import {
  LEAD_ANALYSIS_JSON_SCHEMA,
  LEAD_QUIET_MS,
  SEND_TIME_JSON_SCHEMA,
  buildLeadAnalysisMessages,
  buildSendTimeMessages,
  customerAwaitsReply,
  followUpBucket,
  isArchived,
  isClosingMessage,
  lastActivityAt,
  needsLeadAnalysis,
  ownerFollowUp,
  silenceOf,
  validateLeadAnalysis,
  validateSendTime,
  withoutAutoReplies,
  type RawLeadAnalysis,
  type RawSendTime,
  type SendTime,
} from './analisis-core.ts'
import {
  ADVISOR_JSON_SCHEMA,
  ADVISOR_TRANSCRIPT_LIMIT,
  ECHO_THRESHOLD,
  FORCED_ADVISOR_JSON_SCHEMA,
  buildAdvisorMessages,
  conversationState,
  draftMode,
  echoOfOurMessages,
  hasGarbledText,
  validateAdvice,
  type Advice,
  type AdvisorAdjust,
  type AdvisorInput,
  type AdvisorMessage,
  type RawAdvice,
} from './asesor-core.ts'
import { HORARIO_MCP } from './tiempo.ts'
import type { Lead } from './vencimientos.ts'

const NEGOCIO = 'MCP Muebles'
const TRANSCRIPCION = 40
/** De a cuántos chats analiza el panel por pedido (Vercel corta a los 10-60 s). */
export const TANDA_ANALISIS = 3

// ---------------------------------------------------------------------------
// Datos
// ---------------------------------------------------------------------------

interface FilaContacto {
  id: string
  name: string | null
  wa_phone: string
  status: string
  notes: string | null
  follow_up_note: string | null
  last_inbound_at: Date | null
  last_outbound_at: Date | null
  lead_resumen: string | null
  lead_temperatura: string | null
  lead_temperatura_duenio: string | null
  lead_estado: string | null
  lead_proximo_paso: string | null
  lead_seguir_el: Date | null
  lead_analizado_at: Date | null
  lead_basado_en_at: Date | null
  lead_descartado_at: Date | null
  lead_archivado_at: Date | null
  follow_up_at: Date | null
  follow_up_draft: string | null
  follow_up_set_at: Date | null
  assigned_name: string | null
}

const COLUMNAS = `
  id, name, wa_phone, status, notes, follow_up_note, last_inbound_at, last_outbound_at,
  lead_resumen, lead_temperatura, lead_temperatura_duenio, lead_estado, lead_proximo_paso,
  lead_seguir_el, lead_analizado_at, lead_basado_en_at, lead_descartado_at, lead_archivado_at,
  follow_up_at, follow_up_draft, follow_up_set_at,
  (select u.name from admin_users u where u.id = conversations.assigned_to) as assigned_name
`

function seesClause(param: number): string {
  return `($${param}::uuid is null or assigned_to = $${param}::uuid or assigned_to is null)`
}

function scopeOf(viewer: Viewer): string | null {
  return viewer.role === 'owner' ? null : viewer.id
}

/** Un contacto de WhatsApp que esta persona puede ver, o null. */
export async function leerContacto(id: string, viewer: Viewer): Promise<FilaContacto | null> {
  const sql = db()
  const rows = (await sql.query(
    `select ${COLUMNAS} from conversations
     where id = $1::uuid and site_id = $2 and wa_phone is not null and not is_demo and ${seesClause(3)}`,
    [id, SITE_ID, scopeOf(viewer)]
  )) as unknown as FilaContacto[]
  return rows[0] ?? null
}

/** La charla en el formato del análisis y del asesor: lo nuestro (bot o persona) es "outbound". */
export async function cargarCharla(conversationId: string, limite = TRANSCRIPCION): Promise<AdvisorMessage[]> {
  const sql = db()
  const rows = (await sql`
    select role, content, created_at, message_type from (
      select role, content, created_at, message_type, id
      from messages
      where conversation_id = ${conversationId}::uuid
      order by created_at desc, id desc
      limit ${limite}
    ) ultimos
    order by created_at asc, id asc
  `) as Array<{ role: string; content: string; created_at: Date; message_type: string | null }>
  return rows.map((m) => ({
    direction: m.role === 'user' ? 'inbound' : 'outbound',
    content: m.content,
    timestamp: new Date(m.created_at),
    type: m.message_type ?? 'text',
    aiGenerated: m.role === 'assistant',
  }))
}

// ---------------------------------------------------------------------------
// OpenAI
// ---------------------------------------------------------------------------

async function pedirJson<T>(opts: {
  schema: { name: string; strict: boolean; schema: unknown }
  system: string
  user: string
  temperature: number
  maxTokens: number
}): Promise<T> {
  const apiKey = (process.env.OPENAI_API_KEY ?? '').trim()
  if (!apiKey) {
    throw new Error('Falta OPENAI_API_KEY')
  }
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: MODELO_OPENAI,
      ...opcionesDeModelo(MODELO_OPENAI, { temperature: opts.temperature, maxTokens: opts.maxTokens }),
      response_format: { type: 'json_schema', json_schema: opts.schema },
      messages: [
        { role: 'system', content: opts.system },
        { role: 'user', content: opts.user },
      ],
    }),
    signal: AbortSignal.timeout(35_000),
  })
  if (!response.ok) {
    throw new Error(`OpenAI ${response.status}: ${await response.text()}`)
  }
  const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
  return JSON.parse(data.choices?.[0]?.message?.content ?? '') as T
}

// ---------------------------------------------------------------------------
// Análisis
// ---------------------------------------------------------------------------

function candidato(c: FilaContacto) {
  return {
    lastInboundAt: c.last_inbound_at ? new Date(c.last_inbound_at) : null,
    lastOutboundAt: c.last_outbound_at ? new Date(c.last_outbound_at) : null,
    leadBasedOnAt: c.lead_basado_en_at ? new Date(c.lead_basado_en_at) : null,
    leadArchivedAt: c.lead_archivado_at ? new Date(c.lead_archivado_at) : null,
    recontactOptOut: false,
    // Ya compró: soporte, no venta (como la etiqueta "cliente" de Nubera).
    tags: c.status === 'ganado' ? ['cliente'] : [],
  }
}

/** Los chats con algo nuevo para leer, los más recientes primero. */
async function pendientesDeAnalisis(viewer: Viewer | null, now: Date): Promise<FilaContacto[]> {
  const sql = db()
  const rows = (await sql.query(
    `select ${COLUMNAS} from conversations
     where site_id = $1 and wa_phone is not null and not is_demo
       and last_inbound_at is not null
       and coalesce(greatest(last_inbound_at, last_outbound_at), last_inbound_at) < $2::timestamptz
       and ${seesClause(3)}
     order by last_inbound_at desc
     limit 2000`,
    [SITE_ID, new Date(now.getTime() - LEAD_QUIET_MS).toISOString(), viewer ? scopeOf(viewer) : null]
  )) as unknown as FilaContacto[]
  return rows.filter((c) => needsLeadAnalysis(candidato(c), now))
}

export async function contarPendientesDeAnalisis(viewer: Viewer): Promise<number> {
  return (await pendientesDeAnalisis(viewer, new Date())).length
}

/**
 * Toma el chat para analizarlo: si dos pestañas piden a la vez, solo una lo
 * lee. Si falla, a los 2 minutos se puede volver a tomar.
 */
async function tomar(id: string): Promise<boolean> {
  const sql = db()
  const rows = (await sql`
    update conversations set lead_analizado_at = now()
    where id = ${id}::uuid
      and (lead_analizado_at is null or lead_analizado_at < now() - interval '2 minutes')
    returning id
  `) as unknown[]
  return rows.length > 0
}

export async function analizarContacto(c: FilaContacto, now = new Date()): Promise<boolean> {
  if (!(await tomar(c.id))) {
    return false
  }
  const sql = db()
  const actividad = lastActivityAt(candidato(c)) ?? now
  const messages = await cargarCharla(c.id)
  const humanos = withoutAutoReplies(messages)
  const ultimo = messages.at(-1)?.timestamp
  const basadoEn = ultimo && ultimo > actividad ? ultimo : actividad

  if (!humanos.some((m) => m.direction === 'inbound')) {
    await sql`
      update conversations set
        lead_temperatura = 'sin_datos', lead_estado = 'sin_respuesta',
        lead_resumen = 'Sólo contestó el mensaje automático de su WhatsApp; ninguna persona respondió todavía.',
        lead_proximo_paso = null, lead_seguir_el = null,
        lead_basado_en_at = ${basadoEn.toISOString()}::timestamptz
      where id = ${c.id}::uuid
    `
    return true
  }

  const { system, user } = buildLeadAnalysisMessages({
    businessName: NEGOCIO,
    businessPrompt: WHATSAPP_PROMPT,
    contactName: c.name,
    salesStage: c.status,
    notes: [c.notes, c.follow_up_note].filter(Boolean).join('\n') || null,
    messages,
    now,
    hours: HORARIO_MCP,
  })
  const raw = await pedirJson<RawLeadAnalysis>({
    schema: LEAD_ANALYSIS_JSON_SCHEMA,
    system,
    user,
    temperature: 0.2,
    maxTokens: 400,
  })
  const analisis = validateLeadAnalysis(raw, {
    now,
    hours: HORARIO_MCP,
    lastMessageIsOurs: conversationState(humanos, now).lastMessageIsOurs,
    silence: silenceOf(messages, now),
    messages,
  })

  await sql`
    update conversations set
      lead_temperatura = ${analisis.temperature},
      lead_estado = ${analisis.status},
      lead_resumen = ${analisis.summary},
      lead_proximo_paso = ${analisis.nextStep},
      lead_seguir_el = ${analisis.followUpAt?.toISOString() ?? null}::timestamptz,
      lead_basado_en_at = ${basadoEn.toISOString()}::timestamptz
    where id = ${c.id}::uuid
  `
  return true
}

/** Una tanda de los pendientes. Devuelve cuántos quedan después. */
export async function analizarTanda(viewer: Viewer, limite = TANDA_ANALISIS) {
  const now = new Date()
  const pendientes = await pendientesDeAnalisis(viewer, now)
  const tanda = pendientes.slice(0, limite)
  const resultados = await Promise.allSettled(tanda.map((c) => analizarContacto(c, now)))
  let errores = 0
  for (const r of resultados) {
    if (r.status === 'rejected') {
      errores++
      console.error('[seguimientos] Falló un análisis', r.reason)
    }
  }
  return { analizados: tanda.length - errores, errores, quedan: pendientes.length - tanda.length }
}

/** "Analizar" desde la ficha: lee el chat aunque no haya nada nuevo. */
export async function reanalizar(id: string, viewer: Viewer): Promise<boolean> {
  const c = await leerContacto(id, viewer)
  if (!c || !c.last_inbound_at) {
    return false
  }
  const sql = db()
  await sql`update conversations set lead_analizado_at = null where id = ${id}::uuid`
  return analizarContacto(c)
}

// ---------------------------------------------------------------------------
// La lista
// ---------------------------------------------------------------------------

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null)
const fecha = (d: Date | null | undefined) => (d ? new Date(d) : null)

function aLead(c: FilaContacto, now: Date): Lead {
  const lastInboundAt = fecha(c.last_inbound_at)
  const lastOutboundAt = fecha(c.last_outbound_at)
  const customer = c.status === 'ganado'
  const owner = ownerFollowUp({
    followUpDraft: c.follow_up_draft,
    followUpScheduledAt: fecha(c.follow_up_at),
    followUpSetAt: fecha(c.follow_up_set_at),
    lastInboundAt,
    lastOutboundAt,
  })
  const bucket = followUpBucket(
    {
      leadStatus: c.lead_estado,
      leadTemperature: c.lead_temperatura,
      leadFollowUpAt: fecha(c.lead_seguir_el),
      leadBasedOnAt: fecha(c.lead_basado_en_at),
      leadDismissedAt: fecha(c.lead_descartado_at),
      lastOutboundAt,
    },
    now
  )
  return {
    id: c.id,
    name: c.name,
    phone: c.wa_phone,
    status: c.lead_estado,
    temperature: c.lead_temperatura_duenio ?? c.lead_temperatura,
    temperatureAi: c.lead_temperatura,
    temperatureOwner: c.lead_temperatura_duenio,
    summary: c.lead_resumen,
    nextStep: c.lead_proximo_paso,
    followUpAt: iso(c.lead_seguir_el),
    scheduledAt: iso(owner?.scheduledAt),
    draft: owner?.draft ?? null,
    customerWaiting: owner?.customerWaiting ?? false,
    pending: !customer && bucket !== null,
    archived: isArchived({ leadArchivedAt: fecha(c.lead_archivado_at), lastInboundAt }),
    customer,
    stage: c.status,
    lastInboundAt: iso(lastInboundAt),
    lastOutboundAt: iso(lastOutboundAt),
    assignedName: c.assigned_name,
    analyzedAt: iso(c.lead_analizado_at),
  }
}

/**
 * "Dale, mil gracias" después de que se programó no adelanta el seguimiento a
 * "Escribir ya": si todo lo que escribió el cliente desde entonces son cierres,
 * no cuenta como que espera respuesta.
 */
async function ignorarCierres(leads: Lead[], filas: Map<string, FilaContacto>): Promise<void> {
  const esperando = leads.filter((l) => l.customerWaiting)
  if (esperando.length === 0) {
    return
  }
  const sql = db()
  await Promise.all(
    esperando.map(async (lead) => {
      const c = filas.get(lead.id)!
      const desde = [c.follow_up_set_at, c.last_outbound_at]
        .filter((d): d is Date => !!d)
        .map((d) => new Date(d))
        .sort((a, b) => b.getTime() - a.getTime())[0]
      const rows = (await sql`
        select content, message_type from messages
        where conversation_id = ${lead.id}::uuid and role = 'user'
          and created_at > ${(desde ?? new Date(0)).toISOString()}::timestamptz
      `) as Array<{ content: string; message_type: string | null }>
      if (
        rows.length > 0 &&
        rows.every((m) => (m.message_type ?? 'text') === 'text' && isClosingMessage(m.content))
      ) {
        lead.customerWaiting = false
      }
    })
  )
}

export async function listarSeguimientos(viewer: Viewer): Promise<Lead[]> {
  const sql = db()
  const now = new Date()
  const filas = (await sql.query(
    `select ${COLUMNAS} from conversations
     where site_id = $1 and wa_phone is not null and not is_demo
       and last_inbound_at is not null and ${seesClause(2)}
     order by greatest(last_inbound_at, last_outbound_at) desc nulls last
     limit 1000`,
    [SITE_ID, scopeOf(viewer)]
  )) as unknown as FilaContacto[]
  const leads = filas.map((c) => aLead(c, now))
  await ignorarCierres(leads, new Map(filas.map((c) => [c.id, c])))
  return leads
}

// ---------------------------------------------------------------------------
// Acciones de una persona
// ---------------------------------------------------------------------------

/** Programa la fecha y/o deja el mensaje listo. Siempre marca cuándo se tocó. */
export async function programar(id: string, cambios: { scheduledAt?: Date | null; draft?: string | null }) {
  const sql = db()
  const tocaFecha = cambios.scheduledAt !== undefined
  const tocaMensaje = cambios.draft !== undefined
  const at = cambios.scheduledAt?.toISOString() ?? null
  await sql`
    update conversations set
      follow_up_at = case when ${tocaFecha}::boolean then ${at}::timestamptz else follow_up_at end,
      follow_up_on = case
        when ${tocaFecha}::boolean then (${at}::timestamptz at time zone 'America/Argentina/Buenos_Aires')::date
        else follow_up_on end,
      follow_up_draft = case when ${tocaMensaje}::boolean then ${cambios.draft ?? null} else follow_up_draft end,
      follow_up_set_at = now()
    where id = ${id}::uuid
  `
}

/** "Ya lo envié" / "Descartar": sale de la lista hasta que el chat traiga algo nuevo. */
export async function descartar(id: string) {
  const sql = db()
  await sql`
    update conversations set
      lead_descartado_at = now(), follow_up_at = null, follow_up_draft = null, follow_up_set_at = null
    where id = ${id}::uuid
  `
}

/** "No me interesa" (o "Recuperar"): vuelve solo si el cliente escribe de nuevo. */
export async function archivar(id: string, archivado: boolean) {
  const sql = db()
  await sql`
    update conversations set
      lead_archivado_at = case when ${archivado}::boolean then now() else null end,
      follow_up_at = case when ${archivado}::boolean then null else follow_up_at end,
      follow_up_draft = case when ${archivado}::boolean then null else follow_up_draft end,
      follow_up_set_at = case when ${archivado}::boolean then null else follow_up_set_at end
    where id = ${id}::uuid
  `
}

/** La temperatura que eligió una persona; null se la devuelve a la IA. */
export async function ponerTemperatura(id: string, temperatura: string | null) {
  const sql = db()
  await sql`update conversations set lead_temperatura_duenio = ${temperatura} where id = ${id}::uuid`
}

// ---------------------------------------------------------------------------
// El asesor: el mensaje y el mejor momento
// ---------------------------------------------------------------------------

export interface PedidoMensaje {
  adjust?: AdvisorAdjust | null
  instruction?: string | null
  previousMessage?: string | null
  editMessage?: string | null
  forceMessage?: boolean
  /** Para cuándo se escribe (un seguimiento que se deja listo). */
  writeFor?: Date | null
}

export async function redactar(c: FilaContacto, pedido: PedidoMensaje): Promise<Advice> {
  const realNow = new Date()
  const now = pedido.writeFor && pedido.writeFor > realNow ? pedido.writeFor : realNow
  const messages = await cargarCharla(c.id, ADVISOR_TRANSCRIPT_LIMIT)
  if (messages.length === 0) {
    throw new Error('Sin mensajes')
  }

  const owner = ownerFollowUp({
    followUpDraft: c.follow_up_draft,
    followUpScheduledAt: fecha(c.follow_up_at),
    followUpSetAt: fecha(c.follow_up_set_at),
    lastInboundAt: fecha(c.last_inbound_at),
    lastOutboundAt: fecha(c.last_outbound_at),
  })
  const ownerAt = owner?.scheduledAt ?? null
  const ownerDue = !!ownerAt && ownerAt <= now
  const mode = draftMode(messages, {
    writeAt: now,
    realNow,
    forceMessage: pedido.forceMessage || ownerDue,
    instruction: pedido.instruction,
  })
  const isRedo = Boolean(
    pedido.adjust || pedido.instruction?.trim() || pedido.previousMessage?.trim() || pedido.editMessage?.trim()
  )
  const basadoEn = fecha(c.lead_basado_en_at)
  const state = conversationState(messages, now)

  const input: AdvisorInput = {
    businessName: NEGOCIO,
    businessPrompt: WHATSAPP_PROMPT,
    contactName: c.name,
    salesStage: c.status,
    tags: c.status === 'ganado' ? ['cliente'] : [],
    notes: [c.notes, c.follow_up_note].filter(Boolean).join('\n') || null,
    followUpDate: null,
    // Solo mientras el análisis sigue hablando de este punto de la charla.
    leadAnalysis:
      basadoEn && basadoEn >= messages[messages.length - 1].timestamp
        ? { summary: c.lead_resumen, nextStep: c.lead_proximo_paso, followUpAt: fecha(c.lead_seguir_el) }
        : null,
    ownerFollowUpAt: ownerAt,
    messages,
    now,
    hours: HORARIO_MCP,
    previousRecontacts: [],
    adjust: pedido.adjust,
    instruction: pedido.instruction,
    previousMessage: pedido.previousMessage,
    editMessage: pedido.instruction?.trim() ? pedido.editMessage : null,
    forceMessage: mode.forceMessage,
    followUp: mode.followUp,
    upsell: null,
  }
  const allowedText = [
    WHATSAPP_PROMPT,
    ...messages.map((m) => m.content),
    c.notes ?? '',
    pedido.instruction ?? '',
  ].join('\n')
  const awaitsReply = customerAwaitsReply(messages)

  const ask = async (extra: Partial<AdvisorInput>, temperature: number, retried = false): Promise<Advice> => {
    const { system, user } = buildAdvisorMessages({ ...input, ...extra })
    let parsed: RawAdvice | null = null
    try {
      parsed = await pedirJson<RawAdvice>({
        schema: input.forceMessage ? FORCED_ADVISOR_JSON_SCHEMA : ADVISOR_JSON_SCHEMA,
        system,
        user,
        temperature,
        maxTokens: 900,
      })
    } catch (error) {
      if (retried) throw error
      return ask(extra, temperature, true)
    }
    if (!retried && hasGarbledText(parsed)) return ask(extra, temperature, true)
    return validateAdvice(parsed, {
      allowedText,
      now,
      hours: HORARIO_MCP,
      windowClosed: state.windowClosed,
      forced: input.forceMessage,
      customerAwaitsReply: awaitsReply,
    })
  }

  let advice = await ask({}, input.editMessage ? 0.3 : isRedo ? 0.8 : 0.5)

  if (input.forceMessage && !advice.mensaje) {
    const retry = await ask({}, 0.9).catch(() => null)
    if (retry?.mensaje) advice = retry
  }

  // Un borrador que repite uno de nuestros mensajes suena a bot: una vez más con otro ángulo.
  const echo = advice.mensaje && !input.editMessage ? echoOfOurMessages(advice.mensaje, messages) : null
  if (echo?.message && echo.score >= ECHO_THRESHOLD) {
    const retry = await ask({ echoOf: echo.message.content }, 0.8).catch(() => null)
    const retryEcho = retry?.mensaje ? echoOfOurMessages(retry.mensaje, messages).score : 1
    if (retry?.mensaje && retryEcho < echo.score) advice = retry
    if (Math.min(retryEcho, echo.score) >= ECHO_THRESHOLD) {
      const note = 'Se parece mucho a un mensaje que ya le mandaste: cambialo antes de mandarlo.'
      advice = { ...advice, aviso: advice.aviso ? `${advice.aviso} ${note}` : note }
    }
  }
  return advice
}

/** "Que elija la IA": el día según cómo quedó la charla, la hora según cuándo contesta. */
export async function elegirMomento(c: FilaContacto, draft: string | null): Promise<SendTime> {
  const now = new Date()
  const messages = await cargarCharla(c.id)
  const { system, user } = buildSendTimeMessages({
    businessName: NEGOCIO,
    contactName: c.name,
    notes: [c.notes, c.follow_up_note].filter(Boolean).join('\n') || null,
    draft,
    messages,
    now,
    hours: HORARIO_MCP,
  })
  const raw = await pedirJson<RawSendTime>({
    schema: SEND_TIME_JSON_SCHEMA,
    system,
    user,
    temperature: 0.2,
    maxTokens: 200,
  })
  return validateSendTime(raw, { now, hours: HORARIO_MCP, messages })
}

/** Cuántos vencen ahora o en la próxima media hora, para la pestaña. */
export { isDueSoon } from './vencimientos.ts'
