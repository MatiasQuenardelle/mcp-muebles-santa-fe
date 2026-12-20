// Server-only: acceso a la base del CRM (Neon Postgres vía driver HTTP).
// No importar desde componentes cliente ni desde middleware.ts (corre en Edge).

import { neon, type NeonQueryFunction } from '@neondatabase/serverless'
import {
  CLOSED_STATUSES,
  CONVERSATION_STATUSES,
  type ActivityKind,
  type ContactCard,
  type ConversationFilter,
  type ConversationStatus,
  type LeadSource,
  type TramoCola,
} from '@/lib/crm'
import {
  SECCIONES,
  type Item,
  type PreliminarData,
  type PresupuestoData,
  type SeccionId,
} from '@/lib/presupuesto'
import type { ModoBot } from '@/lib/whatsapp/modo'

export type { ContactCard, ConversationFilter, ConversationStatus }

// El sitio dueño de los datos. Fijo por ahora, pero está en cada tabla para
// poder reusar este mismo esquema en otro cliente sin migrar nada.
export const SITE_ID = 'mcp'

// Límites de escritura. El tope del cliente (ChatWidget) es cosmético: cualquiera
// puede postear a /api/chat directo, así que el corte real se hace acá.
export const MAX_MESSAGES_PER_CONVERSATION = 60
export const MAX_NEW_CONVERSATIONS_PER_HOUR = 12

export interface ConversationRow {
  id: string
  started_at: string
  last_message_at: string
  message_count: number
  page: string | null
  attribution: Record<string, unknown> | null
  name: string | null
  phone: string | null
  went_to_whatsapp: boolean
  status: ConversationStatus
  notes: string | null
  card: ContactCard | null
  card_generated_at: string | null
  card_message_count: number | null
  // Derivado en el select: hay mensajes posteriores a la última vez que se abrió
  // la conversación en el panel.
  unread: boolean
  is_demo: boolean
  source: LeadSource
  email: string | null
  zona: string | null
  project: string | null
  amount: number | null
  // 'YYYY-MM-DD': se lee como texto para que el driver no lo pase a Date en UTC.
  follow_up_on: string | null
  follow_up_note: string | null
  lost_reason: string | null
  status_changed_at: string | null
  // Responsable. Null = sin asignar (todos los usuarios lo ven y lo pueden tomar).
  assigned_to: string | null
  assigned_name: string | null
  // WhatsApp por Kapso. Sin wa_phone, el contacto no tiene chat de WhatsApp.
  wa_phone: string | null
  ai_mode_override: ModoBot | null
  last_inbound_at: string | null
  // "Te necesitan": el bot pasó el chat a una persona o se frenó.
  needs_attention_at: string | null
  needs_attention_reason: string | null
  needs_attention_nota: string | null
  // Seguimientos: lo que dejó el análisis de la IA.
  lead_resumen: string | null
  lead_temperatura: string | null
  lead_estado: string | null
  lead_proximo_paso: string | null
  lead_seguir_el: string | null
  // El mensaje de seguimiento que quedó escrito en Seguimientos.
  follow_up_draft: string | null
  // Por qué está en la cola de hoy; null = hoy no hay nada que hacer.
  cola: TramoCola | null
}

// Quién mira el panel. Lo cumple el AdminUser de lib/session.ts; está acá
// para no importar session desde db (session ya importa db).
export interface Viewer {
  id: string
  role: 'owner' | 'user'
}

export interface ActivityRow {
  id: number
  kind: ActivityKind
  body: string | null
  created_at: string
  // Quién la registró. Null en las del sistema o de un usuario borrado.
  author: string | null
}

export interface MessageRow {
  role: 'user' | 'assistant' | 'human'
  content: string
  created_at: string
  message_type: string | null
  status: 'sent' | 'delivered' | 'read' | 'failed' | null
}

let client: NeonQueryFunction<false, false> | null = null

// Perezoso a propósito: instanciarlo en el top level tira si falta DATABASE_URL,
// y eso rompe `next build` al recolectar las rutas. Exportado para lib/session.ts.
export function db(): NeonQueryFunction<false, false> {
  if (!client) {
    const url = (process.env.DATABASE_URL ?? '').trim()
    if (!url) {
      throw new Error('DATABASE_URL no está configurada')
    }
    // El driver consulta por fetch POST, y Next 14 guarda esos fetch en su Data
    // Cache dentro de los GET de route handlers aun con force-dynamic: el PDF de
    // un presupuesto borrado se seguía sirviendo. La base nunca se cachea.
    client = neon(url, { fetchOptions: { cache: 'no-store' } })
  }
  return client
}

export function isDatabaseConfigured(): boolean {
  return Boolean((process.env.DATABASE_URL ?? '').trim())
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

// La IP sola se revierte por fuerza bruta en segundos (son 2^32 valores),
// así que se saltea antes de hashear.
export async function hashIp(ip: string | null): Promise<string | null> {
  if (!ip) {
    return null
  }
  const salt = (process.env.IP_HASH_SALT ?? '').trim()
  return sha256Hex(`${ip}:${salt}`)
}

export function clientIp(request: Request): string | null {
  const forwarded = request.headers.get('x-forwarded-for')
  if (forwarded) {
    return forwarded.split(',')[0].trim() || null
  }
  return request.headers.get('x-real-ip')
}

// ---------------------------------------------------------------------------
// Escritura desde el chat público
// ---------------------------------------------------------------------------

interface RecordTurnInput {
  conversationId: string
  page: string | null
  attribution: unknown
  userAgent: string | null
  ipHash: string | null
  role: 'user' | 'assistant'
  content: string
}

/**
 * Crea la conversación si no existe y le agrega un mensaje. Las dos sentencias
 * viajan en un solo request HTTP (`transaction` del driver es un batch), y en
 * ese orden porque messages tiene FK contra conversations.
 *
 * Devuelve el message_count resultante para poder cortar la charla del lado del
 * servidor. page/attribution/user_agent solo se escriben en el INSERT: en los
 * mensajes siguientes se conserva el contexto original de entrada del visitante.
 */
export async function recordTurn(input: RecordTurnInput): Promise<number> {
  const sql = db()
  const [upserted] = (await sql.transaction([
    sql`
      insert into conversations (id, site_id, page, attribution, user_agent, ip_hash, message_count)
      values (
        ${input.conversationId}::uuid,
        ${SITE_ID},
        ${input.page},
        ${input.attribution ? JSON.stringify(input.attribution) : null}::jsonb,
        ${input.userAgent},
        ${input.ipHash},
        1
      )
      on conflict (id) do update
        set last_message_at = now(),
            message_count = conversations.message_count + 1
      returning message_count
    `,
    sql`
      insert into messages (conversation_id, role, content)
      values (${input.conversationId}::uuid, ${input.role}, ${input.content})
    `,
  ])) as [Array<{ message_count: number }>, unknown]

  const messageCount = upserted[0]?.message_count ?? 0

  // message_count === 1 solo se da en el INSERT, o sea al crear una conversación
  // nueva: ese es el momento exacto en que el ejemplo del panel deja de hacer
  // falta. Se chequea acá y no en cada turno para no pagar un DELETE por mensaje.
  if (messageCount === 1) {
    await deleteDemoConversations()
  }

  return messageCount
}

// Los mensajes de la demo se van solos por el `on delete cascade` de la FK.
export async function deleteDemoConversations(): Promise<void> {
  const sql = db()
  await sql`delete from conversations where site_id = ${SITE_ID} and is_demo`
}

export async function countRecentConversations(ipHash: string): Promise<number> {
  const sql = db()
  const rows = (await sql`
    select count(*)::int as total
    from conversations
    where ip_hash = ${ipHash}
      and started_at > now() - interval '1 hour'
  `) as Array<{ total: number }>
  return rows[0]?.total ?? 0
}

export async function getMessageCount(conversationId: string): Promise<number | null> {
  const sql = db()
  const rows = (await sql`
    select message_count from conversations where id = ${conversationId}::uuid
  `) as Array<{ message_count: number }>
  return rows.length ? rows[0].message_count : null
}

export async function saveLead(input: {
  conversationId: string | null
  source: string
  page: string | null
  name: string | null
  phone: string | null
  message: string | null
  attribution: unknown
  userAgent: string | null
}): Promise<void> {
  const sql = db()
  // La FK apunta a conversations: si la cookie trae un id que no existe (o ya
  // se borró), se guarda el lead igual sin conversación asociada.
  const conversationId = input.conversationId
    ? ((
        (await sql`select id from conversations where id = ${input.conversationId}::uuid`) as Array<{
          id: string
        }>
      )[0]?.id ?? null)
    : null

  await sql`
    insert into leads (site_id, conversation_id, source, page, name, phone, message, attribution, user_agent)
    values (
      ${SITE_ID}, ${conversationId}::uuid, ${input.source}, ${input.page}, ${input.name},
      ${input.phone}, ${input.message},
      ${input.attribution ? JSON.stringify(input.attribution) : null}::jsonb,
      ${input.userAgent}
    )
  `

  if (conversationId) {
    await sql`
      update conversations
      set phone = coalesce(${input.phone}, phone),
          name = coalesce(${input.name}, name),
          went_to_whatsapp = went_to_whatsapp or ${input.source.startsWith('whatsapp')}
      where id = ${conversationId}::uuid
    `
  }
}

// ---------------------------------------------------------------------------
// Lectura y gestión desde el panel
// ---------------------------------------------------------------------------

// Columnas de ConversationRow. Es un string constante (no entra nada del usuario)
// para no repetir la lista en cada lectura; las lecturas que lo usan van por
// sql.query con placeholders $n.
// "Hoy" en Buenos Aires, como date. follow_up_on se compara contra esto.
const TODAY = `(now() at time zone 'America/Argentina/Buenos_Aires')::date`

const CLOSED_LIST = CLOSED_STATUSES.map((status) => `'${status}'`).join(', ')

const SIN_LLAMAR = `not exists (
  select 1 from activities a
  where a.conversation_id = conversations.id and a.kind = 'llamada'
    and a.created_at >= conversations.last_inbound_at
)`

/**
 * Cola de hoy: lo que hay que hacer ahora, y por qué. Única definición: la usan la
 * lista, el filtro y los contadores.
 *   vence       → quedan menos de 4 h para poder escribirle desde el panel.
 *   responder   → pidió una persona, o escribió último (en los últimos 7 días).
 *   seguimiento → tiene fecha de seguimiento para hoy o atrasada.
 * Una llamada registrada después de su último mensaje cuenta como respuesta.
 */
const COLA = `(case
  when status in (${CLOSED_LIST}) then null
  when wa_phone is not null
    and last_inbound_at > now() - interval '24 hours'
    and last_inbound_at <= now() - interval '20 hours'
    and ${SIN_LLAMAR} then 'vence'
  when needs_attention_at is not null then 'responder'
  when wa_phone is not null
    and last_inbound_at > now() - interval '7 days'
    and last_inbound_at > coalesce(last_outbound_at, 'epoch'::timestamptz)
    and ${SIN_LLAMAR} then 'responder'
  when follow_up_on <= ${TODAY} then 'seguimiento'
end)`

const CONVERSATION_COLUMNS = `
  id, started_at, last_message_at, message_count, page, attribution,
  name, phone, went_to_whatsapp, status, notes,
  card, card_generated_at, card_message_count, is_demo,
  (last_message_at > coalesce(last_read_at, 'epoch'::timestamptz)) as unread,
  source, email, zona, project, amount::float8 as amount,
  follow_up_on::text as follow_up_on, follow_up_note, lost_reason, status_changed_at,
  assigned_to,
  (select u.name from admin_users u where u.id = conversations.assigned_to) as assigned_name,
  wa_phone, ai_mode_override, last_inbound_at,
  needs_attention_at, needs_attention_reason, needs_attention_nota,
  lead_resumen, lead_temperatura, lead_estado, lead_proximo_paso, lead_seguir_el,
  follow_up_draft, ${COLA} as cola
`

// Se ignoran los chats de un solo mensaje sin teléfono: son rebotes. Los cargados
// a mano no tienen mensajes y se muestran siempre.
const VISIBLE = `(message_count > 1 or phone is not null or source <> 'chat')`

/**
 * Qué contactos ve cada uno: el dueño todos; un usuario los suyos y los sin
 * asignar. Va como `$n` con el valor de scopeOf(): null (dueño) apaga el filtro.
 */
function seesClause(param: number): string {
  return `($${param}::uuid is null or assigned_to = $${param}::uuid or assigned_to is null)`
}

function scopeOf(viewer: Viewer): string | null {
  return viewer.role === 'owner' ? null : viewer.id
}

/**
 * Lista del inbox. Búsqueda y filtro van en la misma query: cada condición se
 * activa desde su propio parámetro (sigue siendo parametrizada, no hay
 * concatenación de valores del usuario).
 */
export async function listConversations(options: {
  viewer: Viewer
  search?: string
  filter?: ConversationFilter
}): Promise<ConversationRow[]> {
  const sql = db()
  const term = (options.search ?? '').trim()
  const filter = options.filter ?? 'todas'

  const rows = await sql.query(
    `
    select ${CONVERSATION_COLUMNS}
    from conversations
    where site_id = $1
      and ${VISIBLE}
      and ${seesClause(5)}
      and (
        $2 = ''
        or phone ilike $3 or name ilike $3 or email ilike $3
        or project ilike $3 or zona ilike $3
        or card->>'nombre' ilike $3
        or card->>'telefono' ilike $3
        or card->>'resumen' ilike $3
      )
      and (
        $4 = 'todas'
        or ($4 = 'hoy' and ${COLA} is not null)
        or ($4 = 'no_leidas' and last_message_at > coalesce(last_read_at, 'epoch'::timestamptz))
        or ($4 = 'pendientes' and status = 'nuevo')
        or ($4 = 'seguimiento' and follow_up_on <= ${TODAY} and status not in (${CLOSED_LIST}))
        or ($4 = 'calientes' and card->>'temperatura' = 'caliente')
        or ($4 = 'con_telefono' and (phone is not null or card->>'telefono' is not null))
        or ($4 = 'mios' and assigned_to = $6::uuid)
        or ($4 = 'sin_asignar' and assigned_to is null)
        or ($4 = 'te_necesitan' and needs_attention_at is not null)
      )
    order by last_message_at desc
    limit 300
    `,
    [SITE_ID, term, `%${term}%`, filter, scopeOf(options.viewer), options.viewer.id]
  )

  return rows as unknown as ConversationRow[]
}

/**
 * Con viewer, devuelve null si esa persona no lo puede ver: las rutas lo usan
 * como chequeo de acceso antes de escribir. Sin viewer es una lectura interna.
 */
export async function getConversation(id: string, viewer?: Viewer): Promise<ConversationRow | null> {
  const sql = db()
  const rows = (await sql.query(
    `select ${CONVERSATION_COLUMNS} from conversations
     where id = $1::uuid and site_id = $2 and ${seesClause(3)}`,
    [id, SITE_ID, viewer ? scopeOf(viewer) : null]
  )) as unknown as ConversationRow[]
  return rows[0] ?? null
}

// Todo lo visible, para el embudo, las métricas y la exportación. Con el volumen
// de un negocio local (decenas de consultas por mes) entra entero en memoria.
export async function listAllConversations(viewer: Viewer): Promise<ConversationRow[]> {
  const sql = db()
  const rows = await sql.query(
    `
    select ${CONVERSATION_COLUMNS}
    from conversations
    where site_id = $1 and ${VISIBLE} and ${seesClause(2)}
    order by last_message_at desc
    limit 2000
    `,
    [SITE_ID, scopeOf(viewer)]
  )
  return rows as unknown as ConversationRow[]
}

/**
 * Cambia el responsable y lo deja en el historial. Los permisos (quién puede
 * asignar a quién) se chequean en la ruta. Si no cambia, no escribe nada.
 */
export async function assignConversation(
  id: string,
  assigneeId: string | null,
  actorId: string
): Promise<void> {
  const sql = db()
  const rows = (await sql`
    update conversations
    set assigned_to = ${assigneeId}::uuid,
        -- Quien se lo toma no necesita que le avisen por WhatsApp.
        aviso_asignacion_at = case when ${assigneeId}::uuid = ${actorId}::uuid
                                   then now() else aviso_asignacion_at end
    where id = ${id}::uuid and site_id = ${SITE_ID}
      and assigned_to is distinct from ${assigneeId}::uuid
    returning (select name from admin_users where id = ${assigneeId}::uuid) as assignee
  `) as Array<{ assignee: string | null }>

  if (rows.length > 0) {
    await addActivity(id, 'asignacion', rows[0].assignee ?? 'sin asignar', actorId)
  }
}

// Se llama al abrir la conversación en el panel. Es idempotente: siempre pisa
// last_read_at con now(), así que reabrirla no reintroduce el "no leída".
export async function markConversationRead(id: string): Promise<void> {
  const sql = db()
  await sql`update conversations set last_read_at = now() where id = ${id}::uuid`
}

export async function getMessages(conversationId: string): Promise<MessageRow[]> {
  const sql = db()
  const rows = (await sql`
    select role, content, created_at, status, message_type
    from messages
    where conversation_id = ${conversationId}::uuid
    order by created_at asc, id asc
  `) as unknown as MessageRow[]
  return rows
}

// Campos que se pueden editar desde la ficha. El nombre de la key es el de la
// columna: updateConversation arma el SET a partir de esta lista blanca.
export interface EditableFields {
  name?: string | null
  phone?: string | null
  email?: string | null
  zona?: string | null
  project?: string | null
  source?: LeadSource
  amount?: number | null
  follow_up_on?: string | null
  follow_up_note?: string | null
  lost_reason?: string | null
  notes?: string
}

const EDITABLE_COLUMNS: Array<keyof EditableFields> = [
  'name',
  'phone',
  'email',
  'zona',
  'project',
  'source',
  'amount',
  'follow_up_on',
  'follow_up_note',
  'lost_reason',
  'notes',
]

export async function updateConversation(
  id: string,
  fields: EditableFields & { status?: ConversationStatus },
  userId: string | null
): Promise<void> {
  const sql = db()

  if (fields.status !== undefined) {
    await changeStatus(id, fields.status, userId)
  }

  // Los nombres de columna salen de la lista blanca, nunca del request; los
  // valores van como parámetros.
  const columns = EDITABLE_COLUMNS.filter((column) => fields[column] !== undefined)
  if (columns.length === 0) {
    return
  }
  const assignments = columns.map((column, index) => `${column} = $${index + 2}`)
  await sql.query(
    `update conversations set ${assignments.join(', ')} where id = $1::uuid and site_id = '${SITE_ID}'`,
    [id, ...columns.map((column) => fields[column])]
  )
}

/**
 * Cambia el estado y lo deja en el historial. El CTE lee el estado anterior
 * antes del UPDATE, así el registro dice de dónde a dónde pasó. Si el estado
 * no cambia, no se escribe nada.
 */
export async function changeStatus(
  id: string,
  status: ConversationStatus,
  userId: string | null
): Promise<void> {
  const sql = db()
  const rows = (await sql`
    with previous as (
      select status from conversations where id = ${id}::uuid
    )
    update conversations c
    set status = ${status}, status_changed_at = now()
    from previous
    where c.id = ${id}::uuid and previous.status <> ${status}
    returning previous.status as previous
  `) as Array<{ previous: string }>

  if (rows.length > 0) {
    await addActivity(id, 'estado', `${rows[0].previous} → ${status}`, userId)
  }
}

// Registrar un contacto con la persona implica que ya no está "sin contactar";
// una visita o un presupuesto la empujan a ese paso del embudo. Solo se avanza,
// nunca se retrocede, y un contacto cerrado no se toca.
const STATUS_FOR_ACTIVITY: Partial<Record<ActivityKind, ConversationStatus>> = {
  llamada: 'contactado',
  whatsapp: 'contactado',
  visita: 'visita',
  presupuesto: 'presupuestado',
}

export async function addActivity(
  conversationId: string,
  kind: ActivityKind,
  body: string | null,
  userId: string | null
): Promise<void> {
  const sql = db()
  await sql`
    insert into activities (conversation_id, kind, body, user_id)
    values (${conversationId}::uuid, ${kind}, ${body}, ${userId}::uuid)
  `

  const target = STATUS_FOR_ACTIVITY[kind]
  if (!target) {
    return
  }
  const current = await getConversation(conversationId)
  if (
    current &&
    !CLOSED_STATUSES.includes(current.status) &&
    CONVERSATION_STATUSES.indexOf(current.status) < CONVERSATION_STATUSES.indexOf(target)
  ) {
    await changeStatus(conversationId, target, userId)
  }
}

export async function listActivities(conversationId: string): Promise<ActivityRow[]> {
  const sql = db()
  const rows = (await sql`
    select a.id::int as id, a.kind, a.body, a.created_at, u.name as author
    from activities a
    left join admin_users u on u.id = a.user_id
    where a.conversation_id = ${conversationId}::uuid
    order by a.created_at desc, a.id desc
    limit 200
  `) as unknown as ActivityRow[]
  return rows
}

export async function deleteActivity(conversationId: string, activityId: number): Promise<void> {
  const sql = db()
  await sql`
    delete from activities
    where id = ${activityId} and conversation_id = ${conversationId}::uuid
  `
}

/** Alta manual de un contacto que no pasó por el chat. Devuelve el id nuevo. */
export async function createManualLead(input: {
  source: LeadSource
  name: string
  phone: string | null
  email: string | null
  zona: string | null
  project: string | null
  amount: number | null
  status: ConversationStatus
  follow_up_on: string | null
  note: string | null
  userId: string
}): Promise<string> {
  const sql = db()
  const id = crypto.randomUUID()
  // last_read_at = now(): lo cargó el mismo que lo va a mirar, no es "no leído".
  // Queda a cargo de quien lo cargó; el dueño lo puede pasar a otro desde la ficha.
  await sql.transaction([
    sql`
      insert into conversations (
        id, site_id, source, name, phone, email, zona, project, amount, status,
        follow_up_on, message_count, last_read_at, status_changed_at, assigned_to,
        aviso_asignacion_at
      )
      values (
        ${id}::uuid, ${SITE_ID}, ${input.source}, ${input.name}, ${input.phone},
        ${input.email}, ${input.zona}, ${input.project}, ${input.amount}, ${input.status},
        ${input.follow_up_on}::date, 0, now(), now(), ${input.userId}::uuid, now()
      )
    `,
    sql`
      insert into activities (conversation_id, kind, body, user_id)
      values (${id}::uuid, 'alta', ${input.note}, ${input.userId}::uuid)
    `,
  ])
  return id
}

// Mensajes, historial y tarjeta se van con la fila por el `on delete cascade`;
// los clics a WhatsApp quedan, desvinculados (`on delete set null`).
export async function deleteConversation(id: string): Promise<void> {
  const sql = db()
  await sql`delete from conversations where id = ${id}::uuid and site_id = ${SITE_ID}`
}

// Una venta ya tiene plata asociada: el contacto y su presupuesto dejan de poder
// borrarse o editarse desde el CRM. Los cambios de contrato van por la obra.
export async function contactoTieneObras(id: string): Promise<boolean> {
  const sql = db()
  const rows = await sql`select 1 from obras where conversation_id = ${id}::uuid limit 1`
  return rows.length > 0
}

export async function presupuestoVendido(id: string): Promise<boolean> {
  const sql = db()
  const rows = await sql`
    select 1 from obras where presupuesto_id = ${id}::uuid and cancelada_en is null limit 1
  `
  return rows.length > 0
}

export interface DashboardStats {
  sin_contactar: number
  seguimiento_hoy: number
  hoy: number
  whatsapp_hoy: number
  te_necesitan: number
  responder: number
  vence: number
  seguimiento: number
}

// Métricas pensadas para decidir qué hacer, no para describir: lo primero que
// tiene que ver el dueño es cuántas consultas le quedan sin contestar.
export async function getStats(viewer: Viewer): Promise<DashboardStats> {
  const sql = db()
  const rows = (await sql.query(
    `
    select
      count(*) filter (where status = 'nuevo')::int as sin_contactar,
      count(*) filter (where needs_attention_at is not null)::int as te_necesitan,
      count(*) filter (where ${COLA} = 'responder')::int as responder,
      count(*) filter (where ${COLA} = 'vence')::int as vence,
      count(*) filter (where ${COLA} = 'seguimiento')::int as seguimiento,
      count(*) filter (
        where follow_up_on <= ${TODAY} and status not in (${CLOSED_LIST})
      )::int as seguimiento_hoy,
      count(*) filter (
        where started_at >= date_trunc('day', now() at time zone 'America/Argentina/Buenos_Aires')
              at time zone 'America/Argentina/Buenos_Aires'
      )::int as hoy,
      (
        select count(*)::int from leads
        where site_id = $1
          and source like 'whatsapp:%'
          and created_at >= date_trunc('day', now() at time zone 'America/Argentina/Buenos_Aires')
              at time zone 'America/Argentina/Buenos_Aires'
      ) as whatsapp_hoy
    from conversations
    where site_id = $1 and ${VISIBLE} and ${seesClause(2)}
    `,
    [SITE_ID, scopeOf(viewer)]
  )) as unknown as DashboardStats[]

  return rows[0] ?? { sin_contactar: 0, seguimiento_hoy: 0, hoy: 0, whatsapp_hoy: 0, te_necesitan: 0, responder: 0, vence: 0, seguimiento: 0 }
}

// Clics a WhatsApp desde una fecha, para las métricas del período.
export async function countWhatsAppClicksSince(since: Date | null): Promise<number> {
  const sql = db()
  const rows = (await sql`
    select count(*)::int as total
    from leads
    where site_id = ${SITE_ID}
      and source like 'whatsapp:%'
      and (${since ? since.toISOString() : null}::timestamptz is null
           or created_at >= ${since ? since.toISOString() : null}::timestamptz)
  `) as Array<{ total: number }>
  return rows[0]?.total ?? 0
}

export interface WhatsAppClickRow {
  id: number
  created_at: string
  page: string | null
  source: string
  attribution: Record<string, unknown> | null
  // La conversación de WhatsApp que arrancó justo después del clic, si la hay.
  conversation_id: string | null
  contact_name: string | null
  assigned_name: string | null
  // false si el contacto es de otra vendedora: se muestra, pero sin link.
  can_open: boolean
}

/**
 * Clics a los CTA de WhatsApp del sitio público. El clic en sí no trae número,
 * pero el botón abre el WhatsApp del bot: se empareja con la conversación cuyo
 * primer mensaje de la persona llegó entre 1 minuto antes y 15 después del
 * clic (el más cercano). Sin coincidencia, la persona no llegó a escribir o
 * escribió a otro número.
 */
export async function listWhatsAppClicks(viewer: Viewer, limit = 100): Promise<WhatsAppClickRow[]> {
  const sql = db()
  const scope = scopeOf(viewer)
  const rows = (await sql`
    select l.id, l.created_at, l.page, l.source, l.attribution,
      m.id as conversation_id, m.name as contact_name,
      (select u.name from admin_users u where u.id = m.assigned_to) as assigned_name,
      (m.id is not null and (${scope}::uuid is null or m.assigned_to is null
        or m.assigned_to = ${scope}::uuid)) as can_open
    from leads l
    left join lateral (
      select c.id, c.name, c.assigned_to, min(ms.created_at) as first_in
      from conversations c
      join messages ms on ms.conversation_id = c.id and ms.role = 'user'
        and ms.created_at between l.created_at - interval '1 minute'
                              and l.created_at + interval '15 minutes'
      where c.site_id = l.site_id and c.source = 'whatsapp' and not c.is_demo
      group by c.id
      order by first_in
      limit 1
    ) m on true
    where l.site_id = ${SITE_ID} and l.source like 'whatsapp:%'
    order by l.created_at desc
    limit ${limit}
  `) as unknown as WhatsAppClickRow[]
  return rows
}

// ---------------------------------------------------------------------------
// Cola de tarjetas de contacto
// ---------------------------------------------------------------------------

/**
 * Reclama de forma atómica hasta `limit` conversaciones que necesitan tarjeta.
 * El driver HTTP no soporta `select ... for update`, así que el lock se hace
 * con un UPDATE ... RETURNING sobre card_claimed_at: dos requests simultáneos
 * no pueden llevarse la misma fila.
 *
 * Una tarjeta se genera cuando la charla lleva 20 minutos quieta (se asume
 * terminada) y no tiene tarjeta, o la tuvo pero después llegaron más mensajes.
 */
export async function claimConversationsForCard(limit: number): Promise<string[]> {
  const sql = db()
  const rows = (await sql`
    update conversations
    set card_claimed_at = now()
    where id in (
      select id from conversations
      where site_id = ${SITE_ID}
        and last_message_at < now() - interval '20 minutes'
        and message_count > 1
        and (card is null or coalesce(card_message_count, 0) < message_count)
        and (card_claimed_at is null or card_claimed_at < now() - interval '3 minutes')
      order by last_message_at desc
      limit ${limit}
    )
    returning id
  `) as Array<{ id: string }>
  return rows.map((r) => r.id)
}

export async function countPendingCards(): Promise<number> {
  const sql = db()
  const rows = (await sql`
    select count(*)::int as total
    from conversations
    where site_id = ${SITE_ID}
      and last_message_at < now() - interval '20 minutes'
      and message_count > 1
      and (card is null or coalesce(card_message_count, 0) < message_count)
      and (card_claimed_at is null or card_claimed_at < now() - interval '3 minutes')
  `) as Array<{ total: number }>
  return rows[0]?.total ?? 0
}

export async function saveCard(
  conversationId: string,
  card: ContactCard,
  messageCount: number
): Promise<void> {
  const sql = db()
  await sql`
    update conversations
    set card = ${JSON.stringify(card)}::jsonb,
        card_generated_at = now(),
        card_message_count = ${messageCount},
        card_claimed_at = null,
        name = coalesce(name, ${card.nombre}),
        phone = coalesce(phone, ${card.telefono})
    where id = ${conversationId}::uuid
  `
}

/**
 * Marca la conversación como "ya avisada" y devuelve true solo la primera vez.
 * El `where hot_notified_at is null` hace de lock: si dos ticks generan la
 * tarjeta a la vez, uno solo se lleva la fila y se manda un único aviso.
 */
export async function claimHotNotification(conversationId: string): Promise<boolean> {
  const sql = db()
  const rows = (await sql`
    update conversations
    set hot_notified_at = now()
    where id = ${conversationId}::uuid and hot_notified_at is null
    returning id
  `) as Array<{ id: string }>
  return rows.length > 0
}

// Deshace el claim cuando el webhook falló, para que "Regenerar resumen" pueda
// reintentar el aviso en vez de perderlo para siempre.
export async function releaseHotNotification(conversationId: string): Promise<void> {
  const sql = db()
  await sql`
    update conversations set hot_notified_at = null where id = ${conversationId}::uuid
  `
}

// Libera el lock sin marcar la tarjeta como hecha, para que se reintente.
export async function releaseCardClaim(conversationId: string): Promise<void> {
  const sql = db()
  await sql`
    update conversations set card_claimed_at = null where id = ${conversationId}::uuid
  `
}

// Fuerza la regeneración de una tarjeta desde el panel.
export async function invalidateCard(conversationId: string): Promise<void> {
  const sql = db()
  await sql`
    update conversations
    set card_message_count = null, card_claimed_at = null
    where id = ${conversationId}::uuid
  `
}

// ---------------------------------------------------------------------------
// Presupuestos
// ---------------------------------------------------------------------------

export type PresupuestoKind = 'formal' | 'preliminar'

export interface PresupuestoRow {
  id: string
  conversation_id: string
  numero: string
  kind: PresupuestoKind
  data: PresupuestoData | PreliminarData
  total: number
  sent_at: string | null
  created_at: string
  updated_at: string
}

export interface PresupuestoFormalRow extends PresupuestoRow {
  kind: 'formal'
  data: PresupuestoData
}

const PRESUPUESTO_COLUMNS = `
  id, conversation_id, numero, kind, data, total::float8 as total,
  sent_at, created_at, updated_at
`

/** Crea el presupuesto con el próximo número ('2026-007'). Devuelve id y número. */
export async function createPresupuesto(input: {
  conversationId: string
  kind: PresupuestoKind
  data: PresupuestoData | PreliminarData
  total: number
  userId: string | null
}): Promise<{ id: string; numero: string }> {
  const sql = db()
  const id = crypto.randomUUID()
  const rows = (await sql`
    insert into presupuestos (id, conversation_id, numero, kind, data, total, created_by)
    values (
      ${id}::uuid,
      ${input.conversationId}::uuid,
      to_char(now() at time zone 'America/Argentina/Buenos_Aires', 'YYYY') || '-' ||
        lpad(nextval('presupuesto_numero_seq')::text, 3, '0'),
      ${input.kind},
      ${JSON.stringify(input.data)}::jsonb,
      ${input.total},
      ${input.userId}::uuid
    )
    returning numero
  `) as Array<{ numero: string }>
  return { id, numero: rows[0].numero }
}

export async function updatePresupuesto(
  id: string,
  data: PresupuestoData,
  total: number
): Promise<void> {
  const sql = db()
  await sql`
    update presupuestos
    set data = ${JSON.stringify(data)}::jsonb, total = ${total}, updated_at = now()
    where id = ${id}::uuid and kind = 'formal'
  `
}

/** Marca el presupuesto como enviado. Devuelve false si ya lo estaba. */
export async function markPresupuestoSent(id: string): Promise<boolean> {
  const sql = db()
  const rows = (await sql`
    update presupuestos set sent_at = now()
    where id = ${id}::uuid and sent_at is null
    returning id
  `) as Array<{ id: string }>
  return rows.length > 0
}

export async function getPresupuesto(id: string): Promise<PresupuestoRow | null> {
  const sql = db()
  const rows = (await sql.query(
    `select ${PRESUPUESTO_COLUMNS} from presupuestos where id = $1::uuid`,
    [id]
  )) as unknown as PresupuestoRow[]
  return rows[0] ?? null
}

export async function listPresupuestos(conversationId: string): Promise<PresupuestoRow[]> {
  const sql = db()
  const rows = (await sql.query(
    `select ${PRESUPUESTO_COLUMNS} from presupuestos
     where conversation_id = $1::uuid
     order by created_at desc`,
    [conversationId]
  )) as unknown as PresupuestoRow[]
  return rows
}

export async function deletePresupuesto(id: string): Promise<void> {
  const sql = db()
  await sql`delete from presupuestos where id = ${id}::uuid`
}

/**
 * Renglones del último presupuesto formal, para arrancar uno nuevo con los
 * precios que Marcelo usó la última vez. Null si todavía no hay ninguno.
 */
export async function lastFormalItems(): Promise<Record<SeccionId, Item[]> | null> {
  const sql = db()
  const rows = (await sql`
    select data from presupuestos
    where kind = 'formal'
    order by created_at desc
    limit 1
  `) as Array<{ data: PresupuestoData }>
  if (rows.length === 0) {
    return null
  }
  const items = {} as Record<SeccionId, Item[]>
  for (const { id } of SECCIONES) {
    items[id] = rows[0].data.secciones.find((s) => s.id === id)?.items ?? []
  }
  return items
}

// ---------------------------------------------------------------------------
// Leads de la calculadora de /cocinas
// ---------------------------------------------------------------------------

export const MAX_CALCULATOR_LEADS_PER_HOUR = 5

export async function countRecentCalculatorLeads(ipHash: string): Promise<number> {
  const sql = db()
  const rows = (await sql`
    select count(*)::int as total
    from conversations
    where ip_hash = ${ipHash}
      and source = 'calculadora'
      and started_at > now() - interval '1 hour'
  `) as Array<{ total: number }>
  return rows[0]?.total ?? 0
}

/**
 * Alta de un visitante que pidió el PDF en la calculadora. A diferencia de
 * createManualLead entra sin asignar y no leído, como un chat nuevo.
 */
export async function createCalculatorLead(input: {
  name: string
  phone: string
  project: string
  amount: number
  page: string | null
  attribution: Record<string, unknown> | null
  userAgent: string | null
  ipHash: string | null
}): Promise<string> {
  const sql = db()
  const id = crypto.randomUUID()
  await sql.transaction([
    sql`
      insert into conversations (
        id, site_id, source, name, phone, project, amount, page, attribution,
        user_agent, ip_hash, message_count, status_changed_at
      )
      values (
        ${id}::uuid, ${SITE_ID}, 'calculadora', ${input.name}, ${input.phone},
        ${input.project}, ${input.amount}, ${input.page},
        ${input.attribution ? JSON.stringify(input.attribution) : null}::jsonb,
        ${input.userAgent}, ${input.ipHash}, 0, now()
      )
    `,
    sql`
      insert into activities (conversation_id, kind, body)
      values (${id}::uuid, 'alta', 'Descargó el presupuesto preliminar de la calculadora.')
    `,
  ])
  await deleteDemoConversations()
  return id
}
