import Link from 'next/link'
import ContactAvatar from '@/components/admin/ContactAvatar'
import {
  FOLLOW_UP_STYLES,
  STATUS_DOTS,
  STATUS_LABELS,
  TEMPERATURE_LABELS,
  TEMPERATURE_STYLES,
  contactView,
  followUpLabel,
  formatMoneyShort,
  formatRelative,
} from '@/lib/adminFormat'
import {
  CLOSED_STATUSES,
  DEFAULT_FILTER,
  SOURCE_LABELS,
  TRAMOS_COLA,
  TRAMO_LABELS,
  type ConversationFilter,
} from '@/lib/crm'
import type { ConversationRow } from '@/lib/db'

// La selección viaja en `?c=`, no en la ruta: así la búsqueda y el filtro que
// ya viven en la URL siguen valiendo al abrir una conversación.
export function conversationHref(
  id: string | null,
  search: string,
  filter: ConversationFilter
): string {
  const params = new URLSearchParams()
  if (search) {
    params.set('q', search)
  }
  // Con búsqueda el filtro va siempre: sin `f`, buscar recorre todos los contactos.
  if (filter !== DEFAULT_FILTER || search) {
    params.set('f', filter)
  }
  if (id) {
    params.set('c', id)
  }
  const query = params.toString()
  return query ? `/admin?${query}` : '/admin'
}

interface Props {
  conversations: ConversationRow[]
  activeId: string | null
  search: string
  filter: ConversationFilter
  viewerId: string
}

/** En la cola de hoy la lista va agrupada por qué hay que hacer. */
export default function ConversationList({ conversations, ...props }: Props) {
  if (props.filter !== 'hoy') {
    return <Filas conversations={conversations} {...props} />
  }
  return (
    <>
      {TRAMOS_COLA.map((tramo) => {
        const delTramo = conversations.filter((conversation) => conversation.cola === tramo)
        return delTramo.length > 0 ? (
          <section key={tramo}>
            <h2 className="sticky top-0 z-10 border-b border-brand-border bg-brand-card px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-brand-dark">
              {TRAMO_LABELS[tramo]} ({delTramo.length})
            </h2>
            <Filas conversations={delTramo} {...props} />
          </section>
        ) : null
      })}
    </>
  )
}

function Filas({
  conversations,
  activeId,
  search,
  filter,
  viewerId,
}: Props) {
  return (
    <ul>
      {conversations.map((conversation) => {
        const card = conversation.card
        const { nombre, telefono, proyecto } = contactView(conversation)
        const temperatura = card?.temperatura
        const isActive = conversation.id === activeId
        const isManual = conversation.source !== 'chat'
        const followUp =
          conversation.follow_up_on && !CLOSED_STATUSES.includes(conversation.status)
            ? followUpLabel(conversation.follow_up_on)
            : null
        const summary = isManual
          ? proyecto ??
            (conversation.wa_phone
              ? 'Chat de WhatsApp'
              : `Cargado a mano · ${SOURCE_LABELS[conversation.source]}`)
          : card?.resumen ?? 'Resumen en preparación…'

        return (
          <li key={conversation.id}>
            <Link
              href={conversationHref(conversation.id, search, filter)}
              scroll={false}
              className={`flex items-start gap-3 px-3 py-2.5 border-b border-brand-border/60 transition-colors ${
                isActive
                  ? 'bg-brand-card border-l-2 border-l-brand-gold pl-[10px]'
                  : 'hover:bg-brand-card/50 active:bg-brand-card/70'
              }`}
            >
              <div className="mt-0.5">
                <ContactAvatar name={nombre} />
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-baseline justify-between gap-2">
                  <span
                    className={`text-sm truncate ${
                      conversation.unread
                        ? 'font-semibold text-brand-dark'
                        : 'font-medium text-brand-dark/75'
                    }`}
                  >
                    {nombre ?? telefono ?? 'Sin nombre'}
                  </span>
                  <span className="text-[10px] text-brand-muted flex-shrink-0 tabular-nums">
                    {formatRelative(conversation.last_message_at)}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 mt-0.5">
                  <p className="text-xs text-brand-muted truncate flex-1">
                    {summary}
                  </p>
                  {conversation.needs_attention_at ? (
                    <span
                      aria-label="Te necesitan"
                      title="Te necesitan"
                      className="text-[10px] font-bold px-1.5 rounded-full bg-red-100 text-red-800 border border-red-300 flex-shrink-0"
                    >
                      Te necesitan
                    </span>
                  ) : null}
                  {conversation.unread ? (
                    <span
                      aria-label="Sin leer"
                      className="w-2 h-2 rounded-full bg-brand-gold flex-shrink-0"
                    />
                  ) : null}
                </div>

                <div className="flex items-center flex-wrap gap-x-1.5 gap-y-1 mt-1.5">
                  {conversation.is_demo ? (
                    <span className="text-[10px] font-bold px-1.5 rounded-full bg-brand-gold/20 text-brand-dark border border-brand-gold/60">
                      EJEMPLO
                    </span>
                  ) : null}
                  <span
                    className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                      STATUS_DOTS[conversation.status] ?? STATUS_DOTS.nuevo
                    }`}
                  />
                  <span className="text-[10px] text-brand-muted">
                    {STATUS_LABELS[conversation.status] ?? conversation.status}
                  </span>
                  {temperatura ? (
                    <span
                      className={`text-[10px] font-semibold px-1.5 rounded-full border ${
                        TEMPERATURE_STYLES[temperatura] ?? ''
                      }`}
                    >
                      {TEMPERATURE_LABELS[temperatura] ?? temperatura}
                    </span>
                  ) : null}
                  {isManual ? (
                    <span className="text-[10px] font-semibold text-brand-muted border border-brand-border rounded-full px-1.5">
                      {SOURCE_LABELS[conversation.source]}
                    </span>
                  ) : null}
                  {conversation.amount ? (
                    <span className="text-[10px] font-semibold text-brand-dark tabular-nums">
                      {formatMoneyShort(conversation.amount)}
                    </span>
                  ) : null}
                  {followUp ? (
                    <span
                      className={`text-[10px] font-semibold px-1.5 rounded-full border ${FOLLOW_UP_STYLES[followUp.tone]}`}
                    >
                      ⏰ {followUp.label}
                    </span>
                  ) : null}
                  {/* Solo el de otro: los propios no necesitan rótulo, y los sin
                      asignar se encuentran con el filtro. */}
                  {conversation.assigned_name && conversation.assigned_to !== viewerId ? (
                    <span className="text-[10px] font-semibold text-brand-dark bg-brand-card border border-brand-border rounded-full px-1.5">
                      {conversation.assigned_name.split(' ')[0]}
                    </span>
                  ) : null}
                  {conversation.went_to_whatsapp ? (
                    <span className="text-[10px] font-semibold text-brand-green">WhatsApp</span>
                  ) : null}
                </div>
              </div>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
