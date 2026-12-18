import { useCallback, useEffect, useMemo, useState } from 'react'
import { AuthProvider, useAuth } from './hooks/use-auth'
import { useRealtime } from './hooks/use-realtime'
import pb from './lib/pocketbase/client'
import { AgentFormSheet } from './components/agents/AgentFormSheet'
import { AgentWorkspaceDialog } from './components/agents/AgentWorkspaceDialog'
import { Toaster } from './components/ui/toaster'
import { KnowledgeView } from './components/KnowledgeView'
import { OperationalIndicators } from './components/OperationalIndicators'
import { IndicatorAccessManager } from './components/IndicatorAccessManager'
import { IndicatorClientPanel } from './components/IndicatorClientPanel'
import { getIndicatorDirectory, type IndicatorDirectory } from './services/operational-indicators'
import { ProductLogo } from './components/ProductLogo'
import { HeroReveal } from './landing/components/HeroReveal'
import { getAiAgents, updateAiAgent, type AiAgent } from './services/ai_agents'
import {
  AgentCard,
  AgentCardSkeleton,
  AgentsEmptyState,
  NewReceptionistButton,
} from './components/agents/AgentsBoard'
import { DeleteAgentDialog } from './components/agents/DeleteAgentDialog'
import { getInstances, type WhatsAppInstance } from './services/whatsapp'
import {
  assumeAttentionContact,
  getAttentionContacts,
  type AttentionContact,
} from './services/attention'
import Inbox from './pages/Inbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './components/ui/dialog'
import { toast } from 'sonner'
import type { LucideIcon } from 'lucide-react'
import {
  ArrowUpRight,
  BarChart3,
  BellRing,
  BookOpen,
  Bot,
  LayoutDashboard,
  Menu,
  Moon,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  Workflow,
  X,
} from 'lucide-react'

type ViewId =
  | 'dashboard'
  | 'attention'
  | 'agents'
  | 'knowledge'
  | 'journeys'
  | 'quality'
  | 'analytics'
  | 'team'
  | 'settings'

type NavItem = { id: ViewId; label: string; icon: LucideIcon; badge?: string }

const navigation: NavItem[] = [
  { id: 'dashboard', label: 'Visão geral', icon: LayoutDashboard },
  { id: 'attention', label: 'Precisa de você', icon: BellRing },
  { id: 'agents', label: 'Recepcionistas', icon: Bot },
  { id: 'knowledge', label: 'Conhecimento', icon: BookOpen },
  { id: 'journeys', label: 'Jornadas', icon: Workflow },
  { id: 'quality', label: 'Qualidade', icon: ShieldCheck },
  { id: 'analytics', label: 'Indicadores', icon: BarChart3 },
  { id: 'team', label: 'Equipe', icon: Users },
  { id: 'settings', label: 'Configurações', icon: Settings },
]

type AttentionRow = {
  contactId: string
  instanceId: string
  client: string
  reason: string
  wait: string
  sla: string
  priority: 'Alta' | 'Média' | 'Normal'
  agent: string
}

const buildAttentionRows = (contacts: AttentionContact[], agents: AiAgent[]): AttentionRow[] =>
  contacts.map((contact) => {
    const waitingSince = new Date(
      contact.last_message_at || contact.updated || contact.created,
    ).getTime()
    const elapsedMinutes = Number.isFinite(waitingSince)
      ? Math.max(0, Math.floor((Date.now() - waitingSince) / 60000))
      : 0
    const elapsedHours = Math.floor(elapsedMinutes / 60)
    const remainingMinutes = Math.max(0, 10 - elapsedMinutes)
    const priority = elapsedMinutes >= 7 ? 'Alta' : elapsedMinutes >= 4 ? 'Média' : 'Normal'
    const agent = agents.find((item) => item.instance_id === contact.instance_id)

    return {
      contactId: contact.id,
      instanceId: contact.instance_id,
      client: contact.name || contact.phone || contact.remote_jid.split('@')[0],
      reason: contact.last_message || 'Atendimento humano solicitado',
      wait: `${String(elapsedHours).padStart(2, '0')}:${String(elapsedMinutes % 60).padStart(2, '0')}`,
      sla: remainingMinutes > 0 ? `${remainingMinutes} min` : 'Vencido',
      priority,
      agent: agent?.name || 'Recepcionista',
    }
  })

function StatusPill({
  children,
  tone = 'neutral',
}: {
  children: React.ReactNode
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info'
}) {
  const tones = {
    neutral: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300',
    success: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300',
    warning: 'bg-amber-100 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
    danger: 'bg-rose-100 text-rose-700 dark:bg-rose-400/15 dark:text-rose-300',
    info: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-400/15 dark:text-cyan-300',
  }
  return (
    <span
      className={
        'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ' + tones[tone]
      }
    >
      {children}
    </span>
  )
}

function DashboardApp() {
  const { user, signOut } = useAuth()
  const displayName = user?.name || user?.email || 'Usuário'
  const initials =
    displayName
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part: string) => part[0]?.toUpperCase())
      .join('') || 'US'
  const [active, setActive] = useState<ViewId>('dashboard')
  const [dark, setDark] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [tenant, setTenant] = useState<{ id: string; name: string; role: string } | null>(null)
  const [indicatorDirectory, setIndicatorDirectory] = useState<IndicatorDirectory | null>(null)
  const [tenantLoading, setTenantLoading] = useState(true)
  const [tenantError, setTenantError] = useState('')
  const [attentionRows, setAttentionRows] = useState<AttentionRow[]>([])
  const [attentionLoading, setAttentionLoading] = useState(true)
  const [attentionAssumingId, setAttentionAssumingId] = useState<string | null>(null)
  const [attentionConversation, setAttentionConversation] = useState<AttentionRow | null>(null)

  useEffect(() => {
    let mounted = true

    const loadTenant = async () => {
      if (!user?.id) return
      setTenantLoading(true)
      setTenantError('')
      setTenant(null)
      setIndicatorDirectory(null)

      try {
        const directory = await getIndicatorDirectory().catch(() => null)
        if (!mounted) return
        setIndicatorDirectory(directory)
        if (directory?.role === 'client' || directory?.role === 'blocked') return

        const membership = await pb.collection('organization_members').getFirstListItem(
          pb.filter(
            'user_id = {:userId} && status = "active" && organization_id.status = "active"',
            {
              userId: user.id,
            },
          ),
          { expand: 'organization_id' },
        )
        const organization = membership.expand?.organization_id
        if (!organization) throw new Error('Organização não encontrada')

        if (mounted) {
          setTenant({
            id: organization.id,
            name: organization.name,
            role: membership.role,
          })
        }
      } catch (error) {
        if (mounted) {
          setTenant(null)
          const notFound =
            !!error && typeof error === 'object' && 'status' in error && error.status === 404
          setTenantError(
            notFound
              ? 'Não encontramos o acesso ativo para este login.'
              : 'Não foi possível consultar seu acesso. Atualize a página para tentar novamente.',
          )
        }
      } finally {
        if (mounted) setTenantLoading(false)
      }
    }

    loadTenant()
    return () => {
      mounted = false
    }
  }, [user?.id])

  const loadAttention = useCallback(async () => {
    if (!tenant?.id || !user?.id) return
    try {
      const [contacts, agents] = await Promise.all([getAttentionContacts(tenant.id), getAiAgents()])
      setAttentionRows(buildAttentionRows(contacts, agents))
    } catch (_error) {
      toast.error('Não foi possível atualizar a fila Precisa de você.')
    } finally {
      setAttentionLoading(false)
    }
  }, [tenant?.id, user?.id])

  useEffect(() => {
    if (!tenant?.id || !user?.id) return
    setAttentionLoading(true)
    void loadAttention()
  }, [loadAttention, tenant?.id, user?.id])

  useRealtime(
    'whatsapp_contacts',
    () => void loadAttention(),
    !!tenant?.id && !!user?.id,
    `${user?.id || ''}:${tenant?.id || ''}:attention`,
  )

  const assumeConversation = async (row: AttentionRow) => {
    setAttentionAssumingId(row.contactId)
    try {
      await assumeAttentionContact(row.contactId)
      setAttentionRows((current) => current.filter((item) => item.contactId !== row.contactId))
      setAttentionConversation(row)
      toast.success('Conversa assumida. A IA continuará pausada para este contato.')
    } catch (_error) {
      toast.error('Não foi possível assumir esta conversa.')
    } finally {
      setAttentionAssumingId(null)
    }
  }

  useEffect(() => {
    const stored = window.localStorage.getItem('minha-recepcionista-theme')
    if (stored === 'dark') setDark(true)
  }, [])

  useEffect(() => {
    window.localStorage.setItem('minha-recepcionista-theme', dark ? 'dark' : 'light')
  }, [dark])

  const currentLabel = useMemo(
    () => navigation.find((item) => item.id === active)?.label || 'Visão geral',
    [active],
  )

  const selectView = (id: ViewId) => {
    setActive(id)
    setSidebarOpen(false)
  }

  const roleLabel =
    {
      owner: 'Proprietário',
      admin: 'Administrador',
      supervisor: 'Supervisor',
      agent: 'Atendente',
      viewer: 'Somente leitura',
    }[tenant?.role || ''] || 'Membro'

  if (tenantLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F5F5] text-neutral-700 dark:bg-[#0A0A0A] dark:text-neutral-200">
        <div className="text-center">
          <ProductLogo tone="light" className="justify-center dark:[&>span]:text-white" />
          <p className="mt-4 text-sm font-semibold">Carregando sua empresa...</p>
        </div>
      </div>
    )
  }

  if (indicatorDirectory?.role === 'client' || indicatorDirectory?.role === 'blocked') {
    return (
      <IndicatorClientPanel
        directory={indicatorDirectory}
        dark={dark}
        toggleTheme={() => setDark((value) => !value)}
        signOut={signOut}
      />
    )
  }

  if (!tenant) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F5F5F5] px-4 text-neutral-900 dark:bg-[#0A0A0A] dark:text-neutral-100">
        <section className="w-full max-w-md rounded-[28px] border border-neutral-200 bg-white p-8 text-center shadow-xl dark:border-white/10 dark:bg-[#141414]">
          <ShieldCheck className="mx-auto h-10 w-10 text-[#25D366]" />
          <h1 className="mt-4 text-2xl font-semibold">Acesso aguardando liberação</h1>
          <p className="mt-3 text-sm leading-6 text-neutral-500 dark:text-neutral-400">
            {tenantError}
          </p>
          <button
            type="button"
            onClick={signOut}
            className="mt-6 rounded-full bg-[#25D366] px-5 py-3 text-sm font-bold text-[#0A0A0A]"
          >
            Sair da conta
          </button>
        </section>
      </main>
    )
  }

  return (
    <div className={dark ? 'dark' : ''}>
      <div className="min-h-screen bg-[#F5F5F5] text-neutral-900 transition-colors dark:bg-[#0A0A0A] dark:text-neutral-100">
        {sidebarOpen && (
          <button
            className="fixed inset-0 z-30 bg-neutral-950/45 lg:hidden"
            aria-label="Fechar menu"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        <aside
          className={
            'fixed inset-y-0 left-0 z-40 flex w-[276px] flex-col bg-[#0A0A0A] text-white transition-transform lg:translate-x-0 ' +
            (sidebarOpen ? 'translate-x-0' : '-translate-x-full')
          }
        >
          <div className="flex h-20 items-center justify-between border-b border-white/10 px-5">
            <ProductLogo tone="dark" />
            <button
              className="rounded-full p-2 text-white/60 hover:bg-white/10 lg:hidden"
              onClick={() => setSidebarOpen(false)}
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="mx-4 mt-4 rounded-2xl border border-white/10 bg-white/[0.04] p-3">
            <p className="font-machine text-[10px] font-medium uppercase tracking-wider text-white/40">
              Empresa ativa
            </p>
            <p className="mt-1 text-sm font-semibold">{tenant.name}</p>
          </div>

          <nav className="mt-4 flex-1 space-y-1 overflow-y-auto px-3 pb-5">
            {navigation.map((item) => {
              const Icon = item.icon
              const selected = active === item.id
              const badge =
                item.id === 'attention'
                  ? attentionRows.length > 0
                    ? String(attentionRows.length)
                    : undefined
                  : item.badge
              return (
                <button
                  key={item.id}
                  onClick={() => selectView(item.id)}
                  className={
                    'flex w-full items-center gap-3 rounded-full px-3 py-2.5 text-sm font-semibold transition ' +
                    (selected
                      ? 'bg-[#25D366] text-[#0A0A0A]'
                      : 'text-white/65 hover:bg-white/[0.07] hover:text-white')
                  }
                >
                  <Icon className="h-[18px] w-[18px]" />
                  <span className="flex-1 text-left">{item.label}</span>
                  {badge && (
                    <span
                      className={
                        'rounded-full px-2 py-0.5 text-[10px] ' +
                        (selected
                          ? 'bg-[#0A0A0A] text-[#25D366]'
                          : item.id === 'attention'
                            ? 'bg-[#25D366] text-[#0A0A0A]'
                            : 'bg-white/10 text-white/70')
                      }
                    >
                      {badge}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>

          <div className="border-t border-white/10 p-4">
            <div className="rounded-2xl bg-white/[0.04] p-3">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#25D366] text-sm font-bold text-[#0A0A0A]">
                  {initials}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{displayName}</p>
                  <p className="text-xs text-white/45">{roleLabel}</p>
                </div>
                <button
                  type="button"
                  onClick={signOut}
                  className="rounded-full p-2 text-white/45 transition hover:bg-white/10 hover:text-white"
                  aria-label="Sair da conta"
                  title="Sair da conta"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </aside>

        <main className="min-h-screen lg:pl-[276px]">
          <header className="sticky top-0 z-20 flex h-20 items-center gap-4 border-b border-neutral-200/80 bg-white/90 px-4 backdrop-blur-xl dark:border-white/10 dark:bg-[#0A0A0A]/90 sm:px-6 lg:px-8">
            <button
              className="rounded-full border border-neutral-200 p-2.5 text-neutral-600 dark:border-white/10 dark:text-neutral-200 lg:hidden"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0 flex-1">
              <p className="font-machine text-[11px] font-medium uppercase tracking-[0.16em] text-[#128C7E] dark:text-[#25D366]">
                Operação
              </p>
              <h1 className="truncate text-xl font-semibold tracking-[-0.03em] sm:text-2xl">
                {currentLabel}
              </h1>
            </div>
            <button
              type="button"
              aria-label="Conversas aguardando atendimento humano"
              onClick={() => selectView('attention')}
              className="relative rounded-full border border-neutral-200 p-2.5 text-neutral-500 hover:bg-neutral-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
            >
              <BellRing className="h-5 w-5" />
              {attentionRows.length > 0 && (
                <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[#25D366] ring-2 ring-white dark:ring-[#0A0A0A]" />
              )}
            </button>
            <button
              className="rounded-full border border-neutral-200 p-2.5 text-neutral-500 hover:bg-neutral-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
              onClick={() => setDark((value) => !value)}
              aria-label={dark ? 'Ativar modo claro' : 'Ativar modo escuro'}
            >
              {dark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </button>
          </header>

          <div className="p-4 sm:p-6 lg:p-8">
            {active === 'dashboard' && (
              <div className="mx-auto mb-6 max-w-[1600px]">
                <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                  Olá, {displayName.split(' ')[0]}
                </h2>
                <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">{tenant.name}</p>
              </div>
            )}
            {(active === 'dashboard' || active === 'analytics') && indicatorDirectory && (
              <div className="mx-auto max-w-[1600px]">
                <OperationalIndicators
                  key={tenant.id}
                  directory={indicatorDirectory}
                  initialOrganizationId={indicatorDirectory.role === 'admin' ? '' : tenant.id}
                  detailed={active === 'analytics'}
                />
              </div>
            )}
            {(active === 'dashboard' || active === 'analytics') && !indicatorDirectory && (
              <p role="alert" className="mx-auto max-w-[1600px] text-sm">
                Não foi possível carregar o acesso aos indicadores. Atualize a página para tentar
                novamente.
              </p>
            )}
            {active === 'dashboard' && (
              <AttentionPreview
                attentionRows={attentionRows}
                attentionLoading={attentionLoading}
                attentionAssumingId={attentionAssumingId}
                onAssume={assumeConversation}
                onShowAttention={() => selectView('attention')}
              />
            )}
            {active === 'attention' && (
              <AttentionView
                rows={attentionRows}
                loading={attentionLoading}
                assumingId={attentionAssumingId}
                onAssume={assumeConversation}
              />
            )}
            {active === 'agents' && <AgentsView organizationId={tenant.id} />}
            {active === 'knowledge' && (
              <KnowledgeView
                key={tenant.id}
                organizationId={tenant.id}
                onManage={() => selectView('agents')}
              />
            )}
            {active === 'settings' && (
              <section className="mx-auto max-w-[900px] rounded-[24px] border border-neutral-200 bg-white p-6 dark:border-white/10 dark:bg-[#141414]">
                <h2 className="text-2xl font-semibold">Configurações</h2>
                <label className="mt-5 flex w-fit cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    checked={dark}
                    onChange={(event) => setDark(event.target.checked)}
                  />
                  Modo escuro
                </label>
              </section>
            )}
            {active === 'team' && (
              <section className="mx-auto max-w-[900px] rounded-[24px] border border-neutral-200 bg-white p-6 dark:border-white/10 dark:bg-[#141414]">
                <h2 className="text-2xl font-semibold">Equipe</h2>
                <p className="mt-3 text-sm text-neutral-600 dark:text-neutral-400">
                  Seu vínculo com {tenant.name}
                </p>
                <p className="mt-1 font-semibold">
                  {displayName} · {roleLabel}
                </p>
                {indicatorDirectory?.role === 'admin' && (
                  <IndicatorAccessManager companies={indicatorDirectory.companies} />
                )}
              </section>
            )}
            {(active === 'journeys' || active === 'quality') && <PendingModule id={active} />}
          </div>
        </main>

        <Dialog
          open={!!attentionConversation}
          onOpenChange={(open) => {
            if (!open) setAttentionConversation(null)
          }}
        >
          <DialogContent className="flex h-[92vh] w-[96vw] max-w-[1500px] flex-col overflow-hidden border-neutral-200 bg-white p-0 text-neutral-900 dark:border-white/10 dark:bg-[#141414] dark:text-white sm:max-w-[1500px]">
            <DialogHeader className="border-b border-neutral-200 px-6 pb-4 pt-6 pr-14 dark:border-white/10">
              <DialogTitle>Atendimento de {attentionConversation?.client}</DialogTitle>
              <DialogDescription>
                A IA está pausada. Responda pelo Inbox ou devolva a conversa para a recepcionista.
              </DialogDescription>
            </DialogHeader>
            {attentionConversation ? (
              <div className="min-h-0 flex-1 overflow-hidden">
                <Inbox
                  organizationId={tenant.id}
                  instanceIdOverride={attentionConversation.instanceId}
                  initialContactId={attentionConversation.contactId}
                  embedded
                  onConnectionSetup={() => {
                    setAttentionConversation(null)
                    setActive('agents')
                  }}
                />
              </div>
            ) : null}
          </DialogContent>
        </Dialog>
      </div>
    </div>
  )
}

function AttentionPreview({
  attentionRows,
  attentionLoading,
  attentionAssumingId,
  onAssume,
  onShowAttention,
}: {
  attentionRows: AttentionRow[]
  attentionLoading: boolean
  attentionAssumingId: string | null
  onAssume: (row: AttentionRow) => Promise<void>
  onShowAttention: () => void
}) {
  return (
    <section className="mx-auto mt-6 max-w-[1600px]">
      <article className="overflow-hidden rounded-[24px] border border-neutral-200/80 bg-white shadow-sm dark:border-white/10 dark:bg-[#141414]">
        <div className="flex items-center justify-between border-b border-neutral-100 px-5 py-4 dark:border-white/10">
          <div>
            <h3 className="font-semibold tracking-[-0.01em]">Precisa de você</h3>
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              Conversas aguardando ação humana
            </p>
          </div>
          <button
            type="button"
            onClick={onShowAttention}
            className="text-sm font-bold text-[#128C7E]"
          >
            Ver fila completa
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-left text-sm">
            <thead className="font-machine bg-neutral-50 text-[11px] uppercase tracking-wider text-neutral-400 dark:bg-white/[0.03]">
              <tr>
                <th className="px-5 py-3">Cliente</th>
                <th className="px-4 py-3">Motivo</th>
                <th className="px-4 py-3">Espera</th>
                <th className="px-4 py-3">Prioridade</th>
                <th className="px-5 py-3 text-right">Ação</th>
              </tr>
            </thead>
            <tbody>
              {attentionRows.slice(0, 3).map((row) => (
                <tr
                  key={row.contactId}
                  className="border-t border-neutral-100 dark:border-white/[0.07]"
                >
                  <td className="px-5 py-4 font-semibold">{row.client}</td>
                  <td className="px-4 py-4 text-neutral-500 dark:text-neutral-400">{row.reason}</td>
                  <td className="px-4 py-4 font-mono text-xs">{row.wait}</td>
                  <td className="px-4 py-4">
                    <StatusPill tone={row.priority === 'Alta' ? 'danger' : 'warning'}>
                      {row.priority}
                    </StatusPill>
                  </td>
                  <td className="px-5 py-4 text-right">
                    <button
                      type="button"
                      disabled={attentionAssumingId === row.contactId}
                      onClick={() => void onAssume(row)}
                      className="rounded-full bg-[#25D366] px-3 py-2 text-xs font-bold text-[#0A0A0A] disabled:cursor-wait disabled:opacity-60"
                    >
                      {attentionAssumingId === row.contactId ? 'Assumindo...' : 'Assumir'}
                    </button>
                  </td>
                </tr>
              ))}
              {!attentionLoading && attentionRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-neutral-500">
                    Nenhuma conversa aguarda atendimento humano.
                  </td>
                </tr>
              ) : null}
              {attentionLoading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-neutral-500">
                    Atualizando fila...
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </article>
    </section>
  )
}

function AttentionView({
  rows,
  loading,
  assumingId,
  onAssume,
}: {
  rows: AttentionRow[]
  loading: boolean
  assumingId: string | null
  onAssume: (row: AttentionRow) => Promise<void>
}) {
  const urgentCount = rows.filter((row) => row.priority === 'Alta').length

  return (
    <div className="mx-auto max-w-[1600px] space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-2xl font-semibold tracking-[-0.03em]">Fila Precisa de Você</h2>
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
            Priorize as conversas que exigem intervenção humana.
          </p>
        </div>
        <div className="flex gap-2">
          <StatusPill tone={urgentCount > 0 ? 'danger' : 'success'}>
            {urgentCount > 0
              ? `${urgentCount} ${urgentCount === 1 ? 'urgente' : 'urgentes'}`
              : `${rows.length} aguardando`}
          </StatusPill>
        </div>
      </div>
      <div className="overflow-hidden rounded-[24px] border border-neutral-200/80 bg-white shadow-sm dark:border-white/10 dark:bg-[#141414]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="font-machine bg-neutral-50 text-[11px] uppercase tracking-wider text-neutral-400 dark:bg-white/[0.03]">
              <tr>
                <th className="px-6 py-4">Cliente</th>
                <th className="px-4 py-4">Recepcionista</th>
                <th className="px-4 py-4">Motivo</th>
                <th className="px-4 py-4">Espera</th>
                <th className="px-4 py-4">SLA restante</th>
                <th className="px-4 py-4">Prioridade</th>
                <th className="px-6 py-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.contactId}
                  className="border-t border-neutral-100 dark:border-white/[0.07]"
                >
                  <td className="px-6 py-5 font-bold">{row.client}</td>
                  <td className="px-4 py-5">
                    <span className="inline-flex items-center gap-2">
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#EAFBF0] text-xs font-bold text-[#128C7E] dark:bg-[#25D366]/10 dark:text-[#25D366]">
                        {row.agent[0]}
                      </span>
                      {row.agent}
                    </span>
                  </td>
                  <td className="px-4 py-5 text-neutral-500 dark:text-neutral-400">{row.reason}</td>
                  <td className="px-4 py-5 font-mono">{row.wait}</td>
                  <td className="px-4 py-5">
                    <span
                      className={
                        row.sla === 'Vencido'
                          ? 'font-bold text-rose-600'
                          : 'font-semibold text-neutral-600 dark:text-neutral-300'
                      }
                    >
                      {row.sla}
                    </span>
                  </td>
                  <td className="px-4 py-5">
                    <StatusPill
                      tone={
                        row.priority === 'Alta'
                          ? 'danger'
                          : row.priority === 'Média'
                            ? 'warning'
                            : 'neutral'
                      }
                    >
                      {row.priority}
                    </StatusPill>
                  </td>
                  <td className="px-6 py-5 text-right">
                    <button
                      type="button"
                      disabled={assumingId === row.contactId}
                      onClick={() => void onAssume(row)}
                      className="rounded-full bg-[#25D366] px-3 py-2 text-xs font-bold text-[#0A0A0A] disabled:cursor-wait disabled:opacity-60"
                    >
                      {assumingId === row.contactId ? 'Assumindo...' : 'Assumir'}
                    </button>
                  </td>
                </tr>
              ))}
              {!loading && rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center text-neutral-500">
                    Nenhuma conversa aguarda intervenção humana.
                  </td>
                </tr>
              ) : null}
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center text-neutral-500">
                    Atualizando fila...
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

function AgentsView({ organizationId }: { organizationId: string }) {
  const { user } = useAuth()
  const [agents, setAgents] = useState<AiAgent[]>([])
  const [instances, setInstances] = useState<WhatsAppInstance[]>([])
  const [loading, setLoading] = useState(true)
  const [formOpen, setFormOpen] = useState(false)
  const [selectedAgent, setSelectedAgent] = useState<AiAgent | null>(null)
  const [workspaceAgent, setWorkspaceAgent] = useState<AiAgent | null>(null)
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AiAgent | null>(null)

  const loadData = useCallback(async () => {
    if (!user) return
    try {
      const [agentRows, instanceRows] = await Promise.all([
        getAiAgents(),
        getInstances(organizationId),
      ])
      setAgents(agentRows)
      setInstances(instanceRows)
      setWorkspaceAgent((current) =>
        current ? agentRows.find((agent) => agent.id === current.id) || null : null,
      )
      setSelectedAgent((current) =>
        current ? agentRows.find((agent) => agent.id === current.id) || null : null,
      )
    } catch {
      toast.error('Não foi possível carregar as recepcionistas.')
    } finally {
      setLoading(false)
    }
  }, [organizationId, user])

  useEffect(() => {
    void loadData()
  }, [loadData])

  useRealtime('ai_agents', () => void loadData(), !!user, user?.id || '')
  useRealtime('whatsapp_instances', () => void loadData(), !!user, user?.id || '')

  const canCreate = !!user

  const openAgent = (agent: AiAgent | null) => {
    setSelectedAgent(agent)
    setFormOpen(true)
  }

  const toggleAgent = async (agent: AiAgent) => {
    const active = !agent.active
    setTogglingId(agent.id)
    setAgents((current) =>
      current.map((item) => (item.id === agent.id ? { ...item, active } : item)),
    )
    try {
      await updateAiAgent(agent.id, { active })
      toast.success(`Recepcionista ${active ? 'ativada' : 'pausada'} com sucesso.`)
    } catch {
      setAgents((current) =>
        current.map((item) => (item.id === agent.id ? { ...item, active: agent.active } : item)),
      )
      toast.error('Não foi possível alterar o estado da recepcionista.')
    } finally {
      setTogglingId(null)
    }
  }

  const requestDeleteAgent = (agent: AiAgent) => {
    setSelectedAgent((current) => (current?.id === agent.id ? null : current))
    setDeleteTarget(agent)
  }

  return (
    <div className="mx-auto max-w-[1600px] space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-2xl font-semibold tracking-[-0.03em]">Estúdio de recepcionistas</h2>
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
            Configure personalidade, conhecimento, regras e autonomia.
          </p>
        </div>
        <NewReceptionistButton disabled={!canCreate} onClick={() => openAgent(null)} />
      </div>

      {loading ? (
        <div className="grid gap-5 lg:grid-cols-3">
          <AgentCardSkeleton />
          <AgentCardSkeleton />
          <AgentCardSkeleton />
        </div>
      ) : agents.length === 0 ? (
        <AgentsEmptyState canCreate={canCreate} onCreate={() => openAgent(null)} />
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {agents.map((agent, index) => (
            <AgentCard
              key={agent.id}
              agent={agent}
              instance={instances.find((instance) => instance.id === agent.instance_id)}
              featured={index === 0}
              toggling={togglingId === agent.id}
              onToggle={() => void toggleAgent(agent)}
              onOpen={() => setWorkspaceAgent(agent)}
              onEdit={() => openAgent(agent)}
              onDelete={() => requestDeleteAgent(agent)}
            />
          ))}
        </div>
      )}

      <AgentWorkspaceDialog
        agent={workspaceAgent}
        instance={instances.find((instance) => instance.id === workspaceAgent?.instance_id)}
        organizationId={organizationId}
        onOpenChange={(open) => {
          if (!open) setWorkspaceAgent(null)
        }}
        onEdit={(agent) => {
          setWorkspaceAgent(null)
          openAgent(agent)
        }}
        onRefresh={loadData}
      />

      <AgentFormSheet
        open={formOpen}
        onOpenChange={setFormOpen}
        agent={selectedAgent}
        organizationId={organizationId}
        usedInstanceIds={agents.map((agent) => agent.instance_id)}
        onSaved={loadData}
      />

      <DeleteAgentDialog
        agent={deleteTarget}
        onDeleted={loadData}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  )
}

function PendingModule({ id }: { id: 'journeys' | 'quality' }) {
  const quality = id === 'quality'
  return (
    <section className="mx-auto max-w-[900px] rounded-[24px] border border-neutral-200 bg-white p-6 dark:border-white/10 dark:bg-[#141414]">
      <h2 className="text-2xl font-semibold">{quality ? 'Qualidade da IA' : 'Jornadas'}</h2>
      <p className="mt-3 text-sm text-neutral-600 dark:text-neutral-400">
        {quality
          ? 'A avaliação de conversas e as notas de qualidade estão em desenvolvimento.'
          : 'A execução de fluxos de atendimento e agendamento está em desenvolvimento.'}
      </p>
    </section>
  )
}

function AuthenticatedApp() {
  const { user, loading, signIn } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [loginDark, setLoginDark] = useState(
    () => window.localStorage.getItem('minha-recepcionista-theme') === 'dark',
  )

  useEffect(() => {
    window.localStorage.setItem('minha-recepcionista-theme', loginDark ? 'dark' : 'light')
  }, [loginDark])

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!email.trim() || !password) {
      setError('Informe seu e-mail e sua senha.')
      return
    }

    setSubmitting(true)
    setError('')
    const result = await signIn(email.trim(), password)
    if (result.error) {
      setError('Não foi possível entrar. Confira o e-mail e a senha.')
    }
    setSubmitting(false)
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F5F5] text-neutral-700 dark:bg-[#0A0A0A] dark:text-neutral-200">
        <div className="text-center">
          <ProductLogo tone="light" className="justify-center dark:[&>span]:text-white" />
          <p className="mt-4 text-sm font-semibold">Carregando ambiente seguro...</p>
        </div>
      </div>
    )
  }

  if (user) return <DashboardApp key={user.id} />

  const inputClass =
    'w-full rounded-2xl border border-neutral-200 bg-white px-4 py-3.5 text-[15px] outline-none transition placeholder:text-neutral-400 focus:border-[#0A0A0A] focus:ring-4 focus:ring-[#25D366]/25 dark:border-white/10 dark:bg-white/[0.05] dark:focus:border-[#25D366]'
  return (
    <div className={loginDark ? 'dark' : ''}>
      <main className="grid min-h-screen bg-white text-[#0A0A0A] transition-colors dark:bg-[#0A0A0A] dark:text-white lg:grid-cols-[1.05fr_1fr]">
        <aside className="relative hidden overflow-hidden bg-[#0A0A0A] p-10 text-white lg:flex lg:flex-col lg:justify-between xl:p-14">
          <div className="pointer-events-none absolute -right-32 top-24 h-[520px] w-[520px] rounded-full bg-[#25D366]/[0.14] blur-[110px]" />
          <a href="/" className="relative w-fit">
            <ProductLogo tone="dark" />
          </a>
          <div className="relative">
            <h2 className="max-w-lg font-landing text-[clamp(2.4rem,4vw,3.6rem)] font-semibold leading-[0.98] tracking-[-0.045em]">
              Seu WhatsApp trabalhando por você.
              <span className="mt-2 block font-human text-[1.08em] font-normal italic tracking-[-0.02em] text-[#25D366]">
                24 horas por dia.
              </span>
            </h2>
            <div className="mt-10 flex max-w-xl items-end gap-5">
              <HeroReveal
                lensRadius={90}
                hint="Passe o mouse"
                className="w-[240px] shrink-0 rounded-[28px] xl:w-[270px]"
              />
              <div className="space-y-2 pb-6">
                <p className="w-fit max-w-[15rem] rounded-2xl rounded-bl-md bg-white px-3.5 py-2.5 text-[13px] leading-snug text-[#0A0A0A]">
                  Oi! Vocês têm horário amanhã?
                </p>
                <p className="ml-6 w-fit max-w-[15rem] rounded-2xl rounded-br-md bg-[#D9FDD3] px-3.5 py-2.5 text-[13px] leading-snug text-[#0A0A0A]">
                  Temos sim, às 9h ou 14h. Qual fica melhor?
                </p>
              </div>
            </div>
          </div>
          <p className="relative font-machine text-[10px] uppercase tracking-[0.16em] text-white/40">
            Um produto Bit Consulting e AI.R Innovation
          </p>
        </aside>

        <section className="relative flex items-center justify-center px-5 py-12 sm:px-10">
          <button
            type="button"
            onClick={() => setLoginDark((value) => !value)}
            className="absolute right-5 top-5 rounded-full border border-neutral-200 p-3 text-neutral-600 transition hover:border-[#0A0A0A] dark:border-white/10 dark:text-neutral-200 dark:hover:border-[#25D366]"
            aria-label={loginDark ? 'Ativar modo claro' : 'Ativar modo escuro'}
          >
            {loginDark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
          </button>

          <div className="w-full max-w-[400px]">
            <a href="/" className="mb-10 block w-fit lg:hidden">
              <ProductLogo tone={loginDark ? 'dark' : 'light'} />
            </a>
            <p className="font-machine text-[11px] uppercase tracking-[0.18em] text-[#128C7E] dark:text-[#25D366]">
              Área do cliente
            </p>
            <h1 className="mt-3 font-landing text-[2.2rem] font-semibold leading-[1.02] tracking-[-0.04em]">
              Acesse sua{' '}
              <span className="font-human text-[1.12em] font-normal italic tracking-[-0.01em] text-[#128C7E] dark:text-[#25D366]">
                operação.
              </span>
            </h1>
            <p className="mt-3 text-[15px] leading-relaxed text-neutral-500 dark:text-neutral-400">
              Entre para acompanhar conversas, recepcionistas e resultados.
            </p>

            <form onSubmit={handleSubmit} className="mt-9 space-y-5">
              <div>
                <label htmlFor="login-email" className="mb-2 block text-sm font-semibold">
                  E-mail
                </label>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="seu@email.com"
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="login-password" className="mb-2 block text-sm font-semibold">
                  Senha
                </label>
                <input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Digite sua senha"
                  className={inputClass}
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700 dark:border-red-400/20 dark:bg-red-400/10 dark:text-red-300"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="group flex w-full items-center justify-center gap-2 rounded-full bg-[#25D366] px-5 py-4 text-[15px] font-semibold text-[#0A0A0A] transition hover:bg-[#1EBE5A] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? 'Entrando...' : 'Entrar no sistema'}
                {!submitting && (
                  <ArrowUpRight className="h-4 w-4 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                )}
              </button>
            </form>

            <div className="mt-8 flex items-start gap-3 rounded-2xl bg-[#F5F5F5] p-4 text-[13px] leading-5 text-neutral-600 dark:bg-white/[0.04] dark:text-neutral-300">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#128C7E] dark:text-[#25D366]" />
              <p>
                O acesso é restrito a usuários cadastrados. Novos membros serão convidados por um
                administrador.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  )
}

function App() {
  return (
    <AuthProvider>
      <AuthenticatedApp />
      <Toaster />
    </AuthProvider>
  )
}

export default App
