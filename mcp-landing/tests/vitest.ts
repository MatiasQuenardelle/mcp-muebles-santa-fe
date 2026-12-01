// Lo mínimo de la API de vitest sobre node:test, para correr tal cual los tests
// portados de zapia-cloudflare (seguimientos.*.test.ts).

import assert from 'node:assert/strict'
import { describe as nodeDescribe, it as nodeIt } from 'node:test'

export const describe = (name: string, fn: () => void) => nodeDescribe(name, fn)

type Each = <T>(cases: readonly T[]) => (name: string, fn: (value: T) => void) => void

const each: Each = (cases) => (name, fn) => {
  for (const value of cases) {
    nodeIt(name.replace('%s', String(value)), () => fn(value))
  }
}

export const it = Object.assign((name: string, fn: () => void) => nodeIt(name, fn), { each })

function contiene(actual: unknown, esperado: unknown): boolean {
  if (typeof actual === 'string') return actual.includes(String(esperado))
  if (Array.isArray(actual)) return actual.some((item) => { try { assert.deepStrictEqual(item, esperado); return true } catch { return false } })
  return false
}

function matchea(actual: unknown, patron: RegExp | string): boolean {
  return typeof patron === 'string' ? String(actual).includes(patron) : patron.test(String(actual))
}

function subconjunto(actual: unknown, esperado: unknown): void {
  if (esperado && typeof esperado === 'object' && !Array.isArray(esperado) && !(esperado instanceof Date)) {
    for (const [clave, valor] of Object.entries(esperado)) {
      subconjunto((actual as Record<string, unknown>)?.[clave], valor)
    }
    return
  }
  assert.deepStrictEqual(actual, esperado)
}

export function expect(actual: unknown) {
  return {
    toBe: (esperado: unknown) => assert.strictEqual(actual, esperado),
    toEqual: (esperado: unknown) => assert.deepStrictEqual(actual, esperado),
    toBeNull: () => assert.strictEqual(actual, null),
    toBeUndefined: () => assert.strictEqual(actual, undefined),
    toBeTruthy: () => assert.ok(actual),
    toBeGreaterThan: (n: number) => assert.ok((actual as number) > n, `${actual} > ${n}`),
    toContain: (esperado: unknown) => assert.ok(contiene(actual, esperado), `esperaba que contenga ${JSON.stringify(esperado)}`),
    toMatch: (patron: RegExp | string) => assert.ok(matchea(actual, patron), `esperaba ${patron}`),
    toMatchObject: (esperado: unknown) => subconjunto(actual, esperado),
    not: {
      toBeNull: () => assert.notStrictEqual(actual, null),
      toContain: (esperado: unknown) => assert.ok(!contiene(actual, esperado), `no esperaba ${JSON.stringify(esperado)}`),
      toMatch: (patron: RegExp | string) => assert.ok(!matchea(actual, patron), `no esperaba ${patron}`),
    },
  }
}
