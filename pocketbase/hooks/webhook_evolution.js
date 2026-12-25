routerAdd('POST', '/backend/v1/webhook/evolution', (e) => {
  let requestId = 'wh_' + $security.randomString(12)
  let stage = 'request_body'
  const warn = (message, ...fields) => {
    // O Console do Skip Cloud exibe o texto do registro.
    console.warn(message + ' request_id=' + requestId + ' stage=' + stage)
    $app.logger().warn(message, 'request_id', requestId, ...fields)
  }
  const error = (message, ...fields) => {
    console.error(message + ' request_id=' + requestId + ' stage=' + stage)
    $app.logger().error(message, 'request_id', requestId, ...fields)
  }

  const configuredSecret = $secrets.get('EVOLUTION_WEBHOOK_SECRET') || ''
  const receivedSecret = e.request.header.get('X-Bitzaap-Webhook-Secret') || ''

  if (!configuredSecret) {
    error('Evolution webhook secret not configured')
    return e.json(503, { ok: false, error: 'Webhook not configured' })
  }

  if (receivedSecret !== configuredSecret) {
    warn('Evolution webhook rejected due to invalid authentication')
    return e.json(401, { ok: false, error: 'Unauthorized' })
  }

  try {
    const body = e.requestInfo().body
    const instanceName = body?.instance
    if (!instanceName) return e.json(200, { ok: true })

    stage = 'instance_lookup'
    const instance = $app.findFirstRecordByData('whatsapp_instances', 'instance_name', instanceName)
    const userId = instance.getString('user_id')
    const organizationId = instance.getString('organization_id')
    if (!organizationId) throw new Error('Instance without organization')

    stage = 'connection_update'
    if (body.event === 'qrcode.updated' || body.event === 'QRCODE_UPDATED') {
      const qr = body.data?.qrcode?.base64 || body.data?.base64
      if (qr && instance.getString('status') !== 'connected') {
        instance.set('qrcode', qr)
        instance.set('status', 'connecting')
        $app.saveNoValidate(instance)
      }
      return e.json(200, { ok: true })
    }
    if (body.event === 'connection.update' || body.event === 'CONNECTION_UPDATE') {
      const state = body.data?.state
      if (state === 'open') {
        instance.set('status', 'connected')
        instance.set('qrcode', '')
        $app.saveNoValidate(instance)
      } else if (state === 'close' || state === 'refused') {
        const wasDisconnected = instance.getString('status') === 'disconnected'
        instance.set('status', 'disconnected')
        instance.set('qrcode', '')
        $app.saveNoValidate(instance)
        if (!wasDisconnected) {
          warn('WhatsApp session went offline', 'instance_id', instance.id, 'state', state)
        }
      }
      return e.json(200, { ok: true })
    }

    if (body.event === 'messages.upsert' || body.event === 'MESSAGES_UPSERT') {
      stage = 'message_parse'
      const msgData = body.data?.message
      if (!msgData) return e.json(200, { ok: true })

      const remoteJid = body.data?.key?.remoteJid
      if (!remoteJid || remoteJid === 'status@broadcast') return e.json(200, { ok: true })

      const fromMe = body.data?.key?.fromMe
      const messageId = body.data?.key?.id
      if (!messageId) return e.json(200, { ok: true })
      // Mesmo identificador do hook de resposta, sem registrar o ID da Evolution.
      requestId = 'wa_' + $security.sha256(instance.id + ':' + String(messageId)).slice(0, 24)
      const pushName = body.data?.pushName || remoteJid.split('@')[0]

      // A Evolution pode reenviar o mesmo evento durante reconexões. A
      // deduplicação precisa ocorrer antes de baixar mídia ou alterar o
      // contato, garantindo idempotência completa da repetição.
      try {
        $app.findFirstRecordByFilter(
          'whatsapp_messages',
          'organization_id = {:organizationId} && instance_id = {:instanceId} && message_id = {:messageId}',
          { organizationId, instanceId: instance.id, messageId },
        )
        return e.json(200, { ok: true, duplicate: true })
      } catch (_) {}

      let type = 'text'
      let mimeType = ''
      let fileName = ''
      let mediaBase64 = ''
      let text = ''

      const decodeBase64 = (value) => {
        const b64 = String(value || '').replace(/[^A-Za-z0-9+/=]/g, '')
        if (!b64) return new Uint8Array(0)
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
        const lookup = new Uint8Array(256)
        for (let i = 0; i < chars.length; i++) lookup[chars.charCodeAt(i)] = i

        let bufferLength = b64.length * 0.75
        if (b64[b64.length - 1] === '=') bufferLength--
        if (b64[b64.length - 2] === '=') bufferLength--

        const bytes = new Uint8Array(bufferLength)
        let position = 0
        for (let i = 0; i < b64.length; i += 4) {
          const encoded1 = lookup[b64.charCodeAt(i)]
          const encoded2 = lookup[b64.charCodeAt(i + 1)]
          const encoded3 = lookup[b64.charCodeAt(i + 2)]
          const encoded4 = lookup[b64.charCodeAt(i + 3)]
          bytes[position++] = (encoded1 << 2) | (encoded2 >> 4)
          if (position < bufferLength) {
            bytes[position++] = ((encoded2 & 15) << 4) | (encoded3 >> 2)
          }
          if (position < bufferLength) {
            bytes[position++] = ((encoded3 & 3) << 6) | (encoded4 & 63)
          }
        }
        return bytes
      }

      const extFromMime = (mt) => {
        if (!mt) return ''
        const sub = mt.split(';')[0].split('/')[1] || ''
        if (sub === 'jpeg') return 'jpg'
        if (sub === 'mpeg') return 'mp3'
        if (sub === 'quicktime') return 'mov'
        if (sub.indexOf('ogg') !== -1) return 'ogg'
        return sub
      }

      if (msgData.imageMessage) {
        type = 'image'
        mimeType = msgData.imageMessage.mimetype || 'image/jpeg'
        text = msgData.imageMessage.caption || ''
        fileName = 'image.' + (extFromMime(mimeType) || 'jpg')
      } else if (msgData.audioMessage) {
        type = 'audio'
        mimeType = msgData.audioMessage.mimetype || 'audio/ogg'
        fileName = 'audio.' + (extFromMime(mimeType) || 'ogg')
      } else if (msgData.documentMessage) {
        type = 'document'
        mimeType = msgData.documentMessage.mimetype || 'application/octet-stream'
        fileName = msgData.documentMessage.fileName || 'document'
        text = msgData.documentMessage.caption || ''
      } else if (msgData.videoMessage) {
        type = 'video'
        mimeType = msgData.videoMessage.mimetype || 'video/mp4'
        text = msgData.videoMessage.caption || ''
        fileName = 'video.' + (extFromMime(mimeType) || 'mp4')
      } else {
        if (msgData.conversation) text = msgData.conversation
        else if (msgData.extendedTextMessage?.text) text = msgData.extendedTextMessage.text
      }

      if (type !== 'text') {
        stage = 'media_download'
        const evoUrl = $secrets.get('EVOLUTION_API_URL')
        const evoKey = $secrets.get('EVOLUTION_API_KEY')
        const evoOrigin = (
          $secrets.get('EVOLUTION_API_ORIGIN') || 'https://airecepcionista.com.br'
        ).replace(/\/$/, '')
        if (evoUrl && evoKey) {
          try {
            let evoUrlSanitized = evoUrl
            if (evoUrlSanitized.endsWith('/')) evoUrlSanitized = evoUrlSanitized.slice(0, -1)

            const mediaRes = $http.send({
              url: evoUrlSanitized + '/chat/getBase64FromMediaMessage/' + instanceName,
              method: 'POST',
              headers: {
                apikey: evoKey,
                Origin: evoOrigin,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                message: {
                  key: body.data?.key,
                  message: msgData,
                },
                convertToMp4: false,
              }),
              timeout: 30,
            })

            const ok = mediaRes.statusCode >= 200 && mediaRes.statusCode < 300
            if (ok && mediaRes.json && mediaRes.json.base64) {
              mediaBase64 = mediaRes.json.base64
            } else {
              warn('Evolution media download failed', 'status', mediaRes.statusCode)
            }
          } catch (_) {
            warn('Evolution media download transport failed')
          }
        } else {
          warn('Evolution media download configuration missing')
        }
      }

      if (type === 'audio' && !fromMe && mediaBase64) {
        stage = 'transcription'
        const openAiKey = $secrets.get('OPENAI_API_KEY') || ''
        if (openAiKey) {
          try {
            const audioBytes = decodeBase64(mediaBase64)
            if (audioBytes.length > 0 && audioBytes.length <= 25 * 1024 * 1024) {
              const formData = new FormData()
              formData.append(
                'file',
                $filesystem.fileFromBytes(audioBytes, fileName || 'audio.ogg'),
              )
              formData.append(
                'model',
                $secrets.get('OPENAI_TRANSCRIPTION_MODEL') || 'gpt-transcribe',
              )

              const transcriptionRes = $http.send({
                url: 'https://api.openai.com/v1/audio/transcriptions',
                method: 'POST',
                headers: { Authorization: 'Bearer ' + openAiKey },
                body: formData,
                timeout: 60,
              })

              if (
                transcriptionRes.statusCode >= 200 &&
                transcriptionRes.statusCode < 300 &&
                transcriptionRes.json &&
                transcriptionRes.json.text
              ) {
                text = String(transcriptionRes.json.text).trim().slice(0, 12000)
              }
              if (!text) {
                warn('Audio transcription returned no text', 'status', transcriptionRes.statusCode)
              }
            } else if (audioBytes.length > 25 * 1024 * 1024) {
              warn('Audio transcription skipped due to size limit')
            } else {
              warn('Audio transcription skipped because the audio is empty')
            }
          } catch (_) {
            warn('Audio transcription transport failed')
          }
        } else {
          warn('Audio transcription credential missing')
        }
      }

      stage = 'contact_save'
      let contact
      try {
        const records = $app.findRecordsByFilter(
          'whatsapp_contacts',
          'organization_id = {:organizationId} && instance_id = {:instanceId} && remote_jid = {:jid}',
          '-created',
          1,
          0,
          { organizationId, instanceId: instance.id, jid: remoteJid },
        )
        if (records.length > 0) {
          contact = records[0]
        } else {
          throw new Error('Not found')
        }
      } catch (_) {
        const contactsCol = $app.findCollectionByNameOrId('whatsapp_contacts')
        contact = new Record(contactsCol)
        contact.set('user_id', userId)
        contact.set('organization_id', organizationId)
        contact.set('instance_id', instance.id)
        contact.set('remote_jid', remoteJid)
        contact.set('name', pushName)
        contact.set('phone', remoteJid.split('@')[0])
      }

      const mediaPreview = {
        image: '📷 Foto',
        audio: text ? '🎵 Áudio: ' + text.slice(0, 120) : '🎵 Áudio',
        document: '📄 Documento',
        video: '🎥 Vídeo',
      }
      contact.set('last_message', type === 'text' ? text : mediaPreview[type] || '📎 Mídia')
      contact.set('last_message_at', new Date().toISOString())
      $app.saveNoValidate(contact)

      stage = 'message_save'
      const msgsCol = $app.findCollectionByNameOrId('whatsapp_messages')
      const msgRecord = new Record(msgsCol)
      msgRecord.set('user_id', userId)
      msgRecord.set('organization_id', organizationId)
      msgRecord.set('instance_id', instance.id)
      msgRecord.set('contact_id', contact.id)
      msgRecord.set('remote_jid', remoteJid)
      msgRecord.set('message_id', messageId)
      msgRecord.set('direction', fromMe ? 'out' : 'in')
      msgRecord.set('body', text)
      msgRecord.set('type', type)
      msgRecord.set('mime_type', mimeType)
      msgRecord.set('file_name', fileName)
      msgRecord.set('caption', text)
      msgRecord.set('sent_at', new Date().toISOString())

      if (mediaBase64) {
        try {
          const bytes = decodeBase64(mediaBase64)
          msgRecord.set('media_file', $filesystem.fileFromBytes(bytes, fileName || 'media'))
        } catch (_) {
          warn('Failed to prepare the media attachment')
        }
      }

      $app.saveNoValidate(msgRecord)
      if (!fromMe) {
        // O hook de resposta também usa este identificador de correlação.
        const event = 'Evolution inbound message saved'
        console.log(event + ' request_id=' + requestId + ' stage=message_save')
        $app.logger().info(event, 'request_id', requestId, 'stage', 'message_save')
      }
    }
  } catch (_) {
    error('Evolution webhook processing failed', 'stage', stage)
    return e.json(500, { ok: false, error: 'Message processing failed' })
  }

  return e.json(200, { ok: true })
})
