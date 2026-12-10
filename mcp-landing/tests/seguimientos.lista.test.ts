// Pestañas y fechas de Seguimientos, y "Te necesitan". Corre con `npm test`.

import assert from 'node:assert/strict'
import test from 'node:test'
import { cuando, diasDelSelector, filtrar, ordenar, principioDeMes, aInstante, partesLocales } from '../lib/seguimientos/lista.ts'
import { isDue, isDueSoon, type Lead } from '../lib/seguimientos/vencimientos.ts'
import { esHandoffDeRuteo, leerHandoff, pedidoDeLlamada } from '../lib/whatsapp/atencion.ts'

const now = new Date('2026-12-02T13:00:00Z') // miércoles 10:00 en Santa Fe
const hace = (horas: number) => new Date(now.getTime() - horas * 3_600_000).toISOString()
const en = (horas: number) => new Date(now.getTime() + horas * 3_600_000).toISOString()

function lead(extra: Partial<Lead> = {}): Lead {
  return {
    id: 'a', name: 'Ana', phone: '543425000000', status: 'seguir', temperature: 'tibio',
    temperatureAi: 'tibio', temperatureOwner: null, summary: null, nextStep: null,
    followUpAt: en(48), scheduledAt: null, draft: null, customerWaiting: false, pending: true,
    archived: false, customer: false, stage: 'contactado', lastInboundAt: hace(30), lastOutboundAt: hace(29),
    assignedName: null, analyzedAt: null, ...extra,
  }
}

test('la fecha que pone una persona le gana a la de la IA', () => {
  assert.equal(isDue(lead({ followUpAt: hace(1), scheduledAt: en(24) }), now), false)
  assert.equal(isDue(lead({ followUpAt: en(24), scheduledAt: hace(1) }), now), true)
})

test('si el cliente escribió después de programar, toca escribir ya', () => {
  const l = lead({ scheduledAt: en(72), customerWaiting: true })
  assert.equal(isDue(l, now), true)
  assert.deepEqual(cuando(l, now), { tramo: 'ya', texto: 'Ahora · te escribió' })
})

test('pestañas: clientes, descartados y para retomar a los 14 días', () => {
  const leads = [
    lead({ id: 'seguir' }),
    lead({ id: 'cliente', customer: true }),
    lead({ id: 'archivado', archived: true }),
    lead({ id: 'dormido', lastInboundAt: hace(24 * 20), lastOutboundAt: hace(24 * 15) }),
    lead({ id: 'ya', followUpAt: hace(1) }),
  ]
  const ids = (f: Parameters<typeof filtrar>[1]) => filtrar(leads, f, now).map((l) => l.id).sort()
  assert.deepEqual(ids('seguir'), ['seguir', 'ya'])
  assert.deepEqual(ids('ahora'), ['ya'])
  assert.deepEqual(ids('retomar'), ['dormido'])
  assert.deepEqual(ids('clientes'), ['cliente'])
  assert.deepEqual(ids('descartados'), ['archivado'])
})

test('orden: primero lo vencido, y entre lo vencido quien espera respuesta', () => {
  const orden = ordenar(
    [
      lead({ id: 'despues', followUpAt: en(72) }),
      lead({ id: 'seguir-vencido', followUpAt: hace(2) }),
      lead({ id: 'responder', status: 'responder', followUpAt: hace(1) }),
      lead({ id: 'sin-nada', pending: false, followUpAt: null }),
    ],
    now
  ).map((l) => l.id)
  assert.deepEqual(orden, ['responder', 'seguir-vencido', 'despues', 'sin-nada'])
})

test('la insignia de cuándo', () => {
  assert.equal(cuando(lead({ followUpAt: en(3) }), now).texto, 'Hoy 13:00')
  assert.equal(cuando(lead({ followUpAt: en(24) }), now).tramo, 'manana')
  assert.equal(cuando(lead({ pending: false, followUpAt: null }), now).tramo, 'nada')
  assert.equal(isDueSoon(lead({ followUpAt: en(0.4) }), now), true)
})

test('principio de mes salta el fin de semana', () => {
  assert.equal(principioDeMes(new Date('2026-12-15T15:00:00Z')), '2027-01-01') // viernes
  assert.equal(principioDeMes(new Date('2026-07-10T15:00:00Z')), '2026-08-03') // 1/8 cae sábado
  assert.equal(principioDeMes(new Date('2027-01-10T15:00:00Z')), '2027-02-01') // lunes
})

test('el selector ofrece hoy, 13 días más y saltos largos; la hora es la de Santa Fe', () => {
  const dias = diasDelSelector(now)
  assert.equal(dias.length, 17)
  assert.equal(dias[0].label, 'Hoy')
  assert.equal(aInstante('2026-12-03', '10:30'), '2026-12-03T13:30:00.000Z')
  assert.deepEqual(partesLocales('2026-12-03T13:30:00.000Z'), { dia: '2026-12-03', hora: '10:30' })
})

test('handoff de Kapso: se lee el evento y se ignora el del nodo de ruteo', () => {
  const evento = {
    workflow_id: 'wf', whatsapp_conversation_id: 'conv',
    handoff: { reason: 'Quiere hablar con Marcelo', source: 'agent_tool' },
  }
  assert.deepEqual(leerHandoff(evento), {
    workflowId: 'wf', conversationId: 'conv', reason: 'Quiere hablar con Marcelo', source: 'agent_tool',
  })
  assert.equal(leerHandoff({ workflow_id: 'wf' }), null)
  assert.equal(esHandoffDeRuteo('action_step'), true)
  assert.equal(esHandoffDeRuteo('agent_tool'), false)
})

test('el bot sacó la franja para llamar', () => {
  assert.equal(pedidoDeLlamada('LLAMADA: hoy de 17 a 19 hs. Cocina en L'), 'hoy de 17 a 19 hs. Cocina en L')
  assert.equal(pedidoDeLlamada('  **Llamada**:  mañana a la tarde\n'), 'mañana a la tarde')
  assert.equal(pedidoDeLlamada('Quiere hablar con Marcelo'), null)
  assert.equal(pedidoDeLlamada('LLAMADA:   '), null)
  assert.equal(pedidoDeLlamada(undefined), null)
})
