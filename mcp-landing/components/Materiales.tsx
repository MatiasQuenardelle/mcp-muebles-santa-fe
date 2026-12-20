import { PROVEEDORES } from '@/lib/constants'
import Reveal from './cocinas/Reveal'
import { Eyebrow, Titulo } from './cocinas/ui'

// Los materiales que elige MCP. Las marcas acompañan: la página es de MCP, así que
// van nombradas en chico, sin fotos de catálogo ni botones que saquen al cliente.
// Las muestras de color salen de public/materiales/.

const COLORES = [
  { src: '/materiales/egger-h1180.webp', nombre: 'Roble natural' },
  { src: '/materiales/egger-h1181.webp', nombre: 'Roble tabaco' },
  { src: '/materiales/egger-h1145.webp', nombre: 'Roble claro' },
  { src: '/materiales/egger-h1367.webp', nombre: 'Roble Casella' },
  { src: '/materiales/egger-h1714.webp', nombre: 'Nogal' },
  { src: '/materiales/egger-h1199.webp', nombre: 'Roble negro' },
  { src: '/materiales/egger-u665.webp', nombre: 'Verde mineral' },
  { src: '/materiales/egger-u702.webp', nombre: 'Gris cachemira' },
]

const MATERIALES = [
  {
    titulo: 'Placas',
    texto: 'Maderas, lisos y texturas para que tu cocina combine con tu casa. Te ayudamos a elegir.',
    marca: 'Egger',
    url: PROVEEDORES.egger.url,
  },
  {
    titulo: 'Herrajes',
    texto: 'Correderas, bisagras y pistones: lo que hace que un cajón abra y cierre bien todos los días.',
    marca: 'Grupo Euro',
    url: PROVEEDORES.grupoEuro.url,
  },
  {
    titulo: 'Piletas',
    texto: 'De acero inoxidable, simples o dobles, para sumar a la mesada que elijas.',
    marca: 'Johnson',
    url: PROVEEDORES.johnson.url,
  },
]

export default function Materiales() {
  return (
    <section id="materiales" className="bg-brand-sand px-5 py-16 md:py-24">
      <div className="mx-auto max-w-[1180px]">
        <Reveal>
          <div className="max-w-2xl">
            <Eyebrow>Materiales</Eyebrow>
            <Titulo
              className="mt-4 text-[2rem] md:text-[2.6rem]"
              recta="El diseño es nuestro."
              italica="El color lo elegís vos."
            />
            <p className="mt-5 font-body text-[15px] leading-relaxed text-brand-muted">
              En MCP elegimos cada material por cómo responde con el uso, y te mostramos las
              muestras antes de fabricar.
            </p>
          </div>

          <ul className="mt-10 grid grid-cols-4 gap-x-3 gap-y-5 md:grid-cols-8">
            {COLORES.map((c) => (
              <li key={c.src} className="min-w-0 text-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={c.src}
                  alt={`Muestra de color ${c.nombre}`}
                  loading="lazy"
                  decoding="async"
                  className="aspect-square w-full rounded-full border-4 border-white object-cover shadow-md"
                />
                <p className="mt-2.5 font-body text-[12px] leading-tight text-brand-dark">{c.nombre}</p>
              </li>
            ))}
          </ul>

          <dl className="mt-12 grid gap-x-10 gap-y-7 md:grid-cols-3">
            {MATERIALES.map((m) => (
              <div key={m.titulo} className="border-t border-brand-gold/50 pt-5">
                <dt className="font-display text-[21px] font-semibold text-brand-dark">{m.titulo}</dt>
                <dd className="mt-1.5 font-body text-[14px] leading-relaxed text-brand-muted">
                  {m.texto}{' '}
                  <span className="whitespace-nowrap text-[12.5px]">
                    Trabajamos con{' '}
                    <a
                      href={m.url}
                      target="_blank"
                      rel="noopener"
                      className="underline decoration-brand-muted/40 underline-offset-2 hover:text-brand-dark"
                    >
                      {m.marca}
                    </a>
                    .
                  </span>
                </dd>
              </div>
            ))}
          </dl>
        </Reveal>
      </div>
    </section>
  )
}
