// Server-only: qué hace el CRM con cada evento del webhook de Kapso.

import { avisarLlamada, esTelefonoDelEquipo } from '@/lib/avisos/equipo'
import { addActivity } from '@/lib/db'
import { MOTIVOS_ATENCION, esHandoffDeRuteo, leerHandoff, pedidoDeLlamada, recortar } from './atencion'
import { pausarPorIntervencionHumana } from './control'
import {
  actualizarEstado,
  agendarLlamada,
  buscarOCrearContacto,
  contactoPorTelefono,
  contarEntrantesRecientes,
  guardarMensaje,
  guardarOverride,
  leerConfig,
  limpiarAtencion,
  marcarAtencion,
  type ConfigWhatsapp,
  type EstadoMensaje,
} from './db'
import { telefonoDeConversacion, terminarConversacion } from './kapso'
import { BUCLE_VENTANA_SEGUNDOS, hayBucle, modoEfectivo } from './modo'
import {
  contenidoVisible,
  leerEstado,
  leerMensajeRecibido,
  type EstadoDeMensaje,
  type EventoKapso,
  type MensajeRecibido,
} from './webhook'

const ESTADO_POR_EVENTO: Record<string, EstadoMensaje> = {
  'whatsapp.message.sent': 'sent',
  'whatsapp.message.delivered': 'delivered',
  'whatsapp.message.read': 'read',
  'whatsapp.message.failed': 'failed',
}

async function procesarRecibido(dato: MensajeRecibido): Promise<void> {
  const content = contenidoVisible(dato.content, dato.messageType)
  if (!content || (await esTelefonoDelEquipo(dato.phone))) {
    return
  }

  const contacto = await buscarOCrearContacto(dato.phone, dato.contactName)
  const guardado = await guardarMensaje({
    conversationId: contacto.id,
    role: 'user',
    content,
    waMessageId: dato.waMessageId,
    status: null,
    messageType: dato.messageType ?? null,
    createdAt: dato.sentAt ?? new Date(),
  })
  if (guardado && contacto.ai_mode_override !== 'OFF') {
    await cortarSiHayBucle(dato, contacto.id)
  }
}

async function cortarSiHayBucle(dato: MensajeRecibido, id: string): Promise<void> {
  if (!hayBucle(await contarEntrantesRecientes(id, BUCLE_VENTANA_SEGUNDOS))) {
    return
  }
  await guardarOverride(id, 'OFF')
  await addActivity(id, 'nota', 'El bot se apagó con este contacto: parecía otro bot en bucle.', null)
  await marcarAtencion(id, MOTIVOS_ATENCION.bucle, null)
  try {
    await terminarConversacion(dato.phoneNumberId, dato.phone)
  } catch (error) {
    console.error('[whatsapp] No se pudo cerrar la charla en bucle', error)
  }
}

async function procesarEstado(dato: EstadoDeMensaje, status: EstadoMensaje): Promise<void> {
  if (await actualizarEstado(dato.waMessageId, status)) {
    return
  }
  // No salió del panel: lo mandó el bot o una persona desde el celular.
  // Ni los avisos que salen hacia el equipo: no son charlas con clientes.
  if (!dato.phone || !dato.content || (await esTelefonoDelEquipo(dato.phone))) {
    return
  }

  const humano = dato.origin === 'business_app'
  const contacto = await buscarOCrearContacto(dato.phone, undefined)
  const guardado = await guardarMensaje({
    conversationId: contacto.id,
    role: humano ? 'human' : 'assistant',
    content: dato.content,
    waMessageId: dato.waMessageId,
    status,
    messageType: dato.messageType ?? null,
    createdAt: dato.sentAt ?? new Date(),
  })
  if (guardado && humano) {
    await pausarPorIntervencionHumana(contacto)
    // Contestó alguien desde el celular: el aviso queda atendido.
    await limpiarAtencion(contacto.id, dato.sentAt ?? new Date())
  }
}

/**
 * El bot le pasó el chat a una persona: queda en "Te necesitan". Solo si el bot
 * era el que tenía que contestar; en SUGGEST u OFF ya lo atiende una persona.
 */
async function procesarHandoff(payload: Record<string, unknown>, config: ConfigWhatsapp): Promise<void> {
  const handoff = leerHandoff(payload)
  if (!handoff || esHandoffDeRuteo(handoff.source) || handoff.workflowId !== config.workflow_id) {
    return
  }
  const phone = await telefonoDeConversacion(handoff.conversationId)
  const contacto = phone ? await contactoPorTelefono(phone) : null
  if (!contacto || modoEfectivo(config.mode, contacto.ai_mode_override) !== 'AUTO') {
    return
  }
  const llamada = pedidoDeLlamada(handoff.reason)
  if (llamada) {
    // Tarea para la vendedora asignada: queda en "Te necesitan" y en el
    // seguimiento de hoy hasta que llame y lo registre.
    await agendarLlamada(contacto.id, llamada)
    if (await marcarAtencion(contacto.id, MOTIVOS_ATENCION.llamada, llamada)) {
      await addActivity(contacto.id, 'nota', `El cliente pidió que lo llamen: ${llamada}`, null)
      await avisarLlamada(contacto.id, llamada)
    }
    return
  }
  const nota = handoff.reason ? recortar(handoff.reason) : null
  if (await marcarAtencion(contacto.id, MOTIVOS_ATENCION.handoff, nota)) {
    await addActivity(
      contacto.id,
      'nota',
      nota ? `El bot pasó el chat a una persona: ${nota}` : 'El bot pasó el chat a una persona.',
      null
    )
  }
}

export async function procesarEvento({ event, payload }: EventoKapso): Promise<void> {
  const config = await leerConfig()

  // El número viene firmado: lo que sea de otro número no es de este negocio.
  const esDelNegocio = (phoneNumberId: string | undefined) =>
    Boolean(config.phone_number_id) && phoneNumberId === config.phone_number_id

  if (event === 'workflow.execution.handoff') {
    await procesarHandoff(payload, config)
    return
  }

  if (event === 'whatsapp.message.received') {
    const dato = leerMensajeRecibido(payload)
    if (dato && esDelNegocio(dato.phoneNumberId)) {
      await procesarRecibido(dato)
    }
    return
  }

  const status = event ? ESTADO_POR_EVENTO[event] : undefined
  if (status) {
    const dato = leerEstado(payload)
    if (dato && esDelNegocio(dato.phoneNumberId)) {
      await procesarEstado(dato, status)
    }
  }
}
