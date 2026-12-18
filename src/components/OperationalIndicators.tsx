import { useEffect, useState, type FormEvent } from 'react'
import { format } from 'date-fns'
import {
  BarChart3,
  CircleCheck,
  Clock3,
  Coins,
  MessageCircle,
  RefreshCw,
  UserCheck,
} from 'lucide-react'
import {
  getOperationalReport,
  resolveReportRange,
  type IndicatorDirectory,
  type OperationalReport,
  type ReportPeriod,
  type ReportSelection,
} from '@/services/operational-indicators'

const panel =
  'rounded-[24px] border border-neutral-200/80 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-[#141414]'
const muted = 'text-sm text-neutral-600 dark:text-neutral-400'
const control =
  'rounded-full border border-neutral-200 bg-white px-4 py-2.5 text-sm font-semibold dark:border-white/10 dark:bg-white/[0.04]'
const number = new Intl.NumberFormat('pt-BR')
const shortDate = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' })
const fullDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' })
const time = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' })

function formatDuration(seconds: number | null) {
  if (seconds === null) return '—'
  const rounded = Math.round(seconds)
  if (rounded < 60) return `${rounded} s`
  const minutes = Math.floor(rounded / 60)
  if (minutes < 60) return `${minutes} min ${rounded % 60} s`
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

export function OperationalIndicators({
  directory,
  initialOrganizationId = '',
  detailed,
}: {
  directory: IndicatorDirectory
  initialOrganizationId?: string
  detailed: boolean
}) {
  const { role, companies } = directory
  const [companyChoice, setCompanyChoice] = useState(initialOrganizationId)
  const [receptionistChoice, setReceptionistChoice] = useState('')
  const organizationId = companies.some((company) => company.id === companyChoice)
    ? companyChoice
    : ''
  const receptionistGroups = organizationId
    ? companies.filter((company) => company.id === organizationId)
    : companies
  const receptionistId = receptionistGroups.some((company) =>
    company.receptionists.some((receptionist) => receptionist.id === receptionistChoice),
  )
    ? receptionistChoice
    : ''
  const [period, setPeriod] = useState<ReportSelection>(30)
  const [showCustomPeriod, setShowCustomPeriod] = useState(false)
  const [dateError, setDateError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [result, setResult] = useState<{
    request: string
    report?: OperationalReport
    error?: string
  } | null>(null)
  const request = JSON.stringify([organizationId, receptionistId, period, refresh])
  const current = result?.request === request ? result : null

  useEffect(() => {
    let active = true
    getOperationalReport(organizationId, period, receptionistId)
      .then((report) => {
        if (active) setResult({ request, report })
      })
      .catch(() => {
        if (active) setResult({ request, error: 'Não foi possível carregar os indicadores.' })
      })
    return () => {
      active = false
    }
  }, [organizationId, period, receptionistId, request])

  const report = current?.report
  const totals = report?.totals
  const peak =
    report?.daily.reduce((highest, day) => Math.max(highest, day.inbound, day.outbound), 1) ?? 1

  function applyCustomPeriod(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const custom = {
      startDate: String(fields.get('startDate') ?? ''),
      endDate: String(fields.get('endDate') ?? ''),
    }
    try {
      resolveReportRange(custom)
      setDateError('')
      setPeriod(custom)
    } catch (error) {
      setDateError(error instanceof Error ? error.message : 'Confira as datas informadas.')
    }
  }
  const cards = totals && [
    {
      label: 'Conversas recebidas',
      value: number.format(totals.conversations),
      icon: MessageCircle,
      note: 'Contatos distintos por sessão no período',
    },
    {
      label: 'Conversas respondidas',
      value: number.format(totals.answered),
      icon: UserCheck,
      note: 'Com envio após a primeira entrada do período',
    },
    {
      label: 'Resoluções confirmadas',
      value: number.format(totals.resolved),
      icon: CircleCheck,
      note: 'Última resolução manual por contato no período',
    },
    {
      label: 'Tempo médio da primeira resposta',
      value: formatDuration(totals.averageReplySeconds),
      icon: Clock3,
      note: 'Entre recebimento e primeiro envio',
    },
    {
      label: 'Em espera no CRM',
      value: number.format(totals.waiting),
      icon: BarChart3,
      note: 'Status atual das conversas',
    },
    {
      label: 'Tokens gastos',
      value: totals.tokensSpent === null ? '—' : number.format(totals.tokensSpent),
      icon: Coins,
      note:
        totals.tokensSpent === null
          ? 'Consumo indisponível. Tente atualizar.'
          : 'Uma rodada de resposta enviada conta 1 token, mesmo em partes.',
    },
  ]

  return (
    <section className="space-y-6" aria-labelledby="operational-indicators">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2
            id="operational-indicators"
            className={detailed ? 'text-2xl font-semibold sm:text-3xl' : 'text-lg font-semibold'}
          >
            {detailed ? 'Indicadores' : 'Indicadores da operação'}
          </h2>
          <p className={muted}>
            {report
              ? `${fullDate.format(report.start)} a ${fullDate.format(report.end)} · Atualizado às ${time.format(report.updatedAt)}`
              : 'Selecione o período para consultar os dados da operação.'}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {(role === 'admin' || (role === 'operator' && companies.length > 1)) && (
            <label className="grid gap-1 text-xs font-medium">
              Empresa
              <select
                className={control}
                value={organizationId}
                onChange={(event) => {
                  setCompanyChoice(event.target.value)
                  setReceptionistChoice('')
                }}
              >
                <option value="">Todas as empresas</option>
                {companies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {role !== 'client' && (
            <label className="grid gap-1 text-xs font-medium">
              Recepcionista
              <select
                className={control}
                value={receptionistId}
                onChange={(event) => setReceptionistChoice(event.target.value)}
              >
                <option value="">Todas as recepcionistas</option>
                {receptionistGroups.map((company) => (
                  <optgroup key={company.id} label={company.name}>
                    {company.receptionists.map((receptionist) => (
                      <option key={receptionist.id} value={receptionist.id}>
                        {receptionist.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
          )}
          <select
            aria-label="Período dos indicadores"
            value={showCustomPeriod || typeof period !== 'number' ? 'custom' : period}
            onChange={(event) => {
              const selected = event.target.value
              setShowCustomPeriod(selected === 'custom')
              setDateError('')
              if (selected !== 'custom') setPeriod(Number(selected) as ReportPeriod)
            }}
            className={control}
          >
            <option value={7}>Últimos 7 dias</option>
            <option value={14}>Últimos 14 dias</option>
            <option value={30}>Últimos 30 dias</option>
            <option value="custom">Personalizado</option>
          </select>
          <button
            type="button"
            onClick={() => setRefresh((value) => value + 1)}
            disabled={!current}
            className={`${control} inline-flex items-center gap-2 disabled:opacity-50`}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" /> Atualizar
          </button>
        </div>
      </div>
      {showCustomPeriod && (
        <form
          aria-label="Período personalizado"
          className={panel}
          onSubmit={applyCustomPeriod}
          onChange={() => setDateError('')}
        >
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1.5 text-sm font-medium">
              Data inicial
              <input
                name="startDate"
                type="date"
                required
                max={format(new Date(), 'yyyy-MM-dd')}
                defaultValue={report ? format(report.start, 'yyyy-MM-dd') : undefined}
                className={`${control} dark:[color-scheme:dark]`}
              />
            </label>
            <label className="grid gap-1.5 text-sm font-medium">
              Data final
              <input
                name="endDate"
                type="date"
                required
                max={format(new Date(), 'yyyy-MM-dd')}
                defaultValue={report ? format(report.end, 'yyyy-MM-dd') : undefined}
                className={`${control} dark:[color-scheme:dark]`}
              />
            </label>
            <button
              type="submit"
              className="rounded-full bg-[#25d366] px-4 py-2.5 text-sm font-semibold text-black hover:bg-[#1fb859]"
            >
              Aplicar período
            </button>
          </div>
          {dateError && (
            <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">
              {dateError}
            </p>
          )}
        </form>
      )}
      {!current && (
        <p role="status" className={panel}>
          Carregando indicadores...
        </p>
      )}
      {current?.error && (
        <p role="alert" className={panel}>
          {current.error} Use Atualizar para tentar novamente.
        </p>
      )}
      {report && !report.sessions.length && (
        <p className={panel}>Vincule um WhatsApp a uma recepcionista para acompanhar a operação.</p>
      )}
      {report && cards && report.sessions.length > 0 && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {cards.map(({ icon: Icon, label, value, note }) => (
              <article key={label} className={panel}>
                <Icon aria-hidden="true" className="h-5 w-5 text-[#128C7E] dark:text-[#25D366]" />
                <p className="mt-4 text-3xl font-semibold tracking-tight">{value}</p>
                <h3 className="mt-1 text-sm font-semibold">{label}</h3>
                <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">{note}</p>
              </article>
            ))}
          </div>
          <article className={panel}>
            <h3 className="font-semibold">Mensagens por dia</h3>
            <p className={muted}>
              {number.format(report.totals.inbound)}{' '}
              {report.totals.inbound === 1 ? 'recebida' : 'recebidas'} e{' '}
              {number.format(report.totals.outbound)}{' '}
              {report.totals.outbound === 1 ? 'enviada' : 'enviadas'} no período
            </p>
            {report.totals.inbound + report.totals.outbound === 0 ? (
              <p className="mt-5 text-sm">Nenhuma mensagem registrada neste período.</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <div className="mb-3 flex gap-5 text-xs">
                  <span>
                    <span
                      aria-hidden="true"
                      className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#128C7E]"
                    />
                    Recebidas
                  </span>
                  <span>
                    <span
                      aria-hidden="true"
                      className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#25D366]"
                    />
                    Enviadas
                  </span>
                </div>
                <ol className="flex min-w-max gap-1.5 border-b border-neutral-200 dark:border-white/10 sm:min-w-0">
                  {report.daily.map((day) => {
                    const label = shortDate.format(day.date)
                    const description = `${label} · ${day.inbound} recebidas · ${day.outbound} enviadas`
                    return (
                      <li key={day.date.getTime()} className="min-w-4 flex-1" title={description}>
                        <span className="sr-only">{description}</span>
                        <div
                          aria-hidden="true"
                          className="flex h-32 items-end justify-center gap-0.5"
                        >
                          <div
                            className="w-2 max-w-[45%] rounded-t bg-[#128C7E]"
                            style={{ height: `${(day.inbound / peak) * 100}%` }}
                          />
                          <div
                            className="w-2 max-w-[45%] rounded-t bg-[#25D366]"
                            style={{ height: `${(day.outbound / peak) * 100}%` }}
                          />
                        </div>
                      </li>
                    )
                  })}
                </ol>
                <div className="mt-2 flex justify-between text-xs text-neutral-600 dark:text-neutral-400">
                  <span>{shortDate.format(report.start)}</span>
                  <span>{shortDate.format(report.end)}</span>
                </div>
              </div>
            )}
          </article>
          {(detailed || role === 'admin') && (
            <article className={panel}>
              <h3 className="font-semibold">Desempenho por recepcionista</h3>
              <p className={muted}>
                Assumidas conta a última atribuição registrada por contato no período. Em espera
                reflete o status atual no CRM.
              </p>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[650px] text-left text-sm">
                  <thead className="border-b border-neutral-200 text-neutral-600 dark:border-white/10 dark:text-neutral-400">
                    <tr>
                      {[
                        'Recepcionista',
                        'Conversas',
                        'Respondidas',
                        'Assumidas',
                        'Resoluções confirmadas',
                        'Em espera',
                        'Tempo médio',
                        'Tokens gastos',
                      ].map((label) => (
                        <th key={label} scope="col" className="px-2 py-3 font-medium">
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {report.sessions.map((row) => (
                      <tr
                        key={row.id}
                        className="border-b border-neutral-100 last:border-0 dark:border-white/[0.07]"
                      >
                        <th scope="row" className="px-2 py-3 font-semibold">
                          {row.name}
                          <span className="block text-xs font-normal text-neutral-500">
                            {row.organization}
                          </span>
                        </th>
                        {[
                          row.conversations,
                          row.answered,
                          row.assumed,
                          row.resolved,
                          row.waiting,
                        ].map((value, index) => (
                          <td key={index} className="px-2 py-3 tabular-nums">
                            {number.format(value)}
                          </td>
                        ))}
                        <td className="px-2 py-3">{formatDuration(row.averageReplySeconds)}</td>
                        <td className="px-2 py-3 tabular-nums">
                          {row.tokensSpent === null ? '—' : number.format(row.tokensSpent)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>
          )}
        </>
      )}
    </section>
  )
}
