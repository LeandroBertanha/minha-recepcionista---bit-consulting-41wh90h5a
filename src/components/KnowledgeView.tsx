import { useEffect, useState } from 'react'
import { FileText, Search } from 'lucide-react'
import { getOrganizationAgentNames, getOrganizationKnowledgeSources } from '@/services/ai_agents'

type KnowledgeData = {
  names: Map<string, string>
  sources: Awaited<ReturnType<typeof getOrganizationKnowledgeSources>>
}

const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' })

const sourceStatus = (source: KnowledgeData['sources'][number]) => {
  if (source.status === 'error') return 'Erro no processamento'
  if (source.type === 'link') return 'Link cadastrado'
  return source.status === 'ready' ? 'Texto disponível para a IA' : 'Arquivo armazenado'
}

export function KnowledgeView({
  organizationId,
  onManage,
}: {
  organizationId: string
  onManage: () => void
}) {
  const [data, setData] = useState<KnowledgeData | null>(null)
  const [error, setError] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [query, setQuery] = useState('')

  useEffect(() => {
    let active = true
    Promise.all([
      getOrganizationKnowledgeSources(organizationId),
      getOrganizationAgentNames(organizationId),
    ])
      .then(([sources, agents]) => {
        if (!active) return
        const names = new Map(agents.map((agent) => [agent.id, agent.name]))
        setData({ sources: sources.filter((source) => names.has(source.agent_id)), names })
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [organizationId, refresh])

  const search = query.trim().toLocaleLowerCase('pt-BR')
  const matches = data?.sources.filter((source) =>
    [source.name, data.names.get(source.agent_id) || ''].some((value) =>
      value.toLocaleLowerCase('pt-BR').includes(search),
    ),
  )

  return (
    <section className="mx-auto max-w-[1600px] space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">Base de conhecimento</h2>
          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
            Consulte as fontes cadastradas por recepcionista e a disponibilidade do conteúdo.
          </p>
        </div>
        <button
          type="button"
          onClick={onManage}
          className="rounded-full bg-[#25D366] px-4 py-2.5 text-sm font-bold text-[#0A0A0A]"
        >
          Gerenciar nas recepcionistas
        </button>
      </div>
      <div className="overflow-hidden rounded-[24px] border border-neutral-200/80 bg-white dark:border-white/10 dark:bg-[#141414]">
        {error ? (
          <div className="p-6 text-sm">
            <p role="alert">Não foi possível carregar as fontes de conhecimento.</p>
            <button
              type="button"
              className="mt-3 font-semibold underline"
              onClick={() => {
                setError(false)
                setRefresh((value) => value + 1)
              }}
            >
              Tentar novamente
            </button>
          </div>
        ) : !data ? (
          <p role="status" className="p-6 text-sm">
            Carregando fontes...
          </p>
        ) : data.sources.length === 0 ? (
          <p className="p-6 text-sm">
            Nenhuma fonte cadastrada. Adicione arquivos ou links na configuração da recepcionista.
          </p>
        ) : (
          <>
            <div className="border-b border-neutral-100 p-4 dark:border-white/10">
              <label className="relative block max-w-lg">
                <span className="sr-only">Buscar fonte ou recepcionista</span>
                <Search
                  aria-hidden="true"
                  className="absolute left-3 top-3 h-4 w-4 text-neutral-400"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  className="h-10 w-full rounded-xl border border-neutral-200 bg-neutral-50 pl-10 pr-4 text-sm dark:border-white/10 dark:bg-white/[0.04]"
                  placeholder="Buscar fonte ou recepcionista"
                />
              </label>
            </div>
            {!matches?.length ? (
              <p className="p-6 text-sm">Nenhuma fonte corresponde à busca.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[580px] text-left text-sm">
                  <thead className="bg-neutral-50 text-neutral-600 dark:bg-white/[0.03] dark:text-neutral-400">
                    <tr>
                      {['Fonte', 'Recepcionista', 'Cadastro', 'Situação'].map((label) => (
                        <th key={label} scope="col" className="px-5 py-3 font-medium">
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {matches.map((source) => {
                      const created = new Date(source.created.replace(' ', 'T'))
                      return (
                        <tr
                          key={source.id}
                          className="border-t border-neutral-100 dark:border-white/[0.07]"
                        >
                          <td className="max-w-[300px] px-5 py-4">
                            <div className="flex items-center gap-2 break-all">
                              <FileText
                                aria-hidden="true"
                                className="h-4 w-4 shrink-0 text-[#128C7E]"
                              />
                              {source.name}
                            </div>
                          </td>
                          <td className="px-5 py-4">{data.names.get(source.agent_id)}</td>
                          <td className="px-5 py-4">
                            {Number.isFinite(created.getTime()) ? dateFormat.format(created) : '—'}
                          </td>
                          <td className="px-5 py-4">{sourceStatus(source)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  )
}
