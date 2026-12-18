# Roadmap do AI Recepcionista

## Operação entregue

- Autenticação, acesso por empresa, papéis e isolamento das sessões por login.
- WhatsApp na Evolution API do Railway, com pareamento, reconexão, envio, recebimento e histórico. Funcionamento confirmado por Leandro.
- Recepcionistas com prompt, modelos, simulador, contatos restritos e regras de transferência humana.
- Fila Precisa de você e registro de quem assumiu e quando. A migração 0020 e os hooks estão no Skip Cloud. O fluxo teve aceite local de QA.
- Observabilidade com `request_id` no Console do Skip. Uma requisição ao webhook sem credenciais foi rejeitada e registrou o identificador. A conferência da correlação no fluxo da IA segue aberta.

## Alterações desta revisão

- A recepcionista transcreve o áudio recebido e usa a transcrição para responder por texto. A mudança precisa ser conferida no Skip após a implantação.
- Visão geral e Indicadores usam mensagens, contatos e sessões do PocketBase. O painel oferece períodos de 7, 14 e 30 dias, volume diário, primeira resposta, atribuições humanas, estado de espera e tokens gastos.
- Conhecimento lista as fontes cadastradas e indica quais arquivos têm texto disponível para a IA. Os controles de inclusão ficam na configuração da recepcionista.
- Equipe mostra o vínculo do usuário com a empresa. Configurações permite alterar o tema.

## Pendências por prioridade

| Prioridade | Entrega                                          | Condição de aceite                                                                                                                                                 |
| ---------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P0         | Validar esta revisão no Skip                     | Aplicar a migração 0021 e conferir o contador em uma sessão autorizada. Verificar que uma rodada de resposta em texto acrescenta um token após o envio confirmado. |
| P0         | Homologar a fila humana em produção              | Confirmar a transferência, a atribuição do atendente, a resposta manual, o retorno à IA e o isolamento entre sessões.                                              |
| P1         | Confirmar a correlação da IA no Console          | Encontrar o mesmo `request_id` do webhook em uma falha de resposta ou envio simulada com controle.                                                                 |
| P1         | Validar continuidade da Evolution                | Confirmar a persistência e testar, em janela combinada, um reinício sem exigir novo pareamento.                                                                    |
| P1         | Registrar resolução, SLA e resultados comerciais | Criar eventos confiáveis de resolução, transferências, agendamentos, vendas e receita. O cron atual pode marcar uma conversa como resolvida sem confirmação.       |
| P1         | Processar todas as fontes de conhecimento        | Extrair conteúdo de PDF e Word e definir o tratamento de páginas externas. Arquivos armazenados e links cadastrados têm estado próprio na interface.               |
| P2         | Jornadas e Qualidade                             | Executar fluxos configuráveis, registrar as etapas e permitir revisão com avaliações persistidas.                                                                  |
| P2         | Gestão de equipe e configurações                 | Implementar gestão de membros, filas, horários, retenção e auditoria com as permissões de cada papel.                                                              |

## Critérios dos indicadores disponíveis

- Conversas recebidas contam contatos distintos por sessão com entrada registrada no período.
- Conversas respondidas têm um envio posterior à primeira entrada daquele contato na sessão, dentro do período. O tempo médio usa somente as conversas com resposta.
- Assumidas conta contatos cuja última atribuição registrada está no período. Em espera mostra o estado atual no CRM.
- Tokens gastos é o consumo do produto. Cada rodada de resposta automática aceita para envio registra um token, inclusive quando a resposta tem várias partes. A contagem começa com a ativação do contador.
- O relatório considera as sessões do login na empresa selecionada. Os períodos seguem o calendário do navegador.
