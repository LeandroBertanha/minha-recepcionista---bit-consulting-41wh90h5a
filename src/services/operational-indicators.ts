import { eachDayOfInterval, endOfDay, isValid, parseISO } from 'date-fns'
import pb from '@/lib/pocketbase/client'

export type ReportPeriod = 7 | 14 | 30
export type ReportSelection = ReportPeriod | { startDate: string; endDate: string }

export type IndicatorCompany = {
  id: string
  name: string
  receptionists: { id: string; name: string }[]
}

export type IndicatorDirectory = {
  role: 'operator' | 'admin' | 'client' | 'blocked'
  companies: IndicatorCompany[]
}

export type IndicatorClient = {
  id: string
  email: string
  name: string
  organizationId: string
  receptionistId: string
  active: boolean
}

type ReportRange = { start: Date; end: Date; updatedAt: Date }

type Totals = {
  inbound: number
  outbound: number
  conversations: number
  answered: number
  resolved: number
  assumed: number
  waiting: number
  tokensSpent: number | null
  averageReplySeconds: number | null
}

type DailyCount = { inbound: number; outbound: number }
type ReportData = {
  totals: Totals
  daily: DailyCount[]
  sessions: (Totals & { id: string; name: string; organization: string })[]
}

export type OperationalReport = ReportRange &
  Omit<ReportData, 'daily'> & {
    daily: (DailyCount & { date: Date })[]
  }

const indicators = <Result>(action: string, fields: Record<string, unknown> = {}) =>
  pb.send<Result>('/backend/v1/indicators', {
    method: 'POST',
    requestKey: null,
    body: { ...fields, action },
  })

export const getIndicatorDirectory = () => indicators<IndicatorDirectory>('context')

export const getIndicatorClients = () => indicators<{ clients: IndicatorClient[] }>('clients-list')

export const saveIndicatorClient = (fields: {
  name: string
  email: string
  password: string
  organizationId: string
  receptionistId: string
}) => indicators('client-save', fields)

export const setIndicatorClientStatus = (id: string, active: boolean) =>
  indicators('client-status', { id, active })

export function resolveReportRange(selection: ReportSelection, now = new Date()): ReportRange {
  if (typeof selection === 'number') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - selection + 1)
    return { start, end: now, updatedAt: now }
  }

  const { startDate, endDate } = selection
  const isoDay = /^\d{4}-\d{2}-\d{2}$/
  const start = parseISO(startDate)
  const lastDay = parseISO(endDate)
  if (!isoDay.test(startDate) || !isoDay.test(endDate) || !isValid(start) || !isValid(lastDay)) {
    throw new Error('Informe uma data inicial e uma data final válidas.')
  }
  if (start > lastDay) throw new Error('A data final deve ser igual ou posterior à data inicial.')
  if (lastDay > now) throw new Error('Escolha datas até o dia de hoje.')

  const lastMoment = endOfDay(lastDay)
  return { start, end: lastMoment > now ? now : lastMoment, updatedAt: now }
}

export async function getOperationalReport(
  organizationId: string,
  selection: ReportSelection,
  receptionistId = '',
): Promise<OperationalReport> {
  const range = resolveReportRange(selection)
  const dates = eachDayOfInterval(range)
  const report = await indicators<ReportData>('report', {
    organizationId,
    receptionistId,
    start: range.start.getTime(),
    end: range.end.getTime(),
    days: dates.map((date) => date.getTime()),
  })
  return {
    ...range,
    ...report,
    daily: report.daily.map((count, index) => ({ ...count, date: dates[index] })),
  }
}
