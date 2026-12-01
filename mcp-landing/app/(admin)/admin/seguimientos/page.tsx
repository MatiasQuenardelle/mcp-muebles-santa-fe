import AdminHeader from '@/components/admin/AdminHeader'
import SeguimientosView from '@/components/admin/seguimientos/SeguimientosView'
import { requireAdminPage } from '@/lib/adminSession'
import { isDatabaseConfigured } from '@/lib/db'
import { esPestana } from '@/lib/seguimientos/lista'
import { contarPendientesDeAnalisis, listarSeguimientos } from '@/lib/seguimientos/servidor'

export const dynamic = 'force-dynamic'

export const metadata = { title: 'Seguimientos · Panel MCP' }

export default async function SeguimientosPage({ searchParams }: { searchParams: { f?: string } }) {
  const user = await requireAdminPage()
  const [leads, pendientes] = isDatabaseConfigured()
    ? await Promise.all([listarSeguimientos(user), contarPendientesDeAnalisis(user)])
    : [[], 0]

  return (
    <main className="px-4 py-6 sm:px-6">
      <div className="max-w-3xl">
        <AdminHeader
          title="Seguimientos"
          subtitle="A quién escribirle y cuándo, según cómo quedó cada chat de WhatsApp"
        />
        <SeguimientosView
          leads={leads}
          pestana={esPestana(searchParams.f) ? searchParams.f : 'seguir'}
          pendientes={pendientes}
        />
      </div>
    </main>
  )
}
