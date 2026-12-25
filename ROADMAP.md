# Roadmap do AI Recepcionista

## Operação entregue

- Autenticação, acesso por empresa, papéis e isolamento das sessões por login.
- WhatsApp na Evolution API do Railway, com pareamento, reconexão, envio, recebimento e histórico. Funcionamento confirmado por Leandro.
- Recepcionistas com prompt, modelos, simulador, contatos restritos e regras de transferência humana.
- Fila Precisa de você e registro de quem assumiu e quando. A migração 0020 e os hooks estão no Skip Cloud. O fluxo teve aceite local de QA.
- Observabilidade com `request_id` no Console do Skip. Uma requisição ao webhook sem credenciais foi rejeitada e registrou o identificador. A conferência da correlação no fluxo da IA segue aberta.

## Alterações desta revisão

- A recepcionista transcreve o áudio recebido e usa a transcrição para responder por texto. A mudança precisa ser conferida no Skip após a implantação.
- Visão geral e Indicadores usam mensagens, contatos e sessões do PocketBase. Os filtros de 7, 14, 30 dias e período personalizado foram publicados. O painel mostra volume diário, primeira resposta, atribuições humanas, estado de espera e tokens gastos.
- A caixa de entrada oferece resolução manual. A migração 0022 adiciona a autoria e o horário do último encerramento. O painel usa essa confirmação, e a rotina do CRM deixa de encerrar conversas por inatividade ou falha na classificação.
- Conhecimento lista as fontes cadastradas e indica quais arquivos têm texto disponível para a IA. Os controles de inclusão ficam na configuração da recepcionista.
- A v0.0.90 publicou filtros por empresa e recepcionista e a gestão de acessos aos indicadores em Equipe. A migração 0023 foi aplicada. A consulta do cliente é limitada à recepcionista vinculada ao login. Configurações permite alterar o tema.

## Pendências por prioridade

| Prioridade | Entrega                                     | Condição de aceite                                                                                                                                                  |
| ---------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0         | Homologar indicadores e acessos em produção | Conferir os filtros com o login de administração e confirmar que um cliente de teste consulta apenas a recepcionista vinculada, inclusive após suspensão.           |
| P0         | Validar consumo em uma sessão autorizada    | A migração 0021 está aplicada. Confirmar que uma rodada de resposta em texto acrescenta um token após o envio confirmado.                                           |
| P0         | Homologar a fila humana em produção         | Confirmar a transferência, a atribuição do atendente, a resposta manual, o retorno à IA e o isolamento entre sessões.                                               |
| P1         | Confirmar a correlação da IA no Console     | Conferir o mesmo `request_id` no registro de recebimento e em uma falha controlada da IA ou do envio. A correlação foi validada localmente com respostas simuladas. |
| P1         | Validar continuidade da Evolution           | Confirmar a persistência e testar, em janela combinada, um reinício sem exigir novo pareamento.                                                                     |
| P1         | Homologar resolução manual                  | Conferir a migração 0022, o fechamento pelo atendente e o total no painel com uma conversa de teste autorizada.                                                     |
| P1         | Registrar SLA e resultados comerciais       | Criar histórico de eventos de resolução e transferências, agendamentos, vendas e receita.                                                                           |
| P1         | Processar todas as fontes de conhecimento   | Extrair conteúdo de PDF e Word e definir o tratamento de páginas externas. Arquivos armazenados e links cadastrados têm estado próprio na interface.                |
| P2         | Jornadas e Qualidade                        | Executar fluxos configuráveis, registrar as etapas e permitir revisão com avaliações persistidas.                                                                   |
| P2         | Gestão de equipe e configurações            | Implementar gestão de membros, filas, horários, retenção e auditoria com as permissões de cada papel.                                                               |

## Critérios dos indicadores disponíveis

- Conversas recebidas contam contatos distintos por sessão com entrada registrada no período.
- Conversas respondidas têm um envio posterior à primeira entrada daquele contato na sessão, dentro do período. O tempo médio usa somente as conversas com resposta.
- Assumidas conta contatos cuja última atribuição registrada está no período. Em espera mostra o estado atual no CRM.
- Resoluções confirmadas conta contatos pela data do último encerramento manual registrado. Encerramentos antigos sem essa confirmação ficam fora do total.
- Tokens gastos é o consumo do produto. Cada rodada de resposta automática aceita para envio registra um token, inclusive quando a resposta tem várias partes. A contagem começa com a ativação do contador.
- O relatório respeita o perfil do login. A administração de indicadores pode consolidar e filtrar por empresa e recepcionista, operadores consultam suas próprias sessões e clientes consultam a recepcionista vinculada. Os períodos seguem o calendário do navegador.
