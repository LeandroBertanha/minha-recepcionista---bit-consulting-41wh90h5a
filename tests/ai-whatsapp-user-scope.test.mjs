import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const source = await readFile(new URL('../pocketbase/hooks/on_message_create_ai.js', import.meta.url), 'utf8')

function record(values) {
  return {
    id: values.id,
    values,
    get: (field) => values[field],
    getString: (field) => String(values[field] ?? ''),
    getBool: (field) => values[field] === true,
    set: (field, value) => { values[field] = value },
  }
}

function matches(row, filter, params = {}) {
  for (const match of filter.matchAll(/\b([a-z_]+)\s*=\s*\{:(\w+)\}/g)) {
    if (row.getString(match[1]) !== String(params[match[2]] ?? '')) return false
  }
  for (const match of filter.matchAll(/\b([a-z_]+)\s*=\s*["']([^"']*)["']/g)) {
    if (row.getString(match[1]) !== match[2]) return false
  }
  return true
}

async function execute({
  contactInstance = 'richard-instance',
  contactOrganization = 'company-1',
  messageUser = 'richard',
  messageBody = 'Pergunta de Richard',
  messageType = 'text',
  agentConfiguration = {},
  openAiKey = 'server-fixture-key',
  completionStatus = 200,
  textSendError,
  textSendStatus = 201,
  replyParts = ['Resposta isolada'],
  attempts = 1,
  mirrorFails = false,
  assumeDuring,
} = {}) {
  const current = record({
    id: 'incoming-richard', direction: 'in', user_id: messageUser,
    organization_id: 'company-1', instance_id: 'richard-instance',
    contact_id: 'richard-contact', body: messageBody, type: messageType,
    message_id: 'audio-upstream-id',
  })
  const contact = record({ id: 'richard-contact', user_id: 'richard', organization_id: contactOrganization, instance_id: contactInstance, remote_jid: '5511999999999@s.whatsapp.net', agent_paused: false })
  const session = record({ id: 'richard-instance', user_id: 'richard', organization_id: 'company-1', instance_name: 'session-richard' })
  // Um agente associado indevidamente à mesma sessão e uma mensagem histórica
  // da sessão de Leandro aparecem antes dos registros legítimos de propósito.
  const agents = [
    record({ id: 'foreign-agent', organization_id: 'company-1', instance_id: session.id, user_id: 'leandro', active: true, provider: 'openai', api_key: 'foreign-fixture-key', system_prompt: 'Fonte de outro login' }),
    record({ id: 'own-agent', organization_id: 'company-1', instance_id: session.id, user_id: 'richard', active: true, provider: 'openai', api_key: 'own-fixture-key', system_prompt: 'Atenda Richard', configuration: agentConfiguration }),
  ]
  const messages = [
    record({ id: 'foreign-message', direction: 'in', user_id: 'leandro', organization_id: 'company-1', instance_id: 'leandro-instance', contact_id: current.getString('contact_id'), body: 'Histórico privado de outro login' }),
    current,
  ]
  const calls = []
  const queries = []
  const saves = []
  const usage = []
  const deliveryEvents = []
  const logs = []
  const consoleLogs = []
  let nextCount = 0
  let handler
  vm.runInNewContext(source, {
    onRecordAfterCreateSuccess(fn) { handler = fn },
    routerAdd() {},
    console: {
      warn: (message) => consoleLogs.push(['warn', message]),
      error: (message) => consoleLogs.push(['error', message]),
    },
    $apis: { requireAuth: () => 'auth-middleware' },
    Record: class {
      constructor(collection) {
        const row = record({ id: 'new-ai-message' })
        row.collection = collection.name
        return row
      }
    },
    $security: {
      randomString: () => 'fixture-id',
      sha256: (value) => createHash('sha256').update(value).digest('hex'),
    },
    $secrets: {
      get: (name) =>
        ({
          EVOLUTION_API_URL: 'https://evolution.example.test',
          EVOLUTION_API_KEY: 'evolution-fixture-key',
          EVOLUTION_API_ORIGIN: 'https://airecepcionista.com.br',
          OPENAI_API_KEY: openAiKey,
          OPENAI_MODEL: 'gpt-6-luna',
        })[name],
    },
    $app: {
      findRecordById(collection, id) {
        if (collection === 'whatsapp_contacts' && id === contact.id) return record({ ...contact.values })
        if (collection === 'whatsapp_instances' && id === session.id) return session
        throw new Error('Record not found')
      },
      findRecordsByFilter(collection, filter, _sort, limit, offset, params) {
        queries.push({ collection, filter, params })
        return (collection === 'ai_agents' ? agents : messages).filter((row) => matches(row, filter, params)).slice(offset, offset + limit)
      },
      findCollectionByNameOrId: (name) => ({ name }),
      findFirstRecordByFilter(name, _filter, params) {
        assert.equal(name, 'ai_reply_usage')
        const existing = usage.find((row) =>
          row.instance_id === params.instanceId && row.reply_id === params.replyId,
        )
        if (!existing) throw new Error('Consumo não encontrado')
        return existing
      },
      save(row) {
        assert.equal(row.collection, 'ai_reply_usage')
        if (usage.some((entry) => entry.reply_id === row.values.reply_id)) throw new Error('duplicado')
        deliveryEvents.push('token registrado')
        usage.push({ ...row.values })
      },
      saveNoValidate(row) {
        if (mirrorFails && row.collection === 'whatsapp_messages') throw new Error('espelho duplicado')
        if (row.id === contact.id) Object.assign(contact.values, row.values)
        saves.push({ ...row.values })
      },
      logger: () => ({
        error: (...args) => logs.push(args),
        info: (...args) => logs.push(args),
        warn: (...args) => logs.push(args),
      }),
    },
    $http: {
      send(request) {
        const call = JSON.parse(JSON.stringify(request))
        calls.push(call)
        if (call.url === assumeDuring) {
          contact.set('agent_paused', true)
          contact.set('human_assumed_by', 'atendente-teste')
        }
        if (call.url === 'https://httpbin.org/delay/7') return { statusCode: 200 }
        if (call.url === 'https://api.openai.com/v1/responses') {
          return {
            statusCode: completionStatus,
            json: {
              output: [
                {
                  type: 'message',
                  content: replyParts.map((text) => ({ type: 'output_text', text })),
                },
              ],
            },
          }
        }
        if (call.url === 'https://evolution.example.test/message/sendText/session-richard') {
          if (textSendError) throw textSendError
          if (textSendStatus === 200 || textSendStatus === 201) deliveryEvents.push('envio aceito')
          return { statusCode: textSendStatus, json: { key: { id: 'ai-provider-id' } } }
        }
        throw new Error('Chamada externa inesperada')
      },
    },
  })
  for (let i = 0; i < attempts; i++) {
    await handler({ record: current, next: () => { nextCount++ } })
  }
  return { calls, queries, saves, usage, deliveryEvents, nextCount, logs, consoleLogs, contact: contact.values }
}

for (const [description, fixture] of [
  ['contato associado à sessão de outro login', { contactInstance: 'leandro-instance' }],
  ['contato de outra organização', { contactOrganization: 'company-2' }],
  ['mensagem com autor incompatível com o dono da sessão', { messageUser: 'leandro' }],
]) {
  test(`IA rejeita ${description} antes de qualquer consulta externa ou gravação`, async () => {
    const result = await execute(fixture)

    assert.equal(result.calls.length, 0)
    assert.equal(result.queries.length, 0)
    assert.equal(result.saves.length, 0)
    assert.equal(result.nextCount, 1)
  })
}

test('IA usa somente o agente, histórico e instância do login que recebeu a mensagem', async () => {
  const result = await execute()
  const completion = result.calls.find(
    (call) => call.url === 'https://api.openai.com/v1/responses',
  )
  assert.ok(completion)
  assert.equal(completion.headers.Authorization, 'Bearer server-fixture-key')
  const request = JSON.parse(completion.body)
  assert.equal(request.model, 'gpt-6-luna')
  assert.equal(request.store, false)
  assert.equal(request.max_output_tokens, 500)
  assert.doesNotMatch(completion.body, /Histórico privado de outro login|Fonte de outro login/)
  assert.doesNotMatch(completion.body, /own-fixture-key|foreign-fixture-key/)
  assert.match(completion.body, /Pergunta de Richard/)
  const send = result.calls.find((call) => call.url.includes('/message/sendText/'))
  assert.equal(send.url, 'https://evolution.example.test/message/sendText/session-richard')
  assert.equal(send.headers.Origin, 'https://airecepcionista.com.br')
  assert.equal(result.calls.filter((call) => call.url.includes('/message/sendText/')).length, 1)
  const response = result.saves.find((row) => row.message_id === 'ai-provider-id')
  assert.equal(response.instance_id, 'richard-instance')
  assert.equal(response.organization_id, 'company-1')
  assert.equal(response.contact_id, 'richard-contact')
})

test('IA usa a transcrição do áudio e envia somente a resposta em texto', async () => {
  const transcript = 'Gostaria de saber o valor do serviço'
  const result = await execute({ messageBody: transcript, messageType: 'audio' })

  const completion = result.calls.find((call) => call.url === 'https://api.openai.com/v1/responses')
  assert.ok(completion)
  assert.match(completion.body, new RegExp(transcript))
  assert.equal(result.calls.some((call) => /audio\/speech|sendWhatsAppAudio/.test(call.url)), false)

  const sends = result.calls.filter((call) => call.url.includes('/message/sendText/'))
  assert.equal(sends.length, 1)
  assert.deepEqual(JSON.parse(sends[0].body), {
    number: '5511999999999@s.whatsapp.net',
    text: 'Resposta isolada',
    delay: 0,
  })
  const response = result.saves.find((row) => row.message_id === 'ai-provider-id')
  assert.equal(response.type, 'text')
  assert.equal(response.body, 'Resposta isolada')
  assert.equal(response.media_file, undefined)
  assert.ok(result.saves.some((row) => row.last_message === 'Resposta isolada'))
})

test('áudio sem transcrição não dispara uma resposta especulativa', async () => {
  const result = await execute({ messageBody: '', messageType: 'audio' })

  assert.equal(result.calls.some((call) => /openai\.com|evolution\.example/.test(call.url)), false)
  assert.equal(result.saves.length, 0)
  assert.equal(result.usage.length, 0)
  assert.equal(result.nextCount, 1)
})

test('IA não chama o provedor quando o segredo OpenAI não está configurado', async () => {
  const result = await execute({ openAiKey: '' })

  assert.equal(
    result.calls.filter((call) => call.url === 'https://api.openai.com/v1/responses').length,
    0,
  )
  assert.equal(result.calls.filter((call) => call.url.includes('/message/sendText/')).length, 0)
  assert.equal(result.saves.length, 0)
  assert.equal(result.nextCount, 1)
})

test('falha de transporte no envio usa a referência do webhook sem expor a exceção', async () => {
  const error = new Error('payload privado da Evolution')
  error.name = 'cabeçalho privado da Evolution'
  const result = await execute({ textSendError: error })

  assert.equal(result.saves.length, 0)
  assert.equal(result.usage.length, 0)
  assert.equal(result.nextCount, 1)
  assert.deepEqual(result.logs, [[
    'AI response failed', 'request_id',
    'wa_' + createHash('sha256').update('richard-instance:audio-upstream-id').digest('hex').slice(0, 24),
    'stage', 'evolution_text_send', 'provider', 'openai',
  ]])
  assert.deepEqual(result.consoleLogs, [[
    'error', `AI response failed request_id=${result.logs[0][2]} stage=evolution_text_send`,
  ]])
})

test('transferência humana pausa a conversa e avisa a equipe sem chamar o provedor de IA', async () => {
  const result = await execute({
    messageBody: 'Quero falar com um atendente humano',
    openAiKey: '',
    agentConfiguration: {
      handoff: {
        intervention_number: '55 (11) 98888-7777',
        keywords: ['atendente humano'],
      },
    },
  })

  assert.equal(
    result.calls.filter((call) => call.url === 'https://api.openai.com/v1/responses').length,
    0,
  )
  const notifications = result.calls.filter(
    (call) => call.url === 'https://evolution.example.test/message/sendText/session-richard',
  )
  assert.equal(notifications.length, 1)
  assert.deepEqual(JSON.parse(notifications[0].body), {
    number: '5511988887777',
    text: 'A recepcionista pausou uma conversa que precisa de atendimento humano. Acesse a plataforma AI Recepcionista para assumir.',
    delay: 0,
  })
  assert.ok(result.saves.some((row) => row.agent_paused === true && row.status === 'waiting'))
  assert.equal(result.usage.length, 0)
  assert.equal(result.nextCount, 1)
})

for (const [name, assumeDuring] of [
  ['na espera entre mensagens', 'https://httpbin.org/delay/7'],
  ['durante a geração', 'https://api.openai.com/v1/responses'],
]) {
  test(`atendimento assumido ${name} interrompe a resposta automática`, async () => {
    const result = await execute({ assumeDuring })

    const expectedCalls = ['https://httpbin.org/delay/7']
    if (assumeDuring !== expectedCalls[0]) expectedCalls.push(assumeDuring)
    assert.deepEqual(result.calls.map(({ url }) => url), expectedCalls)
    assert.equal(result.usage.length, 0)
    assert.equal(result.saves.length, 0)
    assert.equal(result.contact.agent_paused, true)
    assert.equal(result.nextCount, 1)
  })
}

test('entrega já iniciada registra o envio e conserva a atribuição humana mais recente', async () => {
  const result = await execute({
    assumeDuring: 'https://evolution.example.test/message/sendText/session-richard',
  })

  assert.deepEqual(result.deliveryEvents, ['envio aceito', 'token registrado'])
  assert.equal(result.contact.human_assumed_by, 'atendente-teste')
  assert.equal(result.contact.agent_paused, true)
  assert.equal(result.contact.last_message, 'Resposta isolada')
})

test('uma rodada com duas partes registra um token somente após o envio aceito', async () => {
  const result = await execute({ replyParts: ['Primeira parte', 'Segunda parte'] })

  assert.deepEqual(result.deliveryEvents, ['envio aceito', 'token registrado'])
  assert.equal(result.usage.length, 1)
  assert.equal(result.usage[0].instance_id, 'richard-instance')
  assert.equal(result.usage[0].organization_id, 'company-1')
  assert.deepEqual(Object.keys(result.usage[0]).sort(), [
    'id', 'instance_id', 'organization_id', 'reply_id',
  ])
  assert.equal(result.saves.find((row) => row.direction === 'out')?.body, 'Primeira parte\nSegunda parte')
})

test('reprocessamento da rodada e colisão no espelho preservam um único token', async () => {
  const result = await execute({ attempts: 2, mirrorFails: true })

  assert.equal(result.usage.length, 1)
  assert.deepEqual(result.deliveryEvents, ['envio aceito', 'token registrado', 'envio aceito'])
  assert.equal(result.logs.some(([message]) => message === 'AI reply usage could not be recorded'), false)
})

test('envio recusado pela Evolution não consome token', async () => {
  const result = await execute({ textSendStatus: 503 })

  assert.deepEqual(result.deliveryEvents, [])
  assert.equal(result.usage.length, 0)
  assert.equal(result.saves.length, 0)
  const requestId = 'wa_' + createHash('sha256').update('richard-instance:audio-upstream-id').digest('hex').slice(0, 24)
  assert.deepEqual(result.consoleLogs, [[
    'error', `Evolution send failed request_id=${requestId} stage=evolution_text_send status=503`,
  ]])
})

test('falha HTTP do provedor registra a etapa de geração e interrompe o envio', async () => {
  const result = await execute({ completionStatus: 429 })

  assert.equal(result.usage.length, 0)
  assert.equal(result.calls.some((call) => call.url.includes('/message/sendText/')), false)
  assert.match(result.consoleLogs[0][1], /stage=completion_request status=429$/)
})

