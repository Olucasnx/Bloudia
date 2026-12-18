# Bloudia Model Registry — v1

## Propósito e limites atuais

O registry separa identidade de modelo da implementação de cada provedor. A lista canônica consumida pelo adapter está em `supabase/functions/_shared/bloudia-model-registry.js`; a migration `20261218120000_bloudia_model_registry.sql` cria o catálogo relacional em PostgreSQL. O adapter usa esses mesmos registros para escolher endpoints e IDs upstream, reduzindo divergência entre código e catálogo.

O estado `registered` significa **há integração no código**. Não significa que a credencial está cadastrada, o endpoint upstream está saudável, existe licença verificada para qualquer uso ou que o modelo passou por avaliação da Bloudia. Context window, limites, licenças e métricas permanecem nulos/não publicados até serem verificados. A migration registra apenas referências externas, sem copiar pesos.

## Integrações registradas no código

| ID interno do modelo | Categoria | Provedor | ID upstream | Estado | Capacidades implementadas |
|---|---|---|---|---|---|
| `nvidia/nemotron-3-ultra-550b-a55b` | Bloudia Connect | NVIDIA NIM | `nvidia/nemotron-3-ultra-550b-a55b` | registered | Chat Completions, streaming |
| `groq/llama-3.3-70b-versatile` | Bloudia Connect | Groq | `llama-3.3-70b-versatile` | registered | Chat Completions, streaming |
| `gemini/gemini-3.5-flash-lite` | Bloudia Connect | Google Gemini | `gemini-3.5-flash-lite` | registered | Chat Completions, streaming |

Esses nomes correspondem ao adapter existente em `bloudia-provider-chat`. Não são modelos próprios da Bloudia. A lista é um snapshot do código, não uma checagem de disponibilidade upstream.

## IDs públicos da API v1

A API v1 publica somente o alias estável `bloudia`. O gateway escolhe um provedor internamente e normaliza a resposta. Os IDs internos de upstream não são anunciados como modelos selecionáveis pelo endpoint público. Não há registro `Bloudia Native` ou `Bloudia Adapted`: nenhum checkpoint treinado/adaptado pela Bloudia foi encontrado nesta auditoria.

O endpoint atual `GET /v1/models` segue o subconjunto OpenAI descrito em `BLOUDIA_API_V1.md`; ele não deve ser confundido com uma API administrativa do catálogo completo.

## Banco de dados

A migration cria `bloudia_model_providers`, `bloudia_models`, `bloudia_model_versions` e `bloudia_model_capabilities`. Metadados são separados dos arquivos de pesos por `artifact_uri` e hash opcional. RLS fica habilitado e os papéis `anon` e `authenticated` não recebem acesso direto; o backend com `service_role` é o único acesso previsto nesta fase.

**Estado neste branch:** migration criada e testada estaticamente; ainda não aplicada ao projeto Supabase. Aplicação e publicação exigem revisão e execução autorizada. Não há operação de escrita pública para editar o registry.

A migration seguinte, `20261218130000_bloudia_mlops_metadata.sql`, prepara metadados versionados para datasets, benchmark runs/resultados, training runs, avaliações, deployments e eventos de evolução. Guarda hashes/URIs, nunca dataset bruto ou pesos em PostgreSQL. Triggers bloqueiam promoção para `stable` sem benchmark concluído e avaliação aprovada com gate positivo. São tabelas de fundação: não existem ainda APIs/admin UI/worker para executar esses fluxos nem identity/role de revisores autorizados; o status estático não equivale a um sistema MLOps operacional.

## Adicionar modelo

1. Verificar licença, checkpoint exato, limite de uso e política de retenção do provedor.
2. Implementar e testar um adapter com timeout, cancelamento, erros sanitizados e confirmação de capacidades.
3. Adicionar o registro ao módulo compartilhado e migration idempotente correspondente.
4. Adicionar testes de contrato/roteamento, registrar capacidades com evidência e executar benchmark versionado.
5. Não marcar como `available` até credenciais, health check e smoke test reais passarem.
6. Só incluir no catálogo público se o contrato da API oferecer seleção explícita e isso estiver implementado/documentado.

Nunca adicionar uma família Bloudia Native/Adapted antes de existir um checkpoint real, licença/proveniência documentada, avaliação reproduzível e endpoint de inferência operacional.
