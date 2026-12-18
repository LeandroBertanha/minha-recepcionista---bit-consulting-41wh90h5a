import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const readHook = (name) => readFile(new URL(`../pocketbase/hooks/${name}.js`, import.meta.url), 'utf8')

const record = (values) => ({
  get: (field) => values[field],
  getString: (field) => String(values[field] ?? ''),
  getBool: (field) => values[field] === true,
  set: (field, value) => { values[field] = value },
})

const runUpdateRequest = async (previous, changes) => {
  const updated = { ...previous, ...changes }
  let nextCount = 0
  vm.runInNewContext(await readHook('contact_human_attention'), {
    onRecordUpdateRequest(handler, collection) {
      assert.equal(collection, 'whatsapp_contacts')
      handler({
        record: { ...record(updated), original: () => record(previous) },
        auth: { id: 'atendente-autenticado' },
        hasSuperuserAuth: () => false,
        next: () => { nextCount++ },
      })
    },
  })
  assert.equal(nextCount, 1)
  return updated
}

test('assumir a conversa registra usuário e horário do servidor', async () => {
  const start = Date.now()
  const updated = await runUpdateRequest(
    { status: 'waiting', agent_paused: true },
    { status: 'in_conversation', human_assumed_by: 'outro', human_assumed_at: '2000-01-01' },
  )

  assert.equal(updated.human_assumed_by, 'atendente-autenticado')
  assert.ok(Date.parse(updated.human_assumed_at) >= start)
  assert.ok(Date.parse(updated.human_assumed_at) <= Date.now())
  assert.equal(updated.agent_paused, true)
})

test('atualização comum e reativação da IA preservam os dados de atribuição', async () => {
  const audit = { human_assumed_by: 'atendente-original', human_assumed_at: '2026-11-20T15:00:00Z' }
  const updated = await runUpdateRequest(
    { status: 'waiting', agent_paused: true, ...audit },
    { agent_paused: false, human_assumed_by: '', human_assumed_at: '' },
  )

  assert.equal(updated.status, 'in_conversation')
  assert.equal(updated.agent_paused, false)
  assert.equal(updated.human_assumed_by, audit.human_assumed_by)
  assert.equal(updated.human_assumed_at, audit.human_assumed_at)
})

test('mensagem recebida mantém a conversa na fila humana e atualiza a prévia', async () => {
  const contact = { status: 'waiting', agent_paused: true, last_message: 'Mensagem anterior' }
  let saved = false
  vm.runInNewContext(await readHook('on_message_create_status'), {
    onRecordAfterCreateSuccess(handler) {
      handler({
        record: record({ direction: 'in', contact_id: 'contato', body: 'Nova mensagem' }),
        next() {},
      })
    },
    $app: {
      findRecordById: () => record(contact),
      save: () => { saved = true },
    },
  })

  assert.equal(contact.status, 'waiting')
  assert.equal(contact.agent_paused, true)
  assert.equal(contact.last_message, 'Nova mensagem')
  assert.ok(saved)
})

test('resolução manual registra o atendente e preserva a auditoria em nova tentativa', async () => {
  const resolved = await runUpdateRequest(
    { status: 'waiting', agent_paused: true },
    { status: 'resolved', human_resolved_by: 'outro', human_resolved_at: '2000-01-01' },
  )

  assert.equal(resolved.human_resolved_by, 'atendente-autenticado')
  assert.ok(Date.now() - Date.parse(resolved.human_resolved_at) < 10000)
  assert.equal(resolved.agent_paused, true)

  const retry = await runUpdateRequest(resolved, {
    status: 'resolved', human_resolved_by: 'outro', human_resolved_at: '2000-01-01',
  })
  assert.equal(retry.human_resolved_by, resolved.human_resolved_by)
  assert.equal(retry.human_resolved_at, resolved.human_resolved_at)

  const reopened = await runUpdateRequest(resolved, { status: 'in_conversation' })
  assert.equal(reopened.human_resolved_at, resolved.human_resolved_at)
})

test('CRM conserva a fila de inatividade e só o atendimento humano confirma resolução', async () => {
  const inactive = { status: 'in_conversation' }
  let saved = false
  vm.runInNewContext(await readHook('crm_cron'), {
    cronAdd(name, _schedule, handler) {
      assert.equal(name, 'crm_status_updates')
      handler()
    },
    $app: {
      runInTransaction(fn) {
        fn({
          findRecordsByFilter(collection, filter) {
            assert.equal(collection, 'whatsapp_contacts')
            assert.match(filter, /status = 'in_conversation'/)
            assert.doesNotMatch(filter, /status = 'waiting'/)
            return [record(inactive)]
          },
          save() { saved = true },
        })
      },
    },
  })
  assert.equal(inactive.status, 'waiting')
  assert.ok(saved)
})
