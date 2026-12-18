import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

const file = new URL('../src/services/operational-indicators.ts', import.meta.url)
const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
  fileName: file.pathname,
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText

function loadService({ pb, getInstances, getOrganizationAgentNames } = {}) {
  const exports = {}
  vm.runInNewContext(compiled, {
    Date,
    exports,
    require(name) {
      if (name === '@/lib/pocketbase/client') return { __esModule: true, default: pb }
      if (name === './whatsapp') return { getInstances }
      if (name === './ai_agents') return { getOrganizationAgentNames }
      throw new Error(`Importação não simulada: ${name}`)
    },
  })
  return exports
}

test('conta conversas por sessão, associa a primeira resposta e descarta eventos fora do período', () => {
  const { summarizeOperations } = loadService()
  const day = (date, hour, min = 0) => new Date(2026, 11, date, hour, min)
  const msg = (instance_id, contact_id, direction, sent) => ({
    instance_id, contact_id, direction, sent_at: sent.toISOString(),
  })
  const sessions = [
    { id: 'a', instance_name: 'WhatsApp A', receptionist: 'Bia' },
    { id: 'b', instance_name: 'WhatsApp B', receptionist: 'Lia' },
  ]
  const report = summarizeOperations(7, day(18, 12), sessions, [
    msg('a', 'same-contact', 'in', day(11, 23, 59)),
    msg('a', 'same-contact', 'out', day(18, 10)),
    msg('a', 'same-contact', 'in', day(18, 10, 5)),
    msg('a', 'same-contact', 'in', day(18, 10, 7)),
    msg('a', 'same-contact', 'out', day(18, 10, 8)),
    msg('a', 'same-contact', 'out', day(18, 10, 10)),
    msg('b', 'same-contact', 'out', day(18, 9)),
    msg('b', 'same-contact', 'in', day(18, 9)),
    { instance_id: 'b', contact_id: 'b2', direction: 'in', created: day(12, 0).toISOString() },
    msg('b', 'b2', 'out', day(18, 12, 1)),
    msg('other-user', 'different', 'in', day(18, 9)),
  ], [
    { instance_id: 'a', status: 'waiting', human_assumed_at: day(17, 11).toISOString() },
    { instance_id: 'b', status: 'in_conversation', human_assumed_at: day(11, 10).toISOString() },
    { instance_id: 'other-user', status: 'waiting', human_assumed_at: day(18, 11).toISOString() },
  ], [
    { instance_id: 'a', created: day(18, 10, 8).toISOString() },
    { instance_id: 'b', created: day(11, 23, 59).toISOString() },
    { instance_id: 'other-user', created: day(18, 9).toISOString() },
  ])

  assert.deepEqual(JSON.parse(JSON.stringify(report.totals)), {
    inbound: 4, outbound: 4, conversations: 3, answered: 2, assumed: 1, waiting: 1,
    tokensSpent: 1, averageReplySeconds: 90,
  })
  assert.equal(report.sessions[0].averageReplySeconds, 180)
  assert.equal(report.sessions[0].tokensSpent, 1)
  assert.equal(report.sessions[1].averageReplySeconds, 0)
  assert.equal(report.sessions[1].tokensSpent, 0)
  assert.equal(report.daily.length, 7)
  assert.equal(report.daily[0].date.getDate(), 12)
  assert.equal(report.daily[0].inbound, 1)
  assert.equal(report.daily[6].outbound, 4)
})

test('relatório consulta somente metadados de sessões próprias na empresa selecionada', async () => {
  const requests = []
  const pb = {
    authStore: { record: { id: 'owner' } },
    filter: (expression, params) => ({ expression, params }),
    collection: (name) => ({
      getFullList: async (options) => { requests.push({ name, ...options }); return [] },
    }),
  }
  const service = loadService({
    pb,
    getInstances: async (organizationId) => {
      assert.equal(organizationId, 'company')
      return [{ id: 'mine', instance_name: 'WhatsApp' }]
    },
    getOrganizationAgentNames: async (organizationId) => {
      assert.equal(organizationId, 'company')
      return [{ instance_id: 'mine', name: 'Bia' }]
    },
  })
  const report = await service.getOperationalReport('company', 14)

  assert.equal(requests.length, 3)
  for (const { filter, fields } of requests) {
    assert.match(filter.expression, /organization_id = \{:organizationId\}/)
    assert.match(filter.expression, /instance_id\.user_id = \{:userId\}/)
    assert.equal(filter.params.userId, 'owner')
    assert.equal(filter.params.organizationId, 'company')
    assert.doesNotMatch(fields, /body|media_file|remote_jid|phone|caption/)
  }
  assert.match(requests[0].filter.expression, /sent_at >= \{:start\}/)
  assert.equal(requests[2].name, 'ai_reply_usage')
  assert.match(requests[2].filter.expression, /created >= \{:start\} && created <= \{:end\}/)
  assert.equal(report.daily.length, 14)
  assert.equal(report.sessions[0].name, 'Bia')
  assert.equal(report.totals.conversations, 0)
  assert.equal(report.totals.averageReplySeconds, null)
  assert.equal(report.totals.tokensSpent, 0)
})

test('falha ao consultar consumo não exibe zero nem descarta os demais indicadores', async () => {
  const report = await loadService({
    pb: {
      authStore: { record: { id: 'owner' } },
      filter: () => '',
      collection: (name) => ({
        async getFullList() {
          if (name === 'ai_reply_usage') throw new Error('Consumo indisponível')
          return name === 'whatsapp_contacts' ? [{ instance_id: 'mine', status: 'waiting' }] : []
        },
      }),
    },
    getInstances: async () => [{ id: 'mine', instance_name: 'WhatsApp' }],
    getOrganizationAgentNames: async () => [],
  }).getOperationalReport('company', 7)

  assert.equal(report.totals.waiting, 1)
  assert.equal(report.totals.tokensSpent, null)
  assert.equal(report.sessions[0].tokensSpent, null)
})
