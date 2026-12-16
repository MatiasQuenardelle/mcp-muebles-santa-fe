// Server-only: avisos al celular de las personas que los activaron en el panel.

import { db } from '@/lib/db'
import { sendWebPush, type VapidKeys } from './webpush'

export interface AvisoPush {
  title: string
  body: string
  /** A dónde lleva al tocarlo. */
  url: string
  /** Mismo tag = reemplaza al aviso anterior en vez de apilarse. */
  tag?: string
}

export function vapidKeys(): VapidKeys | null {
  const publicKey = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? '').trim()
  const privateKey = (process.env.VAPID_PRIVATE_KEY ?? '').trim()
  if (!publicKey || !privateKey) return null
  return { publicKey, privateKey, subject: 'https://mcpmuebles.com' }
}

/** Manda a todos los celulares de la persona. Devuelve a cuántos llegó. Nunca tira error. */
export async function avisarAlCelular(userId: string, aviso: AvisoPush): Promise<number> {
  const vapid = vapidKeys()
  if (!vapid) return 0
  try {
    const sql = db()
    const subs = (await sql`
      select id, endpoint, p256dh, auth from push_subscriptions where user_id = ${userId}::uuid
    `) as Array<{ id: number; endpoint: string; p256dh: string; auth: string }>
    let llegaron = 0
    await Promise.all(
      subs.map(async (sub) => {
        const result = await sendWebPush(sub, aviso, vapid)
        if (result.ok) {
          llegaron++
          await sql`update push_subscriptions set last_success_at = now() where id = ${sub.id}`
        } else if (result.gone) {
          await sql`delete from push_subscriptions where id = ${sub.id}`
        }
      })
    )
    return llegaron
  } catch (error) {
    console.error('[push] No se pudo avisar', error)
    return 0
  }
}

export async function guardarSuscripcion(
  userId: string,
  sub: { endpoint: string; p256dh: string; auth: string }
): Promise<void> {
  const sql = db()
  // El mismo celular puede pasar a otra cuenta (se deslogueó y entró otra persona).
  await sql`
    insert into push_subscriptions (user_id, endpoint, p256dh, auth)
    values (${userId}::uuid, ${sub.endpoint}, ${sub.p256dh}, ${sub.auth})
    on conflict (endpoint) do update
      set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth
  `
}

export async function borrarSuscripcion(userId: string, endpoint: string): Promise<void> {
  const sql = db()
  await sql`delete from push_subscriptions where user_id = ${userId}::uuid and endpoint = ${endpoint}`
}

export async function tieneSuscripcion(userId: string, endpoint: string): Promise<boolean> {
  const sql = db()
  const rows = await sql`
    select 1 from push_subscriptions where user_id = ${userId}::uuid and endpoint = ${endpoint}
  `
  return rows.length > 0
}
