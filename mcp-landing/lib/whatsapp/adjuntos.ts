// Lee los adjuntos de un chat a partir del texto que guarda el webhook, para que el
// panel muestre la foto o un nombre corto y no el link largo de Kapso. Sin base ni
// red: corre con `npm test`.
//
// Formatos guardados:
//   "Image attached (x.jpeg) [Size: 63.9 KB | Type: image/jpeg] URL: https://…"
//   "📷 Foto: así está hoy URL: https://…"   (con leyenda)

export type TipoAdjunto = 'image' | 'video' | 'document' | 'audio' | 'sticker'

export interface Adjunto {
  tipo: TipoAdjunto
  url: string
  nombre: string
  tamano: string | null
  leyenda: string | null
}

const NOMBRES: Record<TipoAdjunto, string> = {
  image: 'Foto',
  video: 'Video',
  document: 'Documento',
  audio: 'Audio',
  sticker: 'Sticker',
}

// Solo se abren archivos de Kapso y de la propia web: un link que escriba un
// cliente nunca se carga solo como imagen.
const HOSTS = ['app.kapso.ai', 'api.kapso.ai', 'www.mcpmuebles.com']

const CON_URL = /^([\s\S]*?)\s*URL:\s*(https:\/\/\S+)\s*$/
const AUTOMATICO = /^\w+ attached(?: \(([^)]*)\))?/i
const LEYENDA = /^(?:📷 Foto|🎥 Video|📄 Documento|🎤 Audio|Sticker)(?::\s*([\s\S]*))?$/
// "document_2664d5adbe9b.pdf": el nombre que inventa Kapso no le dice nada a nadie.
const NOMBRE_INVENTADO = /^(?:image|video|document|audio|sticker)_[0-9a-f]{6,}\./i
const LARGO_NOMBRE = 32

export function acortarNombre(nombre: string): string {
  if (nombre.length <= LARGO_NOMBRE) {
    return nombre
  }
  const punto = nombre.lastIndexOf('.')
  const extension = punto > 0 && nombre.length - punto <= 6 ? nombre.slice(punto) : ''
  return `${nombre.slice(0, LARGO_NOMBRE - extension.length - 1)}…${extension}`
}

function nombreCorto(tipo: TipoAdjunto, archivo: string | undefined): string {
  if (tipo !== 'document') {
    return NOMBRES[tipo]
  }
  if (archivo && !NOMBRE_INVENTADO.test(archivo)) {
    return acortarNombre(archivo)
  }
  const extension = archivo?.match(/\.([a-z0-9]{2,5})$/i)?.[1]
  return extension ? `Documento ${extension.toUpperCase()}` : NOMBRES.document
}

export function leerAdjunto(content: string, messageType: string | null): Adjunto | null {
  if (!messageType || !(messageType in NOMBRES)) {
    return null
  }
  const partes = content.match(CON_URL)
  if (!partes) {
    return null
  }
  let url: URL
  try {
    url = new URL(partes[2])
  } catch {
    return null
  }
  if (!HOSTS.includes(url.hostname)) {
    return null
  }

  const tipo = messageType as TipoAdjunto
  const automatico = partes[1].match(AUTOMATICO)
  const archivo = automatico?.[1] ?? decodificar(url.pathname.split('/').pop() ?? '')
  return {
    tipo,
    url: url.href,
    nombre: nombreCorto(tipo, archivo || undefined),
    tamano: partes[1].match(/\[Size:\s*([^|\]]+?)\s*[|\]]/)?.[1] ?? null,
    leyenda: automatico ? null : partes[1].match(LEYENDA)?.[1]?.trim() || null,
  }
}

function decodificar(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}
