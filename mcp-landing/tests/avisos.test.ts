// Reglas de los avisos al equipo. Corre con `npm test`.

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  describirCliente,
  enHorario,
  minutosHabiles,
  paraPlantilla,
  primerNombre,
  sinAtenderDemasiado,
} from '../lib/avisos/reglas.ts'

// Horas de Santa Fe (UTC-3) escritas en UTC.
const sf = (iso: string) => new Date(`${iso}-03:00`)

test('horario: lunes a sábado de 9 a 20', () => {
  assert.equal(enHorario(sf('2026-12-16T09:00')), true) // miércoles
  assert.equal(enHorario(sf('2026-12-16T08:59')), false)
  assert.equal(enHorario(sf('2026-12-16T19:59')), true)
  assert.equal(enHorario(sf('2026-12-16T20:00')), false)
  assert.equal(enHorario(sf('2026-12-19T10:00')), true) // sábado
  assert.equal(enHorario(sf('2026-12-20T10:00')), false) // domingo
})

test('minutos hábiles dentro del mismo día', () => {
  assert.equal(minutosHabiles(sf('2026-12-16T10:00'), sf('2026-12-16T13:00')), 180)
  assert.equal(minutosHabiles(sf('2026-12-16T13:00'), sf('2026-12-16T10:00')), 0)
})

test('un lead de la noche empieza a contar a las 9', () => {
  assert.equal(minutosHabiles(sf('2026-12-15T23:00'), sf('2026-12-16T11:00')), 120)
  assert.equal(sinAtenderDemasiado(sf('2026-12-15T23:00'), sf('2026-12-16T11:59')), false)
  assert.equal(sinAtenderDemasiado(sf('2026-12-15T23:00'), sf('2026-12-16T12:00')), true)
})

test('el domingo no cuenta', () => {
  // Sábado 19:00 → lunes 11:00 = 1 h del sábado + 2 h del lunes.
  assert.equal(minutosHabiles(sf('2026-12-19T19:00'), sf('2026-12-21T11:00')), 180)
})

test('textos para la plantilla', () => {
  assert.equal(describirCliente('Laura Gómez', '5493424567890'), 'Laura Gómez (342 456-7890)')
  assert.equal(describirCliente(null, '543424567890'), '342 456-7890')
  assert.equal(describirCliente('  ', null), 'sin nombre')
  assert.equal(primerNombre('Julieta  Pérez'), 'Julieta')
  assert.equal(paraPlantilla('a\nb\t c     d'), 'a b c d')
  assert.equal(paraPlantilla('x'.repeat(10), 5), 'xxxx…')
})
