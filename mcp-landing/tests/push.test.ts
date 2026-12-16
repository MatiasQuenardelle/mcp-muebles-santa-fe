// Cifrado de los avisos al celular (Web Push). Corre con `npm test`.

import assert from 'node:assert/strict'
import test from 'node:test'
import { b64urlDecode, b64urlEncode, encryptPayload } from '../lib/push/webpush.ts'

// RFC 8291 §5, "Push Message Encryption Example".
test('cifra igual que el ejemplo del RFC 8291', async () => {
  const body = await encryptPayload(
    {
      p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      auth: 'BTBZMqHH6r4Tts7J_aSIgg',
    },
    new TextEncoder().encode('When I grow up, I want to be a watermelon'),
    {
      salt: b64urlDecode('DGv6ra1nlYgDCS1FRnbzlw'),
      senderKeys: {
        publicKey: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
        privateKey: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
      },
    }
  )
  assert.equal(
    b64urlEncode(body),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'
  )
})
