// Adjuntos y semáforo del chat. Corre con `npm test`.

import assert from 'node:assert/strict'
import test from 'node:test'
import { acortarNombre, leerAdjunto } from '../lib/whatsapp/adjuntos.ts'
import { semaforo } from '../lib/whatsapp/semaforo.ts'
import { leerMensajeRecibido } from '../lib/whatsapp/webhook.ts'

const URL_KAPSO = 'https://app.kapso.ai/rails/active_storage/blobs/redirect/eyJf--c3c4/'

test('una foto y un PDF de Kapso se leen sin mostrar el link', () => {
  const foto = leerAdjunto(
    `Image attached (image_7e642b7f6571.jpeg) [Size: 63.9 KB | Type: image/jpeg] URL: ${URL_KAPSO}image_7e642b7f6571.jpeg`,
    'image'
  )
  assert.equal(foto?.nombre, 'Foto')
  assert.equal(foto?.tamano, '63.9 KB')
  assert.equal(foto?.leyenda, null)

  const pdf = (nombre: string) =>
    leerAdjunto(`Document attached (${nombre}) [Size: 57.8 KB | Type: application/pdf] URL: ${URL_KAPSO}x.pdf`, 'document')
  assert.equal(pdf('document_2664d5adbe9b.pdf')?.nombre, 'Documento PDF')
  assert.equal(pdf('plano-cocina.pdf')?.nombre, 'plano-cocina.pdf')
})

test('una foto con leyenda conserva el archivo desde el webhook', () => {
  const dato = leerMensajeRecibido({
    phone_number_id: '111',
    conversation: { phone_number: '5493425550101' },
    message: {
      id: 'w1',
      type: 'image',
      image: { caption: 'así está hoy' },
      kapso: { media_url: `${URL_KAPSO}a.jpeg` },
    },
  })
  const adjunto = leerAdjunto(dato?.content ?? '', 'image')
  assert.equal(adjunto?.leyenda, 'así está hoy')
  assert.equal(adjunto?.url, `${URL_KAPSO}a.jpeg`)
})

test('lo que escribe un cliente nunca se carga como adjunto', () => {
  assert.equal(leerAdjunto('Image attached (a.png) URL: https://app.kapso.ai/a.png', 'text'), null)
  assert.equal(leerAdjunto('📷 Foto: mirá URL: https://otro-sitio.com/a.png', 'image'), null)
  assert.equal(leerAdjunto('📷 Foto', 'image'), null)
})

test('un nombre largo se corta y conserva la extensión', () => {
  const corto = acortarNombre('presupuesto-final-cocina-completa-version-3.pdf')
  assert.equal(corto.length, 32)
  assert.match(corto, /….pdf$/)
})

test('semáforo: bot activo, pausado por humana y fuera de 24 h', () => {
  const ahora = Date.parse('2026-12-20T15:00:00Z')
  const hace = (horas: number) => new Date(ahora - horas * 3_600_000)
  assert.equal(semaforo('AUTO', null, hace(1), ahora).titulo, 'Bot activo')
  assert.equal(semaforo('AUTO', 'SUGGEST', hace(1), ahora).titulo, 'Pausado por humana')
  assert.equal(semaforo('SUGGEST', null, hace(1), ahora).titulo, 'Bot sin contestar')
  assert.equal(semaforo('AUTO', null, hace(25), ahora).titulo, 'Fuera de 24 h')
  assert.equal(semaforo('AUTO', null, null, ahora).titulo, 'Fuera de 24 h')
  assert.match(semaforo('AUTO', null, hace(21), ahora).detalle, /Quedan 3 h/)
})
