# Registro de implantação — observabilidade dos hooks (2026-12-02)

Implantação da atualização de observabilidade dos hooks no backend ativo do Skip Cloud,
a partir do conteúdo aprovado do repositório (Preview v0.0.75, commit ac5023f, merge 829dfca).
Nenhum arquivo de hook foi alterado ou duplicado nesta rodada: o deploy enviou o conteúdo
do working tree exatamente como está.

## Hooks implantados (inventário de hooks efetivos)

| Hook                   | Gatilho/Ruta                                                                     | Status                     |
| ---------------------- | -------------------------------------------------------------------------------- | -------------------------- |
| `webhook_evolution`    | POST /backend/v1/webhook/evolution                                               | ativo (preview e produção) |
| `on_message_create_ai` | onRecordAfterCreateSuccess em `whatsapp_messages` + POST /backend/v1/ai/simulate | ativo (preview e produção) |

Inventário completo (12 hooks, sem duplicação): connection_monitor,
contact_human_attention, crm_cron, instance_create, instance_ensure,
instance_logout, instance_qr, integration_status, message_send,
on_message_create_ai, on_message_create_status, webhook_evolution.

## Limitação registrada

O inventário de hooks efetivos do Skip Cloud **não expõe hash/revisão do conteúdo
implantado**. A verificação de conteúdo foi feita com a evidência disponível:

- `deploy_backend` retornou sucesso (mecanismo suportado de implantação de hooks);
- ambos os hooks constam no inventário efetivo (preview e produção) com as rotas/gatilhos esperados;
- os arquivos `webhook_evolution.js` e `on_message_create_ai.js` foram conferidos
  integralmente no working tree antes do deploy (conteúdo do commit ac5023f).

## Logs (somente leitura) — streams requests e hooks

- **POST vazio 401 confirmado**: `POST /backend/v1/webhook/evolution` em
  2026-12-02 15:35:50.673Z (12:35:50 horário de Brasília), status 401, execTime ~0,39 s.
- Stream requests: predominância de `info` (200 em queries de coleções, 204 nos crons);
  `error` nos dois 400 pré-existentes de filtros (`human_assumed_at > ...` às
  14:44:15.805Z e `human_assumed_by != ''` às 14:44:07.804Z) e em 404 de `/api/realtime`.
- Stream hooks: apenas `warn` periódicos de "WhatsApp connection health"
  (stale=2 connecting=1 disconnected=1) a cada ~15 min; nenhum erro de hook na janela visível.
- **request_id**: as entradas de erro do stream requests trazem apenas a mensagem
  genérica "Something went wrong while processing your request." — o campo
  `request_id` estruturado não aparece nos logs de acesso. Nenhum erro de hook
  ocorreu na janela visível, então o `warn` estruturado com `request_id` do 401
  não pôde ser confirmado na amostra; observar em ocorrência futura.

## Restrições respeitadas

Nenhuma alteração em sessões, contatos, banco, migrações, segredos, domínio,
interface ou frontend; frontend não publicado; nenhuma requisição enviada ao
webhook, WhatsApp, Evolution ou OpenAI durante a verificação.
