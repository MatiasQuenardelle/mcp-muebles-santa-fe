import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import BotGeneral from '@/components/admin/whatsapp/BotGeneral'
import { formatDateTime, formatRelative, originLabel } from '@/lib/adminFormat'
import { requireAdminPage } from '@/lib/adminSession'
import { isDatabaseConfigured, listWhatsAppClicks, type WhatsAppClickRow } from '@/lib/db'
import { leerConfig } from '@/lib/whatsapp/db'

export const dynamic = 'force-dynamic'

export const metadata = { title: 'WhatsApp · Panel MCP' }

export default async function WhatsAppPage() {
  const user = await requireAdminPage()

  const clicks = isDatabaseConfigured() ? await listWhatsAppClicks(user) : []
  const bot = user.role === 'owner' && isDatabaseConfigured() ? await leerConfig() : null

  return (
    <main className="px-4 py-6 sm:px-6 max-w-3xl mx-auto">
      <AdminHeader
        title="Clics a WhatsApp"
        subtitle="Quién tocó un botón de WhatsApp en la web y de dónde venía"
      />

      {bot ? <BotGeneral mode={bot.mode} conectado={Boolean(bot.phone_number_id)} /> : null}

      {clicks.length === 0 ? (
        <p className="text-sm text-brand-muted text-center py-12">
          Todavía no hubo clics a WhatsApp.
        </p>
      ) : (
        <>
          <p className="text-xs text-brand-muted mb-3">
            Cada clic que terminó en un mensaje al WhatsApp del bot lleva a esa conversación. Los que
            dicen <strong>sin mensaje</strong> no llegaron a escribir o escribieron a otro número: si te
            llegó por otro lado, cargalo con <strong>+ Nuevo</strong> (origen WhatsApp).
          </p>
          <ul className="space-y-2">
            {clicks.map((click) => (
              <li
                key={click.id}
                className="bg-white rounded-2xl border border-brand-border px-4 py-3"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-semibold text-brand-dark truncate">
                    {originLabel(click.attribution)}
                  </span>
                  <span className="text-[11px] text-brand-muted flex-shrink-0 tabular-nums">
                    {formatRelative(click.created_at)}
                  </span>
                </div>
                <div className="text-[11px] text-brand-muted mt-1 flex flex-wrap gap-x-2">
                  <span className="tabular-nums">{formatDateTime(click.created_at)}</span>
                  <span aria-hidden>·</span>
                  <span className="truncate">{click.page ?? '/'}</span>
                  <span aria-hidden>·</span>
                  <span>{placementLabel(click.source)}</span>
                </div>
                <ClickContact click={click} />
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  )
}

function ClickContact({ click }: { click: WhatsAppClickRow }) {
  if (!click.conversation_id) {
    return <p className="text-[11px] text-brand-muted mt-1.5">Sin mensaje</p>
  }
  const name = click.contact_name ?? 'Contacto sin nombre'
  if (!click.can_open) {
    return (
      <p className="text-[11px] text-brand-muted mt-1.5">
        Escribió {name} · lo atiende {click.assigned_name ?? 'otra persona'}
      </p>
    )
  }
  return (
    <Link
      href={`/admin?c=${click.conversation_id}`}
      className="inline-block mt-1.5 text-xs font-semibold text-brand-dark underline underline-offset-2"
    >
      Abrir conversación con {name}
      {click.assigned_name ? ` · ${click.assigned_name}` : ''}
    </Link>
  )
}

// El source se guarda como `whatsapp:<placement>` en lib/useWhatsAppCTA.ts.
function placementLabel(source: string): string {
  return source.split(':')[1] ?? source
}
