// Server-only: avisos al equipo por WhatsApp, desde el número del negocio.
//   - Lead nuevo: a quien le cayó (en horario; fuera de horario espera a las 9).
//   - Pedido de llamada: a quien tiene el lead, en el momento.
//   - Lead sin atender HORAS_SIN_ATENDER horas de trabajo: pasa a otra vendedora
//     y se le avisa a ella y a los dueños. Si ya se había pasado una vez, solo
//     se avisa a los dueños (no rebota entre vendedoras).
// Lo corren el webhook de WhatsApp (al toque) y /api/avisos (cada 10 minutos,
// desde GitHub Actions), así un lead de la web tampoco se queda sin aviso.
// Solo recibe avisos quien tiene celular cargado en Usuarios.

import { addActivity, db, SITE_ID } from '@/lib/db'
import { leerConfig } from '@/lib/whatsapp/db'
import { enviarPlantilla } from '@/lib/whatsapp/kapso'
import { telefonoCanonico } from '@/lib/whatsapp/telefono'
import {
  HORAS_SIN_ATENDER,
  MOTIVOS,
  describirCliente,
  enHorario,
  paraPlantilla,
  primerNombre,
  sinAtenderDemasiado,
} from './reglas'

const PLANTILLA = { nombre: 'aviso_panel_mcp', idioma: 'es_AR' }

interface Persona {
  id: string
  name: string
  phone: string | null
  role: 'owner' | 'user'
}

/** 549 + área + número: como WhatsApp identifica a un celular argentino. */
function numeroWhatsapp(phone: string): string | null {
  const canonico = telefonoCanonico(phone)
  if (!canonico) return null
  return canonico.length === 10 ? `549${canonico}` : canonico
}

async function avisar(
  persona: Persona,
  motivo: string,
  cliente: string,
  conversationId: string
): Promise<boolean> {
  const to = persona.phone ? numeroWhatsapp(persona.phone) : null
  if (!to) return false
  const config = await leerConfig()
  if (!config.phone_number_id) return false
  try {
    await enviarPlantilla(config.phone_number_id, to, {
      ...PLANTILLA,
      cuerpo: [paraPlantilla(primerNombre(persona.name), 60), paraPlantilla(motivo), paraPlantilla(cliente)],
      boton: conversationId,
    })
    return true
  } catch (error) {
    console.error(`[avisos] No se pudo avisar a ${persona.name}`, error)
    return false
  }
}

async function duenios(): Promise<Persona[]> {
  const sql = db()
  return (await sql`
    select id, name, phone, role from admin_users
    where active and role = 'owner' and phone is not null
  `) as Persona[]
}

async function avisarADuenios(motivo: string, cliente: string, conversationId: string): Promise<void> {
  for (const duenio of await duenios()) {
    await avisar(duenio, motivo, cliente, conversationId)
  }
}

// ---------------------------------------------------------------------------
// Números del equipo: no son clientes
// ---------------------------------------------------------------------------

let telefonosEquipo: { hasta: number; lista: string[] } | null = null

/** El webhook y el bot ignoran estos números (los avisos salen hacia ellos). */
export async function esTelefonoDelEquipo(phone: string): Promise<boolean> {
  if (!telefonosEquipo || telefonosEquipo.hasta < Date.now()) {
    const sql = db()
    const rows = (await sql`select phone from admin_users where phone is not null`) as Array<{
      phone: string
    }>
    telefonosEquipo = {
      hasta: Date.now() + 60_000,
      lista: rows.map((row) => telefonoCanonico(row.phone)).filter((p): p is string => Boolean(p)),
    }
  }
  const buscado = telefonoCanonico(phone)
  return buscado !== null && telefonosEquipo.lista.includes(buscado)
}

// ---------------------------------------------------------------------------
// Pedido de llamada
// ---------------------------------------------------------------------------

export async function avisarLlamada(conversationId: string, franja: string): Promise<void> {
  const sql = db()
  const rows = (await sql`
    select c.name, coalesce(c.wa_phone, c.phone) as phone,
           u.id as uid, u.name as uname, u.phone as uphone, u.role as urole
    from conversations c
    left join admin_users u on u.id = c.assigned_to and u.active
    where c.id = ${conversationId}::uuid
  `) as Array<{
    name: string | null
    phone: string | null
    uid: string | null
    uname: string | null
    uphone: string | null
    urole: 'owner' | 'user' | null
  }>
  const row = rows[0]
  if (!row) return
  const cliente = describirCliente(row.name, row.phone)
  const motivo = MOTIVOS.llamada(franja)
  if (row.uid && row.uphone) {
    await avisar({ id: row.uid, name: row.uname ?? '', phone: row.uphone, role: row.urole ?? 'user' }, motivo, cliente, conversationId)
    return
  }
  // Nadie a cargo (o sin celular): que se entere el dueño.
  await avisarADuenios(motivo, cliente, conversationId)
}

// ---------------------------------------------------------------------------
// Barrido: leads nuevos y leads sin atender
// ---------------------------------------------------------------------------

// Una pasada a la vez por instancia y no más de una por minuto desde el webhook,
// que recibe muchos eventos seguidos.
let ultimaPasada = 0

export async function procesarAvisosSiToca(): Promise<void> {
  if (Date.now() - ultimaPasada < 60_000) return
  ultimaPasada = Date.now()
  try {
    await procesarAvisos()
  } catch (error) {
    console.error('[avisos] Falló la pasada', error)
  }
}

export async function procesarAvisos(ahora = new Date()): Promise<{ nuevos: number; sinAtender: number }> {
  if (!enHorario(ahora)) {
    return { nuevos: 0, sinAtender: 0 }
  }
  const nuevos = await avisarLeadsNuevos()
  const sinAtender = await revisarSinAtender(ahora)
  return { nuevos, sinAtender }
}

async function avisarLeadsNuevos(): Promise<number> {
  const sql = db()
  // Se marca antes de mandar: si dos pasadas se cruzan, avisa una sola.
  const rows = (await sql`
    update conversations c set aviso_asignacion_at = now()
    from admin_users u
    where c.site_id = ${SITE_ID}
      and u.id = c.assigned_to
      and c.aviso_asignacion_at is null
      and c.assigned_at > now() - interval '2 days'
      and not c.is_demo
      and coalesce(c.wa_phone, c.phone) is not null
    returning c.id, c.name, coalesce(c.wa_phone, c.phone) as phone,
              u.id as uid, u.name as uname, u.phone as uphone, u.role as urole
  `) as Array<{
    id: string
    name: string | null
    phone: string | null
    uid: string
    uname: string
    uphone: string | null
    urole: 'owner' | 'user'
  }>

  let enviados = 0
  for (const row of rows) {
    const persona = { id: row.uid, name: row.uname, phone: row.uphone, role: row.urole }
    if (await avisar(persona, MOTIVOS.nuevo, describirCliente(row.name, row.phone), row.id)) {
      enviados++
    }
  }
  return enviados
}

interface Candidato {
  id: string
  name: string | null
  phone: string | null
  assigned_to: string
  assigned_at: string
  sin_atender_at: string | null
  uname: string
}

async function revisarSinAtender(ahora: Date): Promise<number> {
  const sql = db()
  // Atender = cambiarle el estado, registrar algo (llamada, nota, WhatsApp…) o
  // contestarle desde el panel o el celular. Que lo conteste el bot no cuenta.
  const candidatos = (await sql`
    select c.id, c.name, coalesce(c.wa_phone, c.phone) as phone, c.assigned_to,
           c.assigned_at, c.sin_atender_at, u.name as uname
    from conversations c
    join admin_users u on u.id = c.assigned_to
    where c.site_id = ${SITE_ID}
      and u.role = 'user'
      and c.status = 'nuevo'
      and not c.is_demo
      and c.lead_descartado_at is null
      and c.lead_archivado_at is null
      and coalesce(c.wa_phone, c.phone) is not null
      and c.assigned_at > now() - interval '4 days'
      and (c.sin_atender_at is null or c.sin_atender_at < c.assigned_at)
      and not exists (
        select 1 from activities a
        where a.conversation_id = c.id and a.user_id is not null
          and a.kind <> 'asignacion' and a.created_at >= c.assigned_at
      )
      and not exists (
        select 1 from messages m
        where m.conversation_id = c.id and m.role = 'human' and m.created_at >= c.assigned_at
      )
  `) as Candidato[]

  let alarmas = 0
  for (const candidato of candidatos) {
    if (!sinAtenderDemasiado(new Date(candidato.assigned_at), ahora)) continue
    if (await alarmar(candidato)) alarmas++
  }
  return alarmas
}

async function alarmar(lead: Candidato): Promise<boolean> {
  const sql = db()
  const tomado = (await sql`
    update conversations set sin_atender_at = now()
    where id = ${lead.id}::uuid and assigned_to = ${lead.assigned_to}::uuid
      and (sin_atender_at is null or sin_atender_at < assigned_at)
    returning id
  `) as Array<{ id: string }>
  if (tomado.length === 0) return false

  const cliente = describirCliente(lead.name, lead.phone)
  const yaSePaso = lead.sin_atender_at !== null
  const otra = yaSePaso ? null : await otraVendedora(lead.assigned_to)

  if (!otra) {
    await addActivity(
      lead.id,
      'nota',
      `Lleva ${HORAS_SIN_ATENDER} horas sin atender con ${lead.uname}: se avisó al dueño.`,
      null
    )
    await avisarADuenios(MOTIVOS.alarmaSinOtra(lead.uname), cliente, lead.id)
    return true
  }

  // Se marca el aviso en el mismo UPDATE: el de "lead nuevo" no tiene que salir.
  await sql`
    update conversations set assigned_to = ${otra.id}::uuid, aviso_asignacion_at = now()
    where id = ${lead.id}::uuid
  `
  await addActivity(lead.id, 'asignacion', otra.name, null)
  await addActivity(
    lead.id,
    'nota',
    `Pasó a ${otra.name}: estuvo ${HORAS_SIN_ATENDER} horas sin atender con ${lead.uname}.`,
    null
  )
  await avisar(otra, MOTIVOS.reasignado(lead.uname), cliente, lead.id)
  await avisarADuenios(MOTIVOS.alarmaPasado(lead.uname, otra.name), cliente, lead.id)
  return true
}

/** La vendedora activa con menos leads del mes, sin contar a la de ahora. */
async function otraVendedora(actual: string): Promise<Persona | null> {
  const sql = db()
  const rows = (await sql`
    select u.id, u.name, u.phone, u.role
    from admin_users u
    where u.active and u.role = 'user' and u.password_hash is not null
      and u.id <> ${actual}::uuid
    order by (
      select count(*) from conversations c
      where c.assigned_to = u.id and c.started_at > now() - interval '30 days'
    ), random()
    limit 1
  `) as Persona[]
  return rows[0] ?? null
}
