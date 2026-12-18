import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import vm from 'node:vm'
import * as dateFns from 'date-fns'
import ts from 'typescript'

const file = new URL('../src/services/operational-indicators.ts', import.meta.url)
const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
  fileName: file.pathname,
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText
const hook = readFileSync(new URL('../pocketbase/hooks/operational_indicators.js', import.meta.url), 'utf8')

function loadService(pb = {}) {
  const exports = {}
  vm.runInNewContext(compiled, {
    Date,
    exports,
    require(name) {
      if (name === 'date-fns') return dateFns
      if (name === '@/lib/pocketbase/client') return { __esModule: true, default: pb }
      throw new Error(`Importação não simulada: ${name}`)
    },
  })
  return exports
}

function setupReport(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`
    CREATE TABLE whatsapp_messages(
      id INTEGER PRIMARY KEY, contact_id TEXT, instance_id TEXT, organization_id TEXT,
      direction TEXT, sent_at TEXT, created TEXT, body TEXT
    );
    CREATE TABLE whatsapp_contacts(
      id TEXT PRIMARY KEY, instance_id TEXT, organization_id TEXT, status TEXT,
      human_assumed_at TEXT, human_resolved_at TEXT
    );
    CREATE TABLE ai_reply_usage(instance_id TEXT, organization_id TEXT, created TEXT);
    INSERT INTO whatsapp_contacts VALUES
      ('a-contact', 'a-instance', 'a-company', 'waiting', '2026-12-12 13:00:00.000Z', '2026-12-12 14:00:00.000Z'),
      ('a-legacy', 'a-instance', 'a-company', 'resolved', '', ''),
      ('b-contact', 'b-instance', 'b-company', 'waiting', '', ''),
      ('c-contact', 'c-instance', 'a-company', '', '', '');
    INSERT INTO whatsapp_messages(contact_id, instance_id, organization_id, direction, sent_at, created, body) VALUES
      ('a-contact', 'a-instance', 'a-company', 'in', '2026-12-11 23:59:59.999Z', '', 'fora do período'),
      ('a-contact', 'a-instance', 'a-company', 'in', '2026-12-12 00:00:00.000Z', '', 'privada'),
      ('a-contact', 'a-instance', 'a-company', 'out', '2026-12-12 00:01:00.000Z', '', 'privada'),
      ('a-contact', 'a-instance', 'a-company', 'out', '', '2026-12-12 23:59:59.999Z', 'privada'),
      ('a-contact', 'a-instance', 'a-company', 'in', '2026-12-13 00:00:00.000Z', '', 'fora do período'),
      ('b-contact', 'a-instance', 'a-company', 'in', '2026-12-12 10:00:00.000Z', '', 'relação inconsistente'),
      ('b-contact', 'b-instance', 'b-company', 'in', '2026-12-12 16:00:00.000Z', '', 'outra empresa'),
      ('c-contact', 'c-instance', 'a-company', 'in', '2026-12-12 15:00:00.000Z', '', 'outra recepcionista');
    INSERT INTO ai_reply_usage VALUES
      ('a-instance', 'a-company', '2026-12-12 00:01:00.000Z'),
      ('b-instance', 'b-company', '2026-12-12 00:01:00.000Z'),
      ('c-instance', 'a-company', '2026-12-13 00:00:00.000Z');
  `)
  const grants = [
    { user_id: 'general', role: 'admin', active: true },
    { user_id: 'client', role: 'client', agent_id: 'a-agent', organization_id: 'a-company', active: true },
    { user_id: 'suspended', role: 'client', agent_id: 'b-agent', organization_id: 'b-company', active: false },
  ]
  const companies = [{ id: 'a-company', name: 'Empresa A' }, { id: 'b-company', name: 'Empresa B' }]
  const agents = [
    { id: 'a-agent', instance_id: 'a-instance', organization_id: 'a-company', user_id: 'operator-a', name: 'Bia' },
    { id: 'b-agent', instance_id: 'b-instance', organization_id: 'b-company', user_id: 'operator-b', name: 'Sami' },
    { id: 'c-agent', instance_id: 'c-instance', organization_id: 'a-company', user_id: 'operator-b', name: 'Lia' },
  ]
  const records = (rows) => rows.map((row) => ({
    id: row.id, getString: (key) => String(row[key] ?? ''), getBool: (key) => row[key] === true,
  }))
  const model = {
    findRecordsByFilter(collection, filter, _sort, _limit, _offset, params) {
      if (collection === 'indicator_access') return records(grants.filter((grant) => grant.user_id === params.id))
      if (collection === 'organizations') return records(companies.filter((company) => !params.id || company.id === params.id))
      if (collection === 'organization_members') {
        return records(params.userId === 'operator-a' ? [{ organization_id: 'a-company' }] : [])
      }
      if (collection === 'whatsapp_instances') return []
      if (collection === 'ai_agents') {
        return records(agents.filter((agent) => agent.organization_id === params.companyId &&
          (!filter.includes('user_id = {:userId}') || agent.user_id === params.userId) &&
          (!params.agentId || agent.id === params.agentId)))
      }
      throw new Error(`Coleção não esperada: ${collection}`)
    },
    db: () => ({
      newQuery(query) {
        assert.doesNotMatch(query, /m\.body|phone|remote_jid|api_key/)
        const statement = db.prepare(query.replace(/\{:(\w+)\}/g, ':$1'))
        statement.setAllowUnknownNamedParameters(true)
        return {
          bind(params) {
            return {
              all(rows) { rows.push(...statement.all(params)) },
              one(row) { Object.assign(row, statement.get(params)) },
            }
          },
        }
      },
    }),
  }
  let callback
  vm.runInNewContext(hook, {
    arrayOf: () => [],
    DynamicModel: function Model(initial) { Object.assign(this, initial) },
    routerAdd(method, path, handler, allowedCollection) {
      assert.equal(method, 'POST')
      assert.equal(path, '/backend/v1/indicators')
      assert.equal(allowedCollection, 'users')
      callback = handler
    },
    $app: model,
    $apis: { requireAuth: (collection) => collection },
  })
  const start = Date.parse('2026-12-12T00:00:00Z')
  const end = Date.parse('2026-12-12T23:59:59.999Z')
  return {
    db,
    request(userId, data) {
      return JSON.parse(JSON.stringify(callback({
        auth: { id: userId },
        response: { header: () => ({ set(key, value) {
          assert.equal(key, 'Cache-Control')
          assert.equal(value, 'no-store')
        } }) },
        requestInfo: () => ({ body: { action: 'report', start, end, days: [start], ...data } }),
        json: (status, body) => ({ status, body }),
      })))
    },
  }
}

test('admin cruza empresas, filtra por recepcionista e recebe somente indicadores agregados', (t) => {
  const { request } = setupReport(t)
  const all = request('general', {})
  assert.equal(all.status, 200)
  assert.deepEqual(all.body.totals, {
    inbound: 3, outbound: 2, conversations: 3, answered: 1,
    resolved: 1, assumed: 1, waiting: 2, tokensSpent: 2, averageReplySeconds: 60,
  })
  assert.equal(all.body.sessions.length, 3)
  assert.deepEqual(all.body.daily, [{ inbound: 3, outbound: 2 }])
  assert.doesNotMatch(JSON.stringify(all.body), /privada|a-contact|b-contact|a-instance/)
  const filtered = request('general', { organizationId: 'a-company', receptionistId: 'a-agent' })
  assert.deepEqual(filtered.body.sessions.map((agent) => agent.name), ['Bia'])
  assert.equal(filtered.body.totals.conversations, 1)
  assert.equal(filtered.body.totals.tokensSpent, 1)
  assert.equal(request('general', { organizationId: 'a-company', receptionistId: 'b-agent' }).status, 403)
})

test('cliente lê só a recepcionista liberada e operador não recebe poderes de admin', (t) => {
  const { request } = setupReport(t)
  const client = request('client', { action: 'context' })
  assert.deepEqual(client.body.companies, [
    { id: 'a-company', name: 'Empresa A', receptionists: [{ id: 'a-agent', name: 'Bia' }] },
  ])
  assert.deepEqual(request('client', {}).body.sessions.map((agent) => agent.id), ['a-agent'])
  for (const [user, data] of [
    ['client', { receptionistId: 'c-agent' }],
    ['client', { organizationId: 'b-company' }],
    ['client', { action: 'clients-list' }],
    ['client', { action: 'client-save' }],
    ['operator-a', { action: 'client-status' }],
    ['operator-a', { receptionistId: 'c-agent' }],
    ['operator-a', { organizationId: 'b-company' }],
    ['suspended', {}],
  ]) assert.equal(request(user, data).status, 403, user)
  assert.deepEqual(request('operator-a', {}).body.sessions.map((agent) => agent.id), ['a-agent'])
  assert.deepEqual(request('foreign', {}).body.sessions, [])
})

test('falha ao consultar consumo não exibe zero nem descarta os demais indicadores', (t) => {
  const { request, db } = setupReport(t)
  db.exec('DROP TABLE ai_reply_usage')
  const report = request('client', {}).body
  assert.equal(report.totals.waiting, 1)
  assert.equal(report.totals.tokensSpent, null)
  assert.equal(report.sessions[0].tokensSpent, null)
})

test('período personalizado envia limites inclusivos e dias locais ao servidor', async () => {
  const start = new Date(2024, 1, 28)
  const end = new Date(2024, 2, 1, 23, 59, 59, 999)
  const { getOperationalReport } = loadService({
    async send(url, { body }) {
      assert.equal(url, '/backend/v1/indicators')
      assert.equal(body.organizationId, 'company')
      assert.equal(body.receptionistId, 'receptionist')
      assert.equal(body.start, start.getTime())
      assert.equal(body.end, end.getTime())
      assert.equal(body.days.map((date) => new Date(date).getDate()).join(','), '28,29,1')
      return { daily: body.days.map(() => ({ inbound: 0, outbound: 0 })) }
    },
  })
  const report = await getOperationalReport('company', {
    startDate: '2024-02-28', endDate: '2024-03-01',
  }, 'receptionist')
  assert.equal(report.daily.map(({ date }) => date.getDate()).join(','), '28,29,1')
})

test('período de um dia aceita hoje e rejeita datas inválidas, invertidas ou futuras', () => {
  const { resolveReportRange } = loadService()
  const now = new Date(2026, 11, 18, 12)
  const range = resolveReportRange({ startDate: '2026-12-18', endDate: '2026-12-18' }, now)
  assert.equal(range.start.getTime(), new Date(2026, 11, 18).getTime())
  assert.equal(range.end, now)
  for (const [startDate, endDate, message] of [
    ['2026-11-31', '2026-12-18', /válidas/],
    ['2026-12-18', '2026-12-17', /igual ou posterior/],
    ['2026-12-18', '2026-12-19', /até o dia de hoje/],
  ]) assert.throws(() => resolveReportRange({ startDate, endDate }, now), message)
})
