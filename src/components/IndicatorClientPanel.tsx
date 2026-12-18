import { LogOut, Moon, Sun } from 'lucide-react'
import { ProductLogo } from './ProductLogo'
import { OperationalIndicators } from './OperationalIndicators'
import type { IndicatorDirectory } from '@/services/operational-indicators'

export function IndicatorClientPanel({
  directory,
  dark,
  toggleTheme,
  signOut,
}: {
  directory: IndicatorDirectory
  dark: boolean
  toggleTheme: () => void
  signOut: () => void
}) {
  const company = directory.companies[0]
  const receptionist = company?.receptionists[0]

  return (
    <div className={dark ? 'dark' : ''}>
      <div className="min-h-screen bg-[#F5F5F5] text-neutral-900 dark:bg-[#0A0A0A] dark:text-neutral-100">
        <header className="border-b border-neutral-200 bg-white dark:border-white/10 dark:bg-[#141414]">
          <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-4 px-4 py-4 sm:px-8">
            <ProductLogo tone={dark ? 'dark' : 'light'} />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={dark ? 'Ativar modo claro' : 'Ativar modo escuro'}
                className="rounded-full border border-neutral-200 p-2.5 dark:border-white/10"
              >
                {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={signOut}
                className="inline-flex items-center gap-2 rounded-full border border-neutral-200 px-4 py-2.5 text-sm font-medium dark:border-white/10"
              >
                <LogOut aria-hidden="true" className="h-4 w-4" /> Sair
              </button>
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-[1600px] space-y-6 p-4 sm:p-8">
          <div>
            <h1 className="text-2xl font-semibold">Visão geral</h1>
            {company && receptionist && (
              <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
                {company.name} · {receptionist.name}
              </p>
            )}
          </div>
          {company && receptionist ? (
            <OperationalIndicators
              directory={directory}
              initialOrganizationId={company.id}
              detailed
            />
          ) : (
            <p className="rounded-2xl border border-neutral-200 bg-white p-5 dark:border-white/10 dark:bg-[#141414]">
              {directory.role === 'blocked'
                ? 'Seu acesso aos indicadores está suspenso.'
                : 'Seu acesso aguarda o vínculo com uma recepcionista. Fale com o administrador.'}
            </p>
          )}
        </main>
      </div>
    </div>
  )
}
