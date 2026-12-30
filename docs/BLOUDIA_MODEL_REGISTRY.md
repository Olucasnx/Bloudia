# Bloudia Model Registry — v1

## Propósito e limites atuais

O registry separa identidade de modelo da implementação de cada provedor. A lista canônica consumida pelos adapters está em `supabase/functions/_shared/bloudia-model-registry.js`; migrations versionadas mantêm metadados, estados e evidências no PostgreSQL. Credenciais permanecem em secrets de runtime; checkpoints e datasets não são copiados para o banco.

`registered` significa que existe uma integração correspondente no código. Não prova que a credencial está configurada, que o upstream está saudável, que a licença foi aprovada ou que o modelo passou por avaliação da Bloudia. As seeds iniciais não marcam nenhum provedor como disponível.

## Integrações registradas no código

| ID interno do modelo | Categoria | Provedor | ID upstream | Estado seed | Capacidades implementadas |
|---|---|---|---|---|---|
| `nvidia/nemotron-3-ultra-550b-a55b` | Bloudia Connect | NVIDIA NIM | `nvidia/nemotron-3-ultra-550b-a55b` | registered | Chat Completions, streaming |
| `groq/llama-3.3-70b-versatile` | Bloudia Connect | Groq | `llama-3.3-70b-versatile` | registered | Chat Completions, streaming |
| `gemini/gemini-3.5-flash-lite` | Bloudia Connect | Google Gemini | `gemini-3.5-flash-lite` | registered | Chat Completions, streaming |
| `anthropic/claude-sonnet-4-5` | Bloudia Connect | Anthropic Claude | `claude-sonnet-4-5` | registered | Messages API, streaming |

Esses nomes correspondem a adapters existentes; não são modelos próprios da Bloudia. A lista de código não é checagem de disponibilidade upstream.

O adapter Claude lê `CLAUDE_API_KEY` exclusivamente por `Deno.env`, envia-a no header Anthropic `x-api-key` e normaliza a Messages API/stream para o gateway. Antes de reservar tokens na tabela de uso, a Edge Function chama `POST /v1/messages/count_tokens` usando o mesmo model ID e mensagens; nunca confia em estimativas fornecidas pelo cliente e falha fechado se a contagem ou a política de cota estiver indisponível. `CLAUDE_MODEL_ID` e `CLAUDE_MODEL_NAME` são configuráveis apenas no runtime server-side e não mudam o ID interno estável do catálogo. `CLAUDE_API_ENABLED=true`, a chave e uma política aprovada habilitam o provider somente no projeto isolado onde foram configurados. O estado `registered` não valida a chave nem a conta Anthropic. Mantenha esses valores apenas em Supabase Edge Function Secrets — não na Vercel, em `.env`, no browser ou no Registry.

## Catálogo público e administração

`GET /v1/models` da API v1 e `GET /functions/v1/bloudia-model-registry/models` expõem apenas o alias estável `bloudia`; não revelam IDs upstream, provedores, endpoints ou credenciais. A listagem só mostra esse alias quando ao menos um modelo de chat tem estado `available`, o secret correspondente está configurado e há verificação operacional (`provider_smoke_test` ou `deployment_health`) `passed` nos últimos 30 dias. Falha ou indisponibilidade de consulta ao catálogo fecha a descoberta (lista vazia). Os endpoints públicos de detalhes/capacidades também dependem desse gate.

A função Edge `bloudia-model-registry` oferece rotas administrativas autenticadas para providers/modelos, versões, capacidades, histórico e verificações. Todas exigem token de sessão Supabase válido e usuário listado em `BLOUDIA_MODEL_REGISTRY_ADMIN_USER_IDS` (UUIDs separados por vírgula ou espaço). A função usa service role internamente; tabelas não ficam acessíveis diretamente aos papéis `anon` e `authenticated`. Configure `SUPABASE_URL`, uma chave pública (`SUPABASE_ANON_KEY` ou `SUPABASE_PUBLISHABLE_KEY`), `SUPABASE_SERVICE_ROLE_KEY` e a allowlist antes de qualquer publicação.

Rotas administrativas principais:

- `GET /admin/providers`, `GET /admin/models` e `GET /admin/models/{id}`;
- `GET /admin/models/{id}/versions`, `/capabilities`, `/history` e `/verifications`;
- `POST /admin/models` (novos registros começam obrigatoriamente `registered`);
- `PATCH /admin/models/{id}` (metadados permitidos ou alteração isolada de status);
- `POST /admin/models/{id}/verifications` (método, resultado e referência HTTPS de evidência).

As mudanças passam por RPCs restritas a `service_role`; o histórico guarda ator e snapshots. O RPC bloqueia `available` sem verificação operacional (`provider_smoke_test` ou `deployment_health`) `passed` recente e, para modelos `native`/`adapted`, também exige checkpoint/deployment `stable`. A evidência é fornecida pelo administrador: a função não executa um smoke test no upstream nem valida automaticamente o conteúdo da URL. A presença de uma credencial tampouco prova que ela funciona. Portanto não inserir status/verificações como fato sem teste e evidência reais.

`verify_jwt = false` na configuração da Edge Function permite que ela faça a autenticação customizada acima via Supabase Auth; isso não torna rotas administrativas públicas. Os testes de contrato usam stubs de Auth/PostgREST e não substituem validação HTTP/Deno nem teste em projeto Supabase.

## Banco de dados e estado de implantação

- `20261218120000_bloudia_model_registry.sql`: providers, modelos, versões, capacidades e seeds apenas `registered`.
- `20261218130000_bloudia_mlops_metadata.sql`: metadados de datasets, benchmark runs/resultados, training runs, avaliações, deployments e eventos de evolução.
- `20261218140000_bloudia_model_registry_operations.sql`: verificações, histórico e RPCs administrativos/gates.
- `20261218160000_bloudia_claude_provider_registry.sql`: registro Claude apenas `registered`; pendente e não aplicado.

RLS está habilitado; papéis de browser não recebem acesso direto. As migrations foram exercitadas em PostgreSQL descartável via PGlite, não aplicadas a projeto Supabase remoto. A validação PGlite com roles/schema `auth` simulados não comprova compatibilidade integral com o Supabase real. Nenhuma publicação ou migration remota foi feita.

## Próximos passos para disponibilidade real

1. Revisar as migrations contra um ambiente Supabase de staging descartável e obter aprovação antes de aplicar.
2. Configurar secrets e allowlist em ambiente autorizado; não compartilhar credenciais nos registros.
3. Executar smoke test real do adapter/upstream, avaliar licenças, registrar URL de evidência verificável e resultado/ator.
4. Só então mudar o modelo para `available` e observar se o catálogo público o anuncia; monitorar e renovar a verificação antes de 30 dias.
5. Manter benchmarking e avaliação separados: essa função não executa benchmarks e a verificação operacional não é resultado de benchmark.

Nenhum checkpoint treinado/adaptado pela Bloudia foi encontrado ou registrado como artefato. Não anunciar famílias `Bloudia Native`/`Adapted` sem artefato real, licença/proveniência, avaliação reproduzível e endpoint operacional.
