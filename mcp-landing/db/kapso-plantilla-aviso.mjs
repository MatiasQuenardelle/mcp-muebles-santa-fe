// Crea en la WABA de MCP la plantilla de WhatsApp con la que el panel le avisa al
// equipo (lead nuevo, pedido de llamada, lead sin atender). Se corre una vez:
//   npm run whatsapp:plantilla
// Meta la revisa (suele tardar minutos); hasta que quede APPROVED los avisos fallan
// sin romper nada. Si ya existe, Meta responde que el nombre está tomado.
//
// La plantilla hace falta porque el 342 solo puede mandar texto libre dentro de
// las 24 h de un mensaje de la otra persona, y a la vendedora le escribimos sin
// que ella haya escrito antes.

const WABA_ID = process.env.KAPSO_WABA_ID || '1836707750619741'
const NOMBRE = 'aviso_panel_mcp'
const IDIOMA = 'es_AR'

const apiKey = (process.env.KAPSO_API_KEY ?? '').trim()
if (!apiKey) {
  console.error('Falta KAPSO_API_KEY')
  process.exit(1)
}
const base = (process.env.KAPSO_API_BASE_URL ?? '').trim() || 'https://api.kapso.ai'

const plantilla = {
  name: NOMBRE,
  language: IDIOMA,
  category: 'UTILITY',
  components: [
    {
      type: 'BODY',
      text: 'Hola {{1}}, aviso del panel de MCP Muebles: {{2}}.\nCliente: {{3}}.\nEntrá al panel para atenderlo.',
      example: { body_text: [['Julieta', 'te asignaron un cliente nuevo', 'Laura Gómez (342 456-7890)']] },
    },
    {
      type: 'BUTTONS',
      buttons: [
        {
          type: 'URL',
          text: 'Abrir en el panel',
          url: 'https://mcpmuebles.com/admin?c={{1}}',
          example: ['https://mcpmuebles.com/admin?c=aaaaaaaa-0001-4000-8000-000000000001'],
        },
      ],
    },
  ],
}

const response = await fetch(`${base}/meta/whatsapp/v21.0/${WABA_ID}/message_templates`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
  body: JSON.stringify(plantilla),
})
console.log(response.status, await response.text())
