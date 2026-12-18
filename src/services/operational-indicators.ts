import pb from '@/lib/pocketbase/client'
import { getOrganizationAgentNames } from './ai_agents'
import { getInstances } from './whatsapp'

export type ReportPeriod = 7 | 14 | 30

type ReportMessage = {
  instance_id: string
  contact_id: string
  direction: 'in' | 'out'
  sent_at?: string
  created: string
}

type ReportContact = {
  instance_id: string
  status: string
  human_assumed_at?: string
}

type ReplyUsage = {
  instance_id: string
  created: string
}

type ReportSession = { id: string; instance_name: string; receptionist?: string }

type Totals = {
  inbound: number
  outbound: number
  conversations: number
  answered: number
  assumed: number
  waiting: number
  tokensSpent: number | null
  averageReplySeconds: number | null
}

export type OperationalReport = {
  start: Date
  end: Date
  totals: Totals
  daily: { date: Date; inbound: number; outbound: number }[]
  sessions: (Totals & { id: string; name: string; instanceName: string })[]
}

const reportStart = (period: ReportPeriod, end: Date) =>
  new Date(end.getFullYear(), end.getMonth(), end.getDate() - period + 1)

const pocketBaseDate = (date: Date) => date.toISOString().replace('T', ' ')
const timestamp = (date?: string) => Date.parse((date || '').replace(' ', 'T'))
const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`

export function summarizeOperations(
  period: ReportPeriod,
  end: Date,
  sessions: ReportSession[],
  messages: ReportMessage[],
  contacts: ReportContact[],
  replyUsage: ReplyUsage[] | null,
): OperationalReport {
  const start = reportStart(period, end)
  const startTime = start.getTime()
  const endTime = end.getTime()
  const daily = Array.from({ length: period }, (_, index) => ({
    date: new Date(start.getFullYear(), start.getMonth(), start.getDate() + index),
    inbound: 0,
    outbound: 0,
  }))
  const days = new Map(daily.map((day) => [dayKey(day.date), day]))
  const groups = new Map(
    sessions.map((session) => [
      session.id,
      {
        session,
        inbound: 0,
        outbound: 0,
        waiting: 0,
        assumed: 0,
        answered: 0,
        tokensSpent: 0,
        replySeconds: 0,
        conversations: new Map<string, { firstInbound: number; firstReply?: number }>(),
      },
    ]),
  )

  const ordered = messages
    .map((message) => ({ message, time: timestamp(message.sent_at || message.created) }))
    .filter(({ time }) => time >= startTime && time <= endTime)
    .sort(
      (a, b) =>
        a.time - b.time ||
        Number(a.message.direction === 'out') - Number(b.message.direction === 'out'),
    )

  for (const { message, time } of ordered) {
    const group = groups.get(message.instance_id)
    const day = days.get(dayKey(new Date(time)))
    if (!group || !day) continue

    if (message.direction === 'in') {
      group.inbound++
      day.inbound++
      if (message.contact_id && !group.conversations.has(message.contact_id)) {
        group.conversations.set(message.contact_id, { firstInbound: time })
      }
    } else if (message.direction === 'out') {
      group.outbound++
      day.outbound++
      const conversation = group.conversations.get(message.contact_id)
      if (conversation && conversation.firstReply === undefined) {
        conversation.firstReply = time
        group.answered++
        group.replySeconds += (time - conversation.firstInbound) / 1000
      }
    }
  }

  for (const contact of contacts) {
    const group = groups.get(contact.instance_id)
    if (!group) continue
    if (contact.status === 'waiting') group.waiting++
    const assumed = timestamp(contact.human_assumed_at)
    if (assumed >= startTime && assumed <= endTime) group.assumed++
  }

  for (const usage of replyUsage ?? []) {
    const group = groups.get(usage.instance_id)
    const sent = timestamp(usage.created)
    if (group && sent >= startTime && sent <= endTime) group.tokensSpent++
  }

  const sessionTotals = [...groups.values()].map((group) => ({
    id: group.session.id,
    name: group.session.receptionist || 'Sessão sem recepcionista',
    instanceName: group.session.instance_name || group.session.id,
    inbound: group.inbound,
    outbound: group.outbound,
    conversations: group.conversations.size,
    answered: group.answered,
    assumed: group.assumed,
    waiting: group.waiting,
    tokensSpent: replyUsage === null ? null : group.tokensSpent,
    averageReplySeconds: group.answered ? group.replySeconds / group.answered : null,
  }))
  const totals: Totals = {
    inbound: 0,
    outbound: 0,
    conversations: 0,
    answered: 0,
    assumed: 0,
    waiting: 0,
    tokensSpent: replyUsage === null ? null : 0,
    averageReplySeconds: null,
  }
  let replySeconds = 0
  for (const group of groups.values()) {
    totals.inbound += group.inbound
    totals.outbound += group.outbound
    totals.conversations += group.conversations.size
    totals.answered += group.answered
    totals.assumed += group.assumed
    totals.waiting += group.waiting
    if (totals.tokensSpent !== null) totals.tokensSpent += group.tokensSpent
    replySeconds += group.replySeconds
  }
  if (totals.answered) totals.averageReplySeconds = replySeconds / totals.answered
  return { start, end, totals, daily, sessions: sessionTotals }
}

export async function getOperationalReport(organizationId: string, period: ReportPeriod) {
  const userId = pb.authStore.record?.id
  if (!userId || !organizationId) throw new Error('Entre na sua conta para acessar os indicadores.')

  const end = new Date()
  const start = pocketBaseDate(reportStart(period, end))
  const instances = await getInstances(organizationId)
  if (!instances.length) return summarizeOperations(period, end, [], [], [], [])

  const scopedToSession = 'organization_id = {:organizationId} && instance_id.user_id = {:userId}'
  const [messages, contacts, agents, replyUsage] = await Promise.all([
    pb.collection<ReportMessage>('whatsapp_messages').getFullList({
      filter: pb.filter(
        scopedToSession +
          ' && ((sent_at >= {:start} && sent_at <= {:end})' +
          ' || (sent_at = "" && created >= {:start} && created <= {:end}))',
        { organizationId, userId, start, end: pocketBaseDate(end) },
      ),
      fields: 'id,instance_id,contact_id,direction,sent_at,created',
      sort: 'created,id',
    }),
    pb.collection<ReportContact>('whatsapp_contacts').getFullList({
      filter: pb.filter(scopedToSession, { organizationId, userId }),
      fields: 'id,instance_id,status,human_assumed_at',
      sort: 'id',
    }),
    getOrganizationAgentNames(organizationId),
    pb
      .collection<ReplyUsage>('ai_reply_usage')
      .getFullList({
        filter: pb.filter(scopedToSession + ' && created >= {:start} && created <= {:end}', {
          organizationId,
          userId,
          start,
          end: pocketBaseDate(end),
        }),
        fields: 'id,instance_id,created',
        sort: 'created,id',
      })
      .catch(() => null),
  ])
  const names = new Map(agents.map((agent) => [agent.instance_id, agent.name]))
  return summarizeOperations(
    period,
    end,
    instances.map((instance) => ({ ...instance, receptionist: names.get(instance.id) })),
    messages,
    contacts,
    replyUsage,
  )
}
