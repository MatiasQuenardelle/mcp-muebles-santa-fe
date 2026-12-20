import type { MesadaId } from '@/lib/precios.mjs'
import { metros, type Seleccion } from './cotizar'

// Vista de frente de lo que se va eligiendo, a escala (1 unidad = 1 cm). Es una
// guía para entender el presupuesto, no el diseño final.

const PISO = 232
const MODULO = 60
const ENTRE_LADOS = 34

const FRENTES = {
  economica: '#EFECE4',
  estandar: '#C39A6B',
  premium: '#4A4D52',
} as const

const COLORES_TOPE: Record<string, string> = {
  Arcilla: '#B59A84',
  'Gris Perla': '#C9C9C5',
  Macadan: '#6E6A66',
  Cubanita: '#8A5F45',
  'Gris Sombra': '#55585C',
}

const MESADAS: Record<MesadaId, string> = {
  grisPerla: '#A9A7A3',
  negroBoreal: '#26282B',
  negroBrasil: '#17181A',
  sinteticoEstandar: '#DCD8CF',
  sinteticoMedida: '#CFCAC0',
}

/** Reparte un largo en módulos de unos 60 cm. */
function modulos(largo: number) {
  const cantidad = Math.max(1, Math.round(largo / MODULO))
  const ancho = largo / cantidad
  return Array.from({ length: cantidad }, (_, i) => ({ x: i * ancho, ancho }))
}

export default function DibujoCocina({ seleccion: s }: { seleccion: Seleccion }) {
  const tope = s.linea === 'topeDeGama'
  const frente =
    s.linea === 'topeDeGama' ? (COLORES_TOPE[s.color] ?? '#B59A84') : FRENTES[s.linea]
  const linea = s.linea === 'economica' ? '#B9B3A6' : 'rgba(0,0,0,0.35)'
  const manija = s.linea === 'premium' ? '#111' : '#7A766E'
  const led = s.alacena.incluido && (tope || s.led)
  const vidrios = tope ? 1 : s.puertasVidrio

  const bajo = s.bajoMesada.incluido ? s.bajoMesada.lados : []
  const alacena = s.alacena.incluido ? s.alacena.lados : []
  const mesada = s.mesada.incluido ? s.mesada.lados : []
  const cantidad = Math.max(bajo.length, alacena.length, mesada.length)
  if (cantidad === 0) {
    return (
      <p className="rounded-md bg-brand-sand px-4 py-10 text-center text-[13px] text-brand-muted">
        Sumá un módulo y acá vas a ver tu cocina.
      </p>
    )
  }

  const lados: { x: number; ancho: number }[] = []
  let cursor = 20
  for (let i = 0; i < cantidad; i++) {
    const ancho = Math.max(bajo[i] ?? 0, alacena[i] ?? 0, mesada[i] ?? 0)
    lados.push({ x: cursor, ancho })
    cursor += ancho + ENTRE_LADOS
  }
  const dibujo = cursor - ENTRE_LADOS + 20
  const total = Math.max(dibujo, 340)
  const margen = (total - dibujo) / 2

  // Los cajones y las puertas de vidrio se reparten de izquierda a derecha.
  let cajonesPorPoner = tope ? s.cajones : 1
  let vidriosPorPoner = vidrios

  return (
    <svg
      viewBox={`0 0 ${total} 262`}
      role="img"
      aria-label="Dibujo de frente de la cocina que estás armando"
      className="block h-auto max-h-[340px] w-full overflow-visible bg-[#F4F1EA]"
    >
      <rect x={-total * 2} y={PISO} width={total * 5} height="30" fill="#E2DCCF" />
      <g transform={`translate(${margen} 0)`}>
        {lados.map((lado, i) => (
          <g key={i} transform={`translate(${lado.x} 0)`}>
            {alacena[i] ? (
              <g>
                {led ? (
                  <polygon
                    points={`0,92 ${alacena[i]},92 ${alacena[i] - 6},138 6,138`}
                    fill="#FFE39A"
                    opacity="0.55"
                  />
                ) : null}
                {modulos(alacena[i]).map((m, j) => {
                  const vidrio = vidriosPorPoner > 0
                  if (vidrio) vidriosPorPoner--
                  return (
                    <g key={j}>
                      <rect x={m.x} y="22" width={m.ancho} height="70" fill={vidrio ? '#DDE7EA' : frente} stroke={linea} strokeWidth="1.2" />
                      {vidrio ? (
                        <g stroke="#3A3A3A" fill="none">
                          <rect x={m.x + 2.5} y="24.5" width={m.ancho - 5} height="65" strokeWidth="2.5" />
                          <path d={`M${m.x + 5} 57h${m.ancho - 10}`} strokeWidth="1" opacity="0.5" />
                        </g>
                      ) : tope ? null : (
                        <rect x={m.x + m.ancho / 2 - 8} y="86" width="16" height="2.2" rx="1" fill={manija} />
                      )}
                    </g>
                  )
                })}
                {led ? <rect x="0" y="92" width={alacena[i]} height="2.5" fill="#FFC93C" /> : null}
              </g>
            ) : null}

            {s.pileta && i === 0 && (bajo[0] || mesada[0]) ? (
              <path
                d={`M${(mesada[0] ?? bajo[0]) * 0.62} 144v-20q0-8 8-8t8 8v3`}
                fill="none"
                stroke="#8C9195"
                strokeWidth="3"
                strokeLinecap="round"
              />
            ) : null}

            {mesada[i] ? (
              <rect x="-2" y="143" width={mesada[i] + 4} height="6" rx="1" fill={MESADAS[s.mesada.material]} />
            ) : null}

            {bajo[i] ? (
              <g>
                {!mesada[i] ? (
                  <rect x="0" y="144" width={bajo[i]} height="5" fill="none" stroke="#A39E96" strokeDasharray="4 3" strokeWidth="1" />
                ) : null}
                <rect x="3" y="224" width={bajo[i] - 6} height="8" fill="#3B3733" />
                {modulos(bajo[i]).map((m, j) => {
                  const enEste = Math.min(3, cajonesPorPoner)
                  cajonesPorPoner -= enEste
                  // Un solo cajón va arriba, con puerta abajo; tres ocupan todo el módulo.
                  const altoCajon = enEste === 3 ? 25 : 20
                  const puerta = 75 - enEste * altoCajon
                  return (
                    <g key={j} stroke={linea} strokeWidth="1.2">
                      {Array.from({ length: enEste }, (_, c) => (
                        <g key={c}>
                          <rect x={m.x} y={149 + c * altoCajon} width={m.ancho} height={altoCajon} fill={frente} />
                          {tope ? null : (
                            <rect x={m.x + m.ancho / 2 - 10} y={154 + c * altoCajon} width="20" height="2.2" rx="1" fill={manija} stroke="none" />
                          )}
                        </g>
                      ))}
                      {puerta > 0 ? (
                        <g>
                          <rect x={m.x} y={224 - puerta} width={m.ancho} height={puerta} fill={frente} />
                          {tope ? null : (
                            <rect x={m.x + m.ancho / 2 - 10} y={229 - puerta} width="20" height="2.2" rx="1" fill={manija} stroke="none" />
                          )}
                        </g>
                      ) : null}
                    </g>
                  )
                })}
                {tope ? <rect x="0" y="149" width={bajo[i]} height="4" fill="#1D1B19" /> : null}
              </g>
            ) : null}

            <text x={lado.ancho / 2} y="252" textAnchor="middle" fontSize="12" fontWeight="600" fill="#1A1714">
              {cantidad > 1 ? `Lado ${i + 1} · ` : ''}
              {metros(lado.ancho)} m
            </text>
          </g>
        ))}
      </g>
    </svg>
  )
}
