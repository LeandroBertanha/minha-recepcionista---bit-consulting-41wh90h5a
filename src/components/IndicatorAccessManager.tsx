import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  getIndicatorClients,
  saveIndicatorClient,
  setIndicatorClientStatus,
  type IndicatorClient,
  type IndicatorCompany,
} from '@/services/operational-indicators'

const control =
  'h-10 rounded-md border border-neutral-200 bg-white px-3 text-sm dark:border-white/10 dark:bg-[#141414]'

function errorMessage(error: unknown, fallback: string) {
  if (error && typeof error === 'object' && 'response' in error) {
    const response = error.response
    if (
      response &&
      typeof response === 'object' &&
      'message' in response &&
      typeof response.message === 'string'
    )
      return response.message
  }
  return fallback
}

export function IndicatorAccessManager({ companies }: { companies: IndicatorCompany[] }) {
  const available = companies.filter((company) => company.receptionists.length > 0)
  const [organizationId, setOrganizationId] = useState('')
  const [receptionistId, setReceptionistId] = useState('')
  const [clients, setClients] = useState<IndicatorClient[] | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const chosenCompany = available.find((company) => company.id === organizationId)

  const loadClients = useCallback(async () => {
    try {
      const { clients: current } = await getIndicatorClients()
      setClients(current)
    } catch {
      setError('Não foi possível carregar os acessos aos indicadores.')
    }
  }, [])

  useEffect(() => {
    void loadClients()
  }, [loadClients])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    setPending(true)
    setNotice('')
    setError('')
    try {
      await saveIndicatorClient({
        name: String(data.get('name') || ''),
        email: String(data.get('email') || ''),
        password: String(data.get('password') || ''),
        organizationId,
        receptionistId,
      })
      form.reset()
      setOrganizationId('')
      setReceptionistId('')
      setNotice('Acesso liberado. O cliente pode entrar pelo login do AI Recepcionista.')
      await loadClients()
    } catch (failure) {
      setError(errorMessage(failure, 'Não foi possível liberar o acesso.'))
    } finally {
      setPending(false)
    }
  }

  async function handleStatus(client: IndicatorClient) {
    setPending(true)
    setNotice('')
    setError('')
    try {
      await setIndicatorClientStatus(client.id, !client.active)
      await loadClients()
      setNotice(client.active ? 'Acesso suspenso.' : 'Acesso reativado.')
    } catch (failure) {
      setError(errorMessage(failure, 'Não foi possível atualizar o acesso.'))
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="mt-6 border-t border-neutral-200 pt-6 dark:border-white/10">
      <h3 className="text-lg font-semibold">Acesso de clientes aos indicadores</h3>
      <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
        Vincule o login do cliente à recepcionista que ele contratou.
      </p>

      {available.length > 0 ? (
        <form className="mt-5" onSubmit={handleSubmit}>
          <fieldset disabled={pending} className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1.5 text-sm font-medium">
              Empresa
              <select
                className={control}
                value={organizationId}
                required
                onChange={(event) => {
                  setOrganizationId(event.target.value)
                  setReceptionistId('')
                }}
              >
                <option value="">Selecione a empresa</option>
                {available.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1.5 text-sm font-medium">
              Recepcionista
              <select
                className={control}
                value={receptionistId}
                required
                onChange={(event) => setReceptionistId(event.target.value)}
              >
                <option value="">Selecione a recepcionista</option>
                {chosenCompany?.receptionists.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1.5 text-sm font-medium">
              E-mail do cliente
              <Input name="email" type="email" autoComplete="off" maxLength={254} required />
            </label>
            <label className="grid gap-1.5 text-sm font-medium">
              Nome para um novo login
              <Input name="name" maxLength={100} autoComplete="off" />
            </label>
            <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">
              Senha para um novo login
              <Input
                name="password"
                type="password"
                minLength={12}
                maxLength={72}
                autoComplete="new-password"
              />
              <span className="text-xs font-normal text-neutral-600 dark:text-neutral-400">
                Para uma conta existente, use o e-mail confirmado. A senha atual continuará válida.
              </span>
            </label>
            <Button type="submit" className="w-fit">
              Liberar acesso
            </Button>
          </fieldset>
        </form>
      ) : (
        <p className="mt-4 text-sm text-neutral-600 dark:text-neutral-400">
          Cadastre uma recepcionista para liberar o acesso de um cliente.
        </p>
      )}
      {error && (
        <p className="mt-4 text-sm text-red-700 dark:text-red-400" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="mt-4 text-sm text-emerald-700 dark:text-emerald-400" role="status">
          {notice}
        </p>
      )}
      {clients === null && !error && <p className="mt-4 text-sm">Carregando acessos...</p>}
      {clients && clients.length > 0 && (
        <ul
          aria-label="Acessos de clientes"
          className="mt-6 divide-y divide-neutral-200 dark:divide-white/10"
        >
          {clients.map((client) => {
            const company = companies.find(({ id }) => id === client.organizationId)
            const receptionist = company?.receptionists.find(
              ({ id }) => id === client.receptionistId,
            )
            return (
              <li
                key={client.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="min-w-0">
                  <p className="break-all text-sm font-semibold">{client.email}</p>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400">
                    {company && receptionist
                      ? company.name + ' · ' + receptionist.name
                      : 'Recepcionista indisponível'}
                    {' · '}
                    {client.active ? 'Ativo' : 'Suspenso'}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending || (!client.active && !receptionist)}
                  aria-label={
                    (client.active ? 'Suspender acesso de ' : 'Reativar acesso de ') + client.email
                  }
                  onClick={() => void handleStatus(client)}
                >
                  {client.active ? 'Suspender' : 'Reativar'}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
