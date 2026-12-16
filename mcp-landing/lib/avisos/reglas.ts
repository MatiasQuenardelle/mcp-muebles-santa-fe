// Avisos al equipo: cuándo se manda cada uno y qué dice. Sin base ni red: `npm test`.

/** Horas de trabajo sin atender antes de que salte la alarma. */
export const HORAS_SIN_ATENDER = 3

// Lunes a sábado de 9 a 20, hora de Santa Fe. Argentina no cambia la hora desde
// 2009: alcanza con correr el reloj 3 horas, sin tablas de zonas.
const OFFSET_MS = -3 * 60 * 60 * 1000
const INICIO = 9
const FIN = 20
const DIA_MS = 24 * 60 * 60 * 1000
const HORA_MS = 60 * 60 * 1000

function esDiaHabil(localMs: number): boolean {
  return new Date(localMs).getUTCDay() !== 0 // 0 = domingo
}

/** Si a esa hora se le puede escribir a alguien del equipo. */
export function enHorario(fecha: Date): boolean {
  const local = fecha.getTime() + OFFSET_MS
  const hora = new Date(local).getUTCHours()
  return esDiaHabil(local) && hora >= INICIO && hora < FIN
}

/** Minutos de horario de trabajo entre dos momentos (0 si `hasta` es anterior). */
export function minutosHabiles(desde: Date, hasta: Date): number {
  const inicio = desde.getTime() + OFFSET_MS
  const fin = hasta.getTime() + OFFSET_MS
  if (fin <= inicio) {
    return 0
  }
  let total = 0
  for (let dia = Math.floor(inicio / DIA_MS) * DIA_MS; dia < fin; dia += DIA_MS) {
    if (!esDiaHabil(dia)) {
      continue
    }
    const abre = Math.max(dia + INICIO * HORA_MS, inicio)
    const cierra = Math.min(dia + FIN * HORA_MS, fin)
    if (cierra > abre) {
      total += cierra - abre
    }
  }
  return Math.floor(total / 60_000)
}

export function sinAtenderDemasiado(asignadoEl: Date, ahora: Date): boolean {
  return minutosHabiles(asignadoEl, ahora) >= HORAS_SIN_ATENDER * 60
}

/** "Laura Gómez (342 456-7890)", con lo que haya. */
export function describirCliente(nombre: string | null, telefono: string | null): string {
  const tel = formatearTelefono(telefono)
  const limpio = nombre?.trim()
  if (limpio && tel) return `${limpio} (${tel})`
  return limpio || tel || 'sin nombre'
}

function formatearTelefono(telefono: string | null): string | null {
  const digitos = (telefono ?? '').replace(/\D/g, '')
  if (!digitos) return null
  const nacional = digitos.replace(/^549?/, '')
  if (nacional.length === 10) {
    return `${nacional.slice(0, 3)} ${nacional.slice(3, 6)}-${nacional.slice(6)}`
  }
  return digitos
}

/** Primer nombre, para el saludo. */
export function primerNombre(nombre: string): string {
  return nombre.trim().split(/\s+/)[0] || nombre
}

/**
 * Meta rechaza parámetros de plantilla con saltos de línea, tabs o más de 4
 * espacios seguidos.
 */
export function paraPlantilla(texto: string, max = 200): string {
  const limpio = texto.replace(/[\n\r\t]+/g, ' ').replace(/ {2,}/g, ' ').trim()
  return limpio.length > max ? `${limpio.slice(0, max - 1)}…` : limpio
}

export const MOTIVOS = {
  nuevo: 'te asignaron un cliente nuevo',
  llamada: (franja: string) => `un cliente pidió que lo llamen (${franja})`,
  reasignado: (de: string) => `te pasaron un cliente que ${de} no atendió en ${HORAS_SIN_ATENDER} horas`,
  alarmaPasado: (de: string, a: string) =>
    `un cliente estuvo ${HORAS_SIN_ATENDER} horas sin atender con ${de} y se lo pasé a ${a}`,
  alarmaSinOtra: (de: string) => `un cliente lleva ${HORAS_SIN_ATENDER} horas sin atender con ${de}`,
} as const
