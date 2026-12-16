'use client'

// Avisos al celular (Web Push), como en el panel de Nubera. En iPhone solo andan
// con el panel en la pantalla de inicio (Compartir → Agregar a inicio), nunca en
// una pestaña de Safari o Chrome: por eso "instalar" es un estado aparte con sus
// pasos. La clave pública es NEXT_PUBLIC_VAPID_PUBLIC_KEY.

import { useCallback, useEffect, useState } from 'react'

type Estado = 'cargando' | 'no-soporta' | 'instalar' | 'bloqueado' | 'apagado' | 'activo'

const CLAVE = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ''

function esIphone() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function instalado() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

function soporta() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

function aClave(base64url: string) {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((base64url.length + 3) % 4)
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}

function registrar(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return Promise.resolve(null)
  return navigator.serviceWorker.register('/admin-sw.js', { scope: '/admin' }).catch((error) => {
    console.error('[push] service worker:', error)
    return null
  })
}

const guardar = (sub: PushSubscription) =>
  fetch('/api/admin/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sub.toJSON()),
  })

function useAvisos() {
  const [estado, setEstado] = useState<Estado>('cargando')
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)

  const revisar = useCallback(async () => {
    if (esIphone() && !instalado()) return setEstado('instalar')
    if (!soporta() || !CLAVE) return setEstado('no-soporta')
    if (Notification.permission === 'denied') return setEstado('bloqueado')
    const reg = await registrar()
    const sub = await reg?.pushManager.getSubscription()
    if (!sub) return setEstado('apagado')
    // Activo en el celular: que el servidor también lo tenga (borra los muertos).
    const res = await fetch(`/api/admin/push?endpoint=${encodeURIComponent(sub.endpoint)}`, { cache: 'no-store' }).catch(
      () => null
    )
    const data = res?.ok ? ((await res.json()) as { subscribed: boolean }) : null
    if (data && !data.subscribed) await guardar(sub).catch(() => null)
    setEstado('activo')
  }, [])

  useEffect(() => {
    void revisar()
  }, [revisar])

  // Tiene que salir de un toque: el iPhone solo pide permiso ante un gesto.
  const activar = useCallback(async () => {
    setOcupado(true)
    setError('')
    try {
      const permiso = await Notification.requestPermission()
      if (permiso !== 'granted') {
        setEstado(permiso === 'denied' ? 'bloqueado' : 'apagado')
        return
      }
      const reg = (await registrar()) ?? (await navigator.serviceWorker.ready)
      await navigator.serviceWorker.ready
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: aClave(CLAVE) }))
      if (!(await guardar(sub)).ok) throw new Error('No se pudo guardar. Probá de nuevo.')
      setEstado('activo')
      await fetch('/api/admin/push/prueba', { method: 'POST' }).catch(() => null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron activar los avisos.')
    } finally {
      setOcupado(false)
    }
  }, [])

  const desactivar = useCallback(async () => {
    setOcupado(true)
    setError('')
    try {
      const reg = await navigator.serviceWorker.getRegistration('/admin')
      const sub = await reg?.pushManager.getSubscription()
      if (sub) {
        await fetch('/api/admin/push', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        })
        await sub.unsubscribe()
      }
      setEstado('apagado')
    } catch {
      setError('No se pudieron desactivar. Probá de nuevo.')
    } finally {
      setOcupado(false)
    }
  }, [])

  const probar = useCallback(async () => {
    setOcupado(true)
    setError('')
    try {
      const res = await fetch('/api/admin/push/prueba', { method: 'POST' })
      const data = (await res.json()) as { delivered?: number }
      if (!data.delivered) setError('No llegó a ningún celular. Desactivá y volvé a activar.')
    } catch {
      setError('No se pudo mandar la prueba.')
    } finally {
      setOcupado(false)
    }
  }, [])

  return { estado, error, ocupado, activar, desactivar, probar }
}

const BOTON =
  'mt-2 rounded-xl bg-brand-dark text-brand-gold text-sm font-semibold px-4 py-2.5 disabled:opacity-40'
const CHICO =
  'text-xs font-semibold px-3 py-1.5 rounded-full border border-brand-border bg-white text-brand-dark disabled:opacity-40'

function PasosIphone() {
  return (
    <ol className="mt-2 space-y-1 text-sm text-brand-dark list-decimal list-inside">
      <li>Abrí el panel en <b>Safari</b>.</li>
      <li>
        Tocá <b>Compartir</b> (el cuadrado con la flecha) y después <b>Agregar a inicio</b>.
      </li>
      <li>
        Cerrá Safari y abrí el panel <b>desde el ícono nuevo</b>. Ahí te aparece el botón para activar.
      </li>
    </ol>
  )
}

/**
 * Arriba de Inicio hasta que los avisos estén activos en ese celular. Para las
 * vendedoras no se puede cerrar: es la forma de que no se les pase un cliente.
 */
export function AvisosBanner({ puedeCerrar }: { puedeCerrar: boolean }) {
  const { estado, error, ocupado, activar } = useAvisos()
  const [cerrado, setCerrado] = useState(false)
  const [recien, setRecien] = useState(false)

  if (cerrado || estado === 'cargando' || estado === 'no-soporta') return null
  if (estado === 'activo' && !recien) return null

  return (
    <div className="px-4 pt-4 sm:px-6 max-w-5xl mx-auto">
      <div className="bg-brand-gold/10 border border-brand-gold/60 rounded-2xl p-4 flex gap-3">
        <div className="min-w-0 flex-1">
          {estado === 'activo' ? (
            <p className="text-sm text-brand-dark">
              Listo: te mandé un aviso de prueba. Te va a sonar el celular cuando te caiga un cliente.
            </p>
          ) : (
            <>
              <p className="text-sm font-semibold text-brand-dark">Que te suene el celular cuando te cae un cliente</p>
              {estado === 'instalar' ? (
                <PasosIphone />
              ) : estado === 'bloqueado' ? (
                <p className="text-sm text-brand-dark mt-1">
                  Están bloqueados. Activalos en Ajustes → Notificaciones → Panel MCP.
                </p>
              ) : (
                <button
                  disabled={ocupado}
                  onClick={async () => {
                    await activar()
                    setRecien(true)
                  }}
                  className={BOTON}
                >
                  {ocupado ? 'Activando…' : 'Activar avisos'}
                </button>
              )}
              {error ? <p className="text-xs text-red-700 mt-1.5">{error}</p> : null}
            </>
          )}
        </div>
        {puedeCerrar || estado === 'activo' ? (
          <button onClick={() => setCerrado(true)} aria-label="Cerrar" className="text-brand-muted text-lg leading-none h-6">
            ×
          </button>
        ) : null}
      </div>
    </div>
  )
}

const TEXTO: Record<Estado, string> = {
  cargando: 'Revisando…',
  'no-soporta': 'Este navegador no puede recibir avisos.',
  instalar: 'En iPhone los avisos solo andan con el panel en la pantalla de inicio.',
  bloqueado: 'Están bloqueados en este celular. Activalos en Ajustes → Notificaciones → Panel MCP.',
  apagado: 'Apagados en este celular.',
  activo: 'Activados en este celular.',
}

/** Mi cuenta: el mismo interruptor, siempre a mano (apagar, probar). */
export function AvisosCuenta() {
  const { estado, error, ocupado, activar, desactivar, probar } = useAvisos()
  return (
    <section className="bg-white rounded-2xl border border-brand-border p-4 mb-4">
      <h2 className="text-sm font-semibold text-brand-dark">Avisos en el celular</h2>
      <p className="text-xs text-brand-muted mt-0.5">
        Cuando te cae un cliente, cuando alguien pide que lo llamen y cuando un cliente tuyo lleva 3 horas sin atender.
      </p>
      <p className="text-sm text-brand-dark mt-2">{TEXTO[estado]}</p>
      {estado === 'instalar' ? <PasosIphone /> : null}
      <div className="flex flex-wrap gap-2 mt-2">
        {estado === 'apagado' ? (
          <button onClick={activar} disabled={ocupado} className={CHICO}>
            Activar avisos
          </button>
        ) : null}
        {estado === 'activo' ? (
          <>
            <button onClick={probar} disabled={ocupado} className={CHICO}>
              Mandar una prueba
            </button>
            <button onClick={desactivar} disabled={ocupado} className={CHICO}>
              Desactivar
            </button>
          </>
        ) : null}
      </div>
      {error ? <p className="text-xs text-red-700 mt-1.5">{error}</p> : null}
    </section>
  )
}
