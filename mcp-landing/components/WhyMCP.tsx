import Image from 'next/image'

const PASOS = [
  {
    titulo: 'Diseñamos',
    texto: 'Pensamos tu cocina según cómo la vas a usar, y te la mostramos en 3D antes de fabricar.',
  },
  {
    titulo: 'Asesoramos',
    texto: 'Medidas, colores, mesada y presupuesto: te decimos qué conviene para tu espacio.',
  },
  {
    titulo: 'Fabricamos',
    texto: 'Cada mueble se hace en nuestro taller, con las medidas exactas de tu pared.',
  },
  {
    titulo: 'Colocamos',
    texto: 'La instala el mismo equipo que la fabricó, y la deja funcionando.',
  },
]

export default function WhyMCP() {
  return (
    <section id="mcp" className="bg-brand-cream px-5 py-20 md:py-28">
      <div className="mx-auto grid max-w-6xl items-center gap-12 md:grid-cols-[5fr_6fr] md:gap-16">
        <figure>
          <div className="relative aspect-[4/5] overflow-hidden rounded-2xl">
            <Image
              src="/placares/g-taller.jpg"
              alt="Muebles en armado en el taller de MCP Muebles a Medida"
              fill
              sizes="(max-width: 768px) 100vw, 42vw"
              className="object-cover object-[0_52%]"
            />
          </div>
          <figcaption className="mt-3 text-sm text-brand-muted">
            Muebles en armado en nuestro taller.
          </figcaption>
        </figure>

        <div>
          <div className="mb-4 flex items-center gap-3">
            <div className="h-px w-8 bg-brand-gold" />
            <span className="text-sm uppercase tracking-[0.2em] text-brand-gold">Somos MCP</span>
          </div>
          <h2 className="font-serif text-3xl leading-tight md:text-4xl lg:text-[2.9rem]">
            De la idea a tu casa,
            <br />
            todo lo hace MCP.
          </h2>
          <p className="mt-5 max-w-lg leading-relaxed text-brand-muted">
            Más de 20 años haciendo muebles a medida en Santa Fe. Hablás siempre con nosotros: sin
            intermediarios y sin teléfono descompuesto.
          </p>

          <ol className="mt-9 grid gap-x-8 gap-y-7 sm:grid-cols-2">
            {PASOS.map((paso, i) => (
              <li key={paso.titulo} className="border-t-2 border-brand-dark pt-4">
                <h3 className="text-lg font-bold">
                  <span className="mr-2 text-brand-gold">{i + 1}</span>
                  {paso.titulo}
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-brand-muted">{paso.texto}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  )
}
