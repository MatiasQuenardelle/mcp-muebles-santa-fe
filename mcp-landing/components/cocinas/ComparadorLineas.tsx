import { COMPARATIVA, LINEAS, type LineaId } from './data'
import { cotizar, type Seleccion } from './cotizar'
import { formatearPesos } from './ui'

const FILAS = [
  { clave: 'tablero', titulo: 'Tablero' },
  { clave: 'cajones', titulo: 'Cajones' },
  { clave: 'apertura', titulo: 'Apertura' },
  { clave: 'diseno', titulo: 'Diseño' },
  { clave: 'colocacion', titulo: 'Colocación' },
] as const

/** Las cuatro líneas con las medidas que ya eligió el cliente: cuánto y por qué. */
export default function ComparadorLineas({
  seleccion,
  onElegir,
}: {
  seleccion: Seleccion
  onElegir: (linea: LineaId) => void
}) {
  const totales = LINEAS.map((l) => ({ linea: l, ...cotizar({ ...seleccion, linea: l.id }) }))
  const actual = totales.find((t) => t.linea.id === seleccion.linea)!.total

  return (
    <div className="mt-8 rounded-lg bg-white p-6 sm:p-9">
      <h3 className="font-display text-[26px] font-semibold leading-tight text-brand-dark">
        Tu misma cocina, en las cuatro líneas
      </h3>
      <p className="mt-2 max-w-[60ch] text-[14px] leading-relaxed text-brand-muted">
        Mismas medidas y mismos módulos. Mirá cuánto cambia el precio y qué te llevás en cada una.
      </p>

      {/* En el celular, los cuatro precios juntos antes del detalle. */}
      <ul className="mt-6 divide-y divide-brand-border rounded-lg border border-brand-border sm:hidden">
        {totales.map(({ linea, total }) => {
          const elegida = linea.id === seleccion.linea
          return (
            <li key={linea.id}>
              <button
                type="button"
                onClick={() => onElegir(linea.id)}
                aria-pressed={elegida}
                className={`flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2.5 text-left ${
                  elegida ? 'bg-brand-gold/15' : ''
                }`}
              >
                <span className="min-w-0">
                  <span className="block text-[14px] font-semibold text-brand-dark">
                    {elegida ? '✓ ' : ''}
                    {linea.nombre}
                  </span>
                  <span className="block text-[12px] text-brand-muted">{COMPARATIVA[linea.id].resumen}</span>
                </span>
                <span className="flex-shrink-0 font-display text-[18px] tabular-nums text-brand-dark">
                  {formatearPesos(total)}
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      <div className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {totales.map(({ linea, total }) => {
          const datos = COMPARATIVA[linea.id]
          const elegida = linea.id === seleccion.linea
          const diferencia = total - actual
          return (
            <article
              key={linea.id}
              className={`flex min-w-0 flex-col rounded-lg border p-5 ${
                elegida ? 'border-brand-gold bg-brand-gold/[0.07] ring-1 ring-brand-gold' : 'border-brand-border'
              }`}
            >
              <h4 className="font-display text-[20px] font-semibold text-brand-dark">{linea.nombre}</h4>
              <p className="mt-1 font-display text-[27px] leading-none tabular-nums text-brand-dark">
                {formatearPesos(total)}
              </p>
              <p className="mt-1.5 text-[12.5px] font-semibold text-brand-muted">
                {elegida
                  ? 'La que estás armando'
                  : diferencia === 0
                    ? 'Mismo precio'
                    : `${formatearPesos(Math.abs(diferencia))} ${diferencia > 0 ? 'más' : 'menos'}`}
              </p>
              <dl className="mt-4 flex-1 space-y-2.5 border-t border-brand-border pt-4 text-[13px] leading-snug">
                {FILAS.map((f) => (
                  <div key={f.clave} className="grid grid-cols-[5.2rem_1fr] gap-2">
                    <dt className="text-brand-muted">{f.titulo}</dt>
                    <dd className="font-medium text-brand-dark">{datos[f.clave]}</dd>
                  </div>
                ))}
                <div className="grid grid-cols-[5.2rem_1fr] gap-2">
                  <dt className="text-brand-muted">Equipada</dt>
                  <dd className="font-medium text-brand-dark">
                    {linea.id === 'topeDeGama'
                      ? 'LED, puerta vidriada, cubertero y porta residuos'
                      : 'Lo que sumes en adicionales'}
                  </dd>
                </div>
              </dl>
              <button
                type="button"
                onClick={() => onElegir(linea.id)}
                disabled={elegida}
                className="mt-5 min-h-11 rounded-md border border-brand-dark/20 text-[13px] font-bold text-brand-dark transition-colors hover:border-brand-gold hover:bg-brand-gold disabled:border-transparent disabled:bg-brand-gold"
              >
                {elegida ? '✓ Elegida' : `Elegir ${linea.nombre}`}
              </button>
            </article>
          )
        })}
      </div>
    </div>
  )
}
