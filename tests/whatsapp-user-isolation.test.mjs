import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const readHook = (name) => readFile(new URL(`../pocketbase/hooks/${name}.js`, import.meta.url), 'utf8')
const [sendSource, logoutSource, webhookSource, aiSource] = await Promise.all([
  readHook('message_send'),
  readHook('instance_logout'),
  readHook('webhook_evolution'),
  readHook('on_message_create_ai'),
])

const apiUrl = 'https://evolution.example.test'
const secret = 'test-webhook-secret'
const apiKey = 'test-api-key'

function record(values) {
  return {
    id: values.id,
    values,
    get: (field) => values[field],
    getString: (field) => String(values[field] ?? ''),
    getBool: (field) => values[field] === true,
    set: (field, value) => { values[field] = value },
    toJSON: () => ({ ...values }),
  }
}

// Executa apenas comparações parametrizadas usadas pelos hooks. Sem o predicado
// de usuário/instância, o registro alheio (primeiro da lista) realmente é escolhido.
function matches(row, filter, params = {}) {
  for (const match of filter.matchAll(/\b([a-z_]+)\s*=\s*\{:(\w+)\}/g)) {
    if (row.getString(match[1]) !== String(params[match[2]] ?? '')) return false
  }
  for (const match of filter.matchAll(/\b([a-z_]+)\s*=\s*["']([^"']*)["']/g)) {
    // Papéis agrupados por OR são tratados no acesso à associação abaixo.
    if (match[1] === 'role') continue
    if (row.getString(match[1]) !== match[2]) return false
  }
  return true
}

function errors() {
  return Object.fromEntries([
    ['ForbiddenError', 403], ['BadRequestError', 400],
    ['InternalServerError', 500], ['UnauthorizedError', 401],
  ].map(([name, status]) => [name, class extends Error {
    constructor(message) { super(message); this.name = name; this.status = status }
  }]))
}

function executeSend({
  userId = 'richard',
  instanceOwner = 'richard',
  contactAuthor = instanceOwner,
  organization = 'company-1',
  organizationStatus = 'active',
  membership = true,
  role = 'admin',
  evolutionResponse = { statusCode: 201, json: { key: { id: 'upstream-message' } } },
} = {}) {
  const calls = []
  const saved = []
  const logs = []
  const contact = record({
    id: 'contact-1', user_id: contactAuthor, organization_id: organization,
    instance_id: 'instance-1', remote_jid: '5511999999999@s.whatsapp.net',
  })
  const instance = record({
    id: 'instance-1', user_id: instanceOwner, organization_id: organization,
    instance_name: `session-${instanceOwner}`, status: 'connected',
  })
  let route
  const errorTypes = errors()
  vm.runInNewContext(sendSource, {
    ...errorTypes,
    routerAdd: (_method, _path, handler) => { route = handler },
    Record: class { constructor(collection) { return record({ id: 'new-message', collection: collection.name }) } },
    $apis: { requireAuth: () => Symbol('auth'), bodyLimit: () => Symbol('limit') },
    $security: { randomString: () => 'random-id' },
    $secrets: { get: (name) => ({ EVOLUTION_API_URL: apiUrl, EVOLUTION_API_KEY: apiKey })[name] },
    $app: {
      findRecordById(collection, id) {
        if (collection === 'whatsapp_contacts' && id === contact.id) return contact
        if (collection === 'whatsapp_instances' && id === instance.id) return instance
        if (collection === 'organizations' && id === organization) return record({ id, owner_id: 'leandro', status: organizationStatus })
        throw new Error('Record not found')
      },
      findFirstRecordByFilter(collection, filter, params) {
        assert.equal(collection, 'organization_members')
        if (!membership || organization !== 'company-1') throw new Error('Membership not found')
        const row = record({ user_id: userId, organization_id: 'company-1', status: 'active', role })
        if (!matches(row, filter, params)) throw new Error('Membership not found')
        return row
      },
      findCollectionByNameOrId: (name) => ({ name }),
      saveNoValidate(row) { saved.push({ ...row.values }) },
      logger: () => ({ error(message) { logs.push(message) }, warn() {} }),
    },
    $http: { send(request) { calls.push(JSON.parse(JSON.stringify(request))); return evolutionResponse } },
  })
  let response
  try {
    response = route({
      auth: { id: userId },
      requestInfo: () => ({ body: { contact_id: contact.id, text: 'Mensagem de teste', type: 'text' } }),
      findUploadedFiles: () => [],
      json: (status, body) => ({ status, body }),
    })
  } catch (error) {
    response = { status: error.status, body: { message: error.message } }
  }
  return { response, calls, saved, logs, contact, instance }
}

test('administrador da mesma empresa não envia mensagem pela sessão de outro login', () => {
  const result = executeSend({ userId: 'richard', instanceOwner: 'leandro' })

  assert.equal(result.response.status, 403)
  assert.equal(result.calls.length, 0)
  assert.equal(result.saved.length, 0)
})

test('o autor histórico do contato não concede propriedade sobre a sessão de outra pessoa', () => {
  const result = executeSend({ userId: 'richard', instanceOwner: 'leandro', contactAuthor: 'richard' })

  assert.equal(result.response.status, 403)
  assert.equal(result.calls.length, 0)
  assert.equal(result.saved.length, 0)
})

test('proprietário da empresa também não envia pela sessão pessoal de Richard', () => {
  const result = executeSend({ userId: 'leandro', instanceOwner: 'richard' })

  assert.equal(result.response.status, 403)
  assert.equal(result.calls.length, 0)
  assert.equal(result.saved.length, 0)
})

test('envio permitido usa somente a própria sessão e preserva a empresa e o contato', () => {
  const result = executeSend()

  assert.equal(result.response.status, 200)
  assert.equal(result.calls.length, 1)
  assert.equal(result.calls[0].url, `${apiUrl}/message/sendText/session-richard`)
  const message = result.saved.find((item) => item.collection === 'whatsapp_messages')
  assert.equal(message.instance_id, 'instance-1')
  assert.equal(message.organization_id, 'company-1')
  assert.equal(message.contact_id, 'contact-1')
  assert.equal(message.user_id, 'richard')
  assert.equal(message.message_id, 'upstream-message')
})

test('membro sem vínculo ativo não envia nem usando uma sessão com seu user_id', () => {
  const result = executeSend({ membership: false })

  assert.equal(result.response.status, 403)
  assert.equal(result.calls.length, 0)
  assert.equal(result.saved.length, 0)
})

test('organização inativa impede envio pela própria sessão antes de qualquer chamada externa', () => {
  const result = executeSend({ organizationStatus: 'inactive' })

  assert.equal(result.response.status, 403)
  assert.equal(result.calls.length, 0)
  assert.equal(result.saved.length, 0)
})

test('membro somente leitura não envia mesmo na própria sessão', () => {
  const result = executeSend({ role: 'viewer' })

  assert.equal(result.response.status, 403)
  assert.equal(result.calls.length, 0)
  assert.equal(result.saved.length, 0)
})

test('falha da Evolution gera correlação útil sem registrar conteúdo, telefone ou segredo', () => {
  const result = executeSend({
    evolutionResponse: {
      statusCode: 500,
      json: { message: 'Instance not connected', apiKey: 'segredo-que-nao-deve-aparecer' },
    },
  })

  assert.equal(result.response.status, 500)
  assert.match(result.response.body.message, /Evolution API Error \(evo_random-id\)/)
  assert.equal(result.saved.length, 0)
  assert.equal(result.logs.length, 1)
  assert.match(result.logs[0], /request=evo_random-id/)
  assert.match(result.logs[0], /status=500/)
  assert.match(result.logs[0], /reason=instance_not_connected/)
  assert.doesNotMatch(result.logs[0], /Mensagem de teste|5511999999999|segredo-que-nao-deve-aparecer/)
})


function executeLogout({
  ownInstance = true,
  membership = true,
  requestedInstanceId = 'richard-instance',
} = {}) {
  const userId = 'richard'
  const foreign = record({ id: 'leandro-instance', user_id: 'leandro', organization_id: 'company-1', instance_name: 'session-leandro', status: 'connected' })
  const own = record({ id: 'richard-instance', user_id: userId, organization_id: 'company-1', instance_name: 'session-richard', status: 'connected' })
  const ownSecond = record({ id: 'richard-instance-2', user_id: userId, organization_id: 'company-1', instance_name: 'session-richard-2', status: 'connected' })
  const candidates = [foreign, ownSecond, ...(ownInstance ? [own] : [])]
  const calls = []
  const saves = []
  let route
  vm.runInNewContext(logoutSource, {
    routerAdd: (_method, _path, handler) => { route = handler },
    $apis: { requireAuth: () => Symbol('auth') },
    $secrets: { get: (name) => ({ EVOLUTION_API_URL: apiUrl, EVOLUTION_API_KEY: apiKey })[name] },
    $app: {
      findFirstRecordByFilter(collection, filter, params) {
        if (collection === 'organization_members') {
          if (!membership) throw new Error('Membership not found')
          return record({ role: 'admin', status: 'active', user_id: userId, organization_id: 'company-1' })
        }
        throw new Error(`Unexpected collection: ${collection}`)
      },
      findFirstRecordByData: () => foreign,
      findRecordById(collection, id) {
        if (collection === 'whatsapp_instances') {
          const selected = candidates.find((candidate) => candidate.id === id)
          if (!selected) throw new Error('Instance not found')
          return selected
        }
        assert.equal(collection, 'organizations')
        return record({ id, owner_id: 'leandro', status: 'active' })
      },
      save(row) { saves.push(row.id) },
      saveNoValidate(row) { saves.push(row.id) },
      logger: () => ({ error() {} }),
    },
    $http: { send(request) { calls.push(JSON.parse(JSON.stringify(request))); return { statusCode: 200, json: {} } } },
  })
  const response = route({
    auth: { id: userId },
    requestInfo: () => ({ body: { instance_id: requestedInstanceId } }),
    json: (status, body) => ({ status, body }),
    notFoundError: (message) => ({ status: 404, body: { message } }),
    forbiddenError: (message) => ({ status: 403, body: { message } }),
    unauthorizedError: (message) => ({ status: 401, body: { message } }),
  })
  return { response, calls, saves, foreign, own, ownSecond }
}

test('logout sem sessão própria não desconecta a primeira sessão conectada da empresa', () => {
  const result = executeLogout({ ownInstance: false })

  assert.equal(result.response.status, 403)
  assert.equal(result.calls.length, 0)
  assert.equal(result.saves.length, 0)
  assert.equal(result.foreign.getString('status'), 'connected')
})

test('logout da própria sessão preserva a sessão conectada de Leandro', () => {
  const result = executeLogout()

  assert.equal(result.response.status, 200)
  assert.equal(result.calls.length, 1)
  assert.equal(result.calls[0].url, `${apiUrl}/instance/logout/session-richard`)
  assert.deepEqual(result.saves, ['richard-instance'])
  assert.equal(result.foreign.getString('status'), 'connected')
  assert.equal(result.own.getString('status'), 'disconnected')
  assert.equal(result.ownSecond.getString('status'), 'connected')
})

test('logout desconecta somente a instância solicitada da recepcionista', () => {
  const result = executeLogout({ requestedInstanceId: 'richard-instance-2' })

  assert.equal(result.response.status, 200)
  assert.equal(result.calls[0].url, `${apiUrl}/instance/logout/session-richard-2`)
  assert.deepEqual(result.saves, ['richard-instance-2'])
  assert.equal(result.own.getString('status'), 'connected')
  assert.equal(result.ownSecond.getString('status'), 'disconnected')
})

test('logout não permite desconectar a instância de outro usuário', () => {
  const result = executeLogout({ requestedInstanceId: 'leandro-instance' })

  assert.equal(result.response.status, 403)
  assert.equal(result.calls.length, 0)
  assert.equal(result.saves.length, 0)
  assert.equal(result.foreign.getString('status'), 'connected')
})

test('logout sem associação ativa não chama o provedor', () => {
  const result = executeLogout({ membership: false })

  assert.ok([403, 404].includes(result.response.status))
  assert.equal(result.calls.length, 0)
  assert.equal(result.saves.length, 0)
})

function webhookHarness({
  mediaResponse = { statusCode: 200, json: { base64: 'AQIDBA==' } },
  transcriptionResponse = { statusCode: 200, json: { text: 'Áudio transcrito com sucesso' } },
  textSendStatus = 201,
} = {}) {
  const instances = [
    record({ id: 'leandro-instance', user_id: 'leandro', organization_id: 'company-1', instance_name: 'session-leandro', status: 'connected' }),
    record({ id: 'richard-instance', user_id: 'richard', organization_id: 'company-1', instance_name: 'session-richard', status: 'pending' }),
  ]
  const contacts = []
  const messages = []
  const httpCalls = []
  const logs = []
  const consoleLogs = []
  const saves = []
  const usage = []
  const deliveryEvents = []
  const collections = {
    whatsapp_instances: instances,
    whatsapp_contacts: contacts,
    whatsapp_messages: messages,
    ai_agents: [
      record({ id: 'test-agent', user_id: 'richard', organization_id: 'company-1', instance_id: 'richard-instance', active: true, provider: 'openai', system_prompt: 'Atenda em português.' }),
    ],
    ai_reply_usage: usage,
  }
  let route
  let respond
  let sequence = 0
  class TestFormData {
    constructor() { this.values = [] }
    append(name, value) { this.values.push([name, value]) }
  }
  const context = vm.createContext({
    routerAdd: (_method, path, handler) => {
      if (path === '/backend/v1/webhook/evolution') route = handler
    },
    onRecordAfterCreateSuccess: (handler) => { respond = handler },
    $apis: { requireAuth: () => 'auth-middleware' },
    console: {
      log: (message) => consoleLogs.push(['info', message]),
      warn: (message) => consoleLogs.push(['warn', message]),
      error: (message) => consoleLogs.push(['error', message]),
    },
    $security: {
      randomString: () => 'fixture-id',
      sha256: (value) => createHash('sha256').update(value).digest('hex'),
    },
    Record: class { constructor(collection) { return record({ id: `new-${++sequence}`, collection: collection.name }) } },
    FormData: TestFormData,
    Uint8Array,
    $filesystem: {
      fileFromBytes: (bytes, name) => ({ name, size: bytes.length }),
    },
    $secrets: { get: (name) => ({
      EVOLUTION_WEBHOOK_SECRET: secret,
      EVOLUTION_API_URL: apiUrl,
      EVOLUTION_API_KEY: apiKey,
      OPENAI_API_KEY: 'server-openai-key',
      OPENAI_TRANSCRIPTION_MODEL: 'gpt-transcribe',
    })[name] },
    $app: {
      findRecordById(collection, id) {
        const selected = collections[collection]?.find((row) => row.id === id)
        if (!selected) throw new Error('Record not found')
        return selected
      },
      findFirstRecordByData(collection, field, value) {
        const selected = collections[collection]?.find((row) => row.getString(field) === String(value))
        if (!selected) throw new Error('Record not found')
        return selected
      },
      findRecordsByFilter(collection, filter, _sort, limit, offset, params) {
        return (collections[collection] || []).filter((row) => matches(row, filter, params)).slice(offset, offset + limit)
      },
      findFirstRecordByFilter(collection, filter, params) {
        const selected = (collections[collection] || []).find((row) => matches(row, filter, params))
        if (!selected) throw new Error('Record not found')
        return selected
      },
      findCollectionByNameOrId: (name) => ({ name }),
      save(row) {
        assert.equal(row.values.collection, 'ai_reply_usage')
        usage.push(row)
        deliveryEvents.push('token registrado')
      },
      saveNoValidate(row) {
        saves.push(row.id)
        const list = collections[row.values.collection]
        if (list && !list.some((existing) => existing.id === row.id)) list.push(row)
      },
      logger: () => ({
        info: (...args) => logs.push(args),
        error: (...args) => logs.push(args),
        warn: (...args) => logs.push(args),
      }),
    },
    $http: {
      send(request) {
        httpCalls.push(request)
        if (request.url.includes('/chat/getBase64FromMediaMessage/')) {
          return mediaResponse
        }
        if (request.url === 'https://api.openai.com/v1/audio/transcriptions') {
          return transcriptionResponse
        }
        if (request.url === 'https://httpbin.org/delay/7') return { statusCode: 200 }
        if (request.url === 'https://api.openai.com/v1/responses') {
          return {
            statusCode: 200,
            json: {
              output: [{
                type: 'message',
                content: [
                  { type: 'output_text', text: 'Posso ajudar.' },
                  { type: 'output_text', text: 'Qual serviço você procura?' },
                ],
              }],
            },
          }
        }
        if (request.url === apiUrl + '/message/sendText/session-richard') {
          if (textSendStatus === 201) deliveryEvents.push('envio aceito')
          return { statusCode: textSendStatus, json: { key: { id: 'ai-reply-id' } } }
        }
        throw new Error('Chamada HTTP inesperada')
      },
    },
  })
  vm.runInContext(webhookSource, context)
  vm.runInContext(aiSource, context)
  const emit = (instance, { event = 'messages.upsert', messageId = 'same-upstream-id', text = 'Teste isolado', data, header = secret } = {}) => route({
    request: { header: { get: () => header } },
    requestInfo: () => ({ body: {
      event, instance,
      data: data || { key: { id: messageId, remoteJid: '5511999999999@s.whatsapp.net', fromMe: false }, pushName: 'Contato de teste', message: { conversation: text } },
    } }),
    json: (status, body) => ({ status, body }),
  })
  return { emit, respond, instances, contacts, messages, httpCalls, saves, logs, consoleLogs, usage, deliveryEvents }
}

test('mesmo contato e mesmo message_id em duas sessões geram históricos independentes', () => {
  const h = webhookHarness()
  assert.equal(h.emit('session-leandro').status, 200)
  assert.equal(h.emit('session-richard').status, 200)

  assert.equal(h.contacts.length, 2)
  assert.equal(h.messages.length, 2)
  for (const owner of ['leandro', 'richard']) {
    const contact = h.contacts.find((row) => row.getString('instance_id') === `${owner}-instance`)
    const message = h.messages.find((row) => row.getString('instance_id') === `${owner}-instance`)
    assert.ok(contact, `Contato de ${owner} ausente`)
    assert.ok(message, `Mensagem de ${owner} ausente`)
    assert.equal(contact.getString('user_id'), owner)
    assert.equal(message.getString('user_id'), owner)
    assert.equal(message.getString('contact_id'), contact.id)
    assert.equal(message.getString('organization_id'), 'company-1')
  }
  assert.equal(h.httpCalls.length, 0)
})

test('reenvio do mesmo webhook é deduplicado somente dentro da própria sessão', () => {
  const h = webhookHarness()
  h.emit('session-leandro')
  h.emit('session-richard')
  const savesBeforeDuplicate = h.saves.length
  const duplicate = h.emit('session-richard')

  assert.equal(h.contacts.length, 2)
  assert.equal(h.messages.length, 2)
  assert.equal(h.messages.filter((row) => row.getString('instance_id') === 'richard-instance').length, 1)
  assert.equal(duplicate.body.duplicate, true)
  assert.equal(h.saves.length, savesBeforeDuplicate)
})

test('evento de conexão de Richard não altera o status da instância de Leandro', () => {
  const h = webhookHarness()
  const response = h.emit('session-richard', { event: 'connection.update', data: { state: 'close' } })
  h.emit('session-richard', { event: 'connection.update', data: { state: 'close' } })

  assert.equal(response.status, 200)
  assert.equal(h.instances[0].getString('status'), 'connected')
  assert.equal(h.instances[1].getString('status'), 'disconnected')
  assert.equal(h.contacts.length, 0)
  assert.equal(h.messages.length, 0)
  assert.deepEqual(h.logs, [[
    'WhatsApp session went offline', 'request_id', 'wh_fixture-id',
    'instance_id', 'richard-instance', 'state', 'close',
  ]])
})

const audioEvent = {
  data: {
    key: {
      id: 'audio-upstream-id',
      remoteJid: '5511999999999@s.whatsapp.net',
      fromMe: false,
    },
    pushName: 'Contato de áudio',
    message: { audioMessage: { mimetype: 'audio/ogg; codecs=opus' } },
  },
}

test('webhook baixa, transcreve e protege o áudio antes de acionar a IA', () => {
  const h = webhookHarness()
  const response = h.emit('session-richard', audioEvent)

  assert.equal(response.status, 200)
  assert.equal(h.httpCalls.length, 2)
  assert.match(h.httpCalls[0].url, /getBase64FromMediaMessage\/session-richard/)
  assert.equal(h.httpCalls[1].url, 'https://api.openai.com/v1/audio/transcriptions')
  assert.equal(h.httpCalls[1].headers.Authorization, 'Bearer server-openai-key')
  assert.ok(Array.isArray(h.httpCalls[1].body.values))

  const message = h.messages.find((row) => row.getString('message_id') === 'audio-upstream-id')
  assert.equal(message.getString('type'), 'audio')
  assert.equal(message.getString('body'), 'Áudio transcrito com sucesso')
  assert.deepEqual(message.values.media_file, { name: 'audio.ogg', size: 4 })
  const requestId = 'wa_' + createHash('sha256').update('richard-instance:audio-upstream-id').digest('hex').slice(0, 24)
  assert.deepEqual(h.consoleLogs, [[
    'info', `Evolution inbound message saved request_id=${requestId} stage=message_save`,
  ]])
  assert.deepEqual(h.logs, [[
    'Evolution inbound message saved', 'request_id', requestId, 'stage', 'message_save',
  ]])
  assert.equal(h.emit('session-richard', audioEvent).body.duplicate, true)
  assert.equal(h.consoleLogs.length, 1)
})

for (const textSendStatus of [201, 503]) {
  test(`áudio do webhook chega à IA e o consumo respeita o retorno HTTP ${textSendStatus} do envio`, async () => {
    const h = webhookHarness({ textSendStatus })

    assert.equal(h.emit('session-richard', audioEvent).status, 200)
    const [incoming] = h.messages
    assert.ok(incoming)
    assert.equal(incoming.getString('type'), 'audio')
    assert.equal(h.usage.length, 0)
    await h.respond({ record: incoming, next() {} })

    assert.deepEqual(h.httpCalls.map(({ url }) => url), [
      apiUrl + '/chat/getBase64FromMediaMessage/session-richard',
      'https://api.openai.com/v1/audio/transcriptions',
      'https://httpbin.org/delay/7',
      'https://api.openai.com/v1/responses',
      apiUrl + '/message/sendText/session-richard',
    ])
    assert.deepEqual(JSON.parse(h.httpCalls[3].body).input, [
      { role: 'user', content: 'Áudio transcrito com sucesso' },
    ])
    const reply = 'Posso ajudar.\nQual serviço você procura?'
    assert.equal(JSON.parse(h.httpCalls[4].body).text, reply)

    if (textSendStatus === 201) {
      assert.deepEqual(h.deliveryEvents, ['envio aceito', 'token registrado'])
      assert.equal(h.usage.length, 1)
      assert.equal(h.usage[0].getString('instance_id'), incoming.getString('instance_id'))
      assert.equal(h.usage[0].getString('organization_id'), incoming.getString('organization_id'))
      const [, outgoing] = h.messages
      assert.equal(outgoing.getString('direction'), 'out')
      assert.equal(outgoing.getString('type'), 'text')
      assert.equal(outgoing.getString('body'), reply)
    } else {
      assert.deepEqual(h.deliveryEvents, [])
      assert.equal(h.usage.length, 0)
      assert.equal(h.messages.length, 1)
      const requestId = h.consoleLogs[0][1].match(/request_id=(wa_[a-f0-9]{24})/)?.[1]
      assert.ok(requestId)
      assert.deepEqual(h.consoleLogs[1], [
        'error', `Evolution send failed request_id=${requestId} stage=evolution_text_send status=503`,
      ])
    }

    assert.equal(h.emit('session-richard', audioEvent).body.duplicate, true)
    assert.equal(h.httpCalls.length, 5)
  })
}

test('falha ao baixar a mídia registra o HTTP e omite a resposta privada da Evolution', () => {
  const h = webhookHarness({
    mediaResponse: { statusCode: 502, json: { message: 'conteúdo privado da Evolution' } },
  })

  assert.equal(h.emit('session-richard', audioEvent).status, 200)
  assert.equal(h.httpCalls.length, 1)
  assert.equal(h.messages[0].getString('type'), 'audio')
  assert.deepEqual(h.logs.filter(([event]) => event !== 'Evolution inbound message saved'), [[
    'Evolution media download failed', 'request_id',
    'wa_' + createHash('sha256').update('richard-instance:audio-upstream-id').digest('hex').slice(0, 24),
    'status', 502,
  ]])
})

test('falha na transcrição mantém o áudio original e registra a etapa sem o retorno da OpenAI', () => {
  const h = webhookHarness({
    transcriptionResponse: { statusCode: 429, json: { error: 'resposta privada da OpenAI' } },
  })

  assert.equal(h.emit('session-richard', audioEvent).status, 200)
  assert.equal(h.messages[0].getString('body'), '')
  assert.deepEqual(h.messages[0].values.media_file, { name: 'audio.ogg', size: 4 })
  assert.deepEqual(h.logs.filter(([event]) => event !== 'Evolution inbound message saved'), [[
    'Audio transcription returned no text', 'request_id',
    'wa_' + createHash('sha256').update('richard-instance:audio-upstream-id').digest('hex').slice(0, 24),
    'status', 429,
  ]])
  assert.deepEqual(h.consoleLogs.filter(([level]) => level !== 'info'), [[
    'warn', `Audio transcription returned no text request_id=${h.logs[0][2]} stage=transcription`,
  ]])
})

test('webhook não autenticado não cria contato, mensagem nem altera conexão', () => {
  const h = webhookHarness()
  const response = h.emit('session-richard', { header: 'wrong-secret' })

  assert.equal(response.status, 401)
  assert.equal(h.saves.length, 0)
  assert.equal(h.httpCalls.length, 0)
  assert.equal(h.contacts.length, 0)
  assert.equal(h.messages.length, 0)
  assert.deepEqual(h.consoleLogs, [[
    'warn', 'Evolution webhook rejected due to invalid authentication request_id=wh_fixture-id stage=request_body',
  ]])
})
