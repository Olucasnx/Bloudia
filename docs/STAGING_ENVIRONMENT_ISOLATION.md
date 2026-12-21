# Staging e Production — isolamento de ambientes

## Projetos Supabase

- Produção: projeto `Bloudia`, ref `xzvuihlchawfpskumukw`.
- Staging: projeto `Bloudia Staging`, ref `dvfuyxgvjfnxvfdhvtrh`, região `sa-east-1`.
- Staging foi confirmado como `ACTIVE_HEALTHY`.
- As URLs e publishable keys públicas de cada ambiente estão centralizadas em `services/supabaseConfig.js`.
- Nenhum dado de usuário de produção foi copiado para Staging.

## Isolamento no código

- Produção continua sendo o padrão quando não há seleção explícita.
- Staging pode ser selecionado com `?supabase_env=staging`; a escolha fica guardada apenas na sessão da aba para sobreviver ao retorno OAuth.
- Para voltar explicitamente à produção, use `?supabase_env=production`.
- Valores desconhecidos são rejeitados; não há fallback silencioso.
- As sessões de autenticação de Production e Staging usam chaves de armazenamento distintas.
- A interface exibe o aviso `AMBIENTE DE TESTES · STAGING` quando o projeto Staging está ativo.
- O cliente de IA envia o ambiente escolhido em `X-Bloudia-Supabase-Environment`.
- A rota Vercel `/api/agent` escolhe URL e publishable key pelo ambiente informado. Chamadas marcadas como Staging são encaminhadas somente ao projeto Staging; valores inválidos são rejeitados. Production continua sendo o padrão.

## Banco de dados Staging

A consulta direta ao histórico de migrations e ao catálogo PostgreSQL confirmou:

- **32 migrations** registradas no projeto Staging.
- **28 tabelas** `public.bloudia_*`.
- **22 funções SQL** `public.bloudia_*`.
- **28 tabelas com RLS habilitado**.
- Nenhuma das 28 tabelas concede privilégios de SELECT/INSERT/UPDATE/DELETE diretamente a `anon` ou `authenticated`; o acesso às tabelas é feito por operações server-side autorizadas.
- Bucket `avatars` presente.
- As migrations `20261221025909` (`route_kimi_via_nvidia`) e `20261221030015` (`kimi_nvidia_secret_metadata`) estão registradas no histórico remoto.

As migrations foram aplicadas somente ao Staging. O projeto de produção `xzvuihlchawfpskumukw` não foi alvo das consultas de escrita desta etapa.

## Edge Functions Staging

As 10 funções abaixo foram listadas como `ACTIVE`:

- `bloudia-agent`
- `bloudia-ai`
- `bloudia-ai-proxy`
- `bloudia-api-keys`
- `bloudia-api-v1`
- `bloudia-integrations`
- `bloudia-model-registry`
- `bloudia-oauth-callback`
- `bloudia-provider-chat`
- `bloudia-speech`

A função `bloudia-provider-chat` está na **versão 20**, com `verify_jwt=true`. O bundle usa o provedor Kimi com endpoint NVIDIA NIM, modelo upstream `moonshotai/kimi-k3.1-pro` e nome de secret `KIMI_API_KEY`. A API disponível não permite inspecionar a presença ou o valor de secrets; o usuário informou que cadastrou `KIMI_API_KEY` no Staging. Nenhum valor secreto foi lido ou incluído no repositório.

## Configurações que ainda faltam no Staging

As credenciais externas não foram copiadas de Production nem expostas. Para habilitar todos os recursos, ainda é necessário confirmar/cadastrar no projeto Staging, conforme os recursos que serão testados:

- Provedores de IA: `GROQ_API_KEY`, `GEMINI_API_KEY`, `KIMI_API_KEY` e `CLAUDE_API_KEY`. A presença de cada secret não pode ser confirmada pela API disponível.
- Google OAuth: `GOOGLE_OAUTH_CLIENT_ID` e `GOOGLE_OAUTH_CLIENT_SECRET`.
- GitHub App: `GITHUB_APP_SLUG`, `GITHUB_APP_ID` e `GITHUB_APP_PRIVATE_KEY`.
- Administração do Registry: `BLOUDIA_MODEL_REGISTRY_ADMIN_USER_IDS` com os UUIDs autorizados especificamente no Staging.

As variáveis internas `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` são fornecidas pelo runtime Supabase; nunca devem ser adicionadas ao código do navegador. A service role key não foi colocada no cliente.

Também é necessário configurar os provedores de Auth e os URLs de redirect permitidos no painel de Staging antes de testar login Google/OAuth. As credenciais OAuth de produção não foram reutilizadas.

## Validação e limitações

- O projeto Staging está `ACTIVE_HEALTHY`; as 32 migrations, 28 tabelas, 22 funções e o bucket `avatars` foram confirmados.
- As 10 Edge Functions estão `ACTIVE`; `bloudia-provider-chat` está na versão 20.
- A auditoria de permissões encontrou apenas uma função `SECURITY DEFINER` executável por `authenticated`: `bloudia_get_own_daily_chat_quota_status()`. Isso é intencional: a função não recebe ID de usuário do cliente, deriva o usuário de `auth.uid()`, usa `search_path` vazio e delega a função interna cuja execução é restrita a `service_role`. O alerta genérico do linter foi mantido documentado, sem enfraquecer o controle de acesso.
- As 28 tabelas com RLS não possuem políticas de acesso direto e não concedem DML a `anon` ou `authenticated`; isso é intencional para as tabelas internas, operadas pelo backend.
- O workflow `Bloudia Core tests` está bloqueado antes de iniciar o runner. A anotação visível no run #249 informa: `The job was not started because recent account payments have failed or your spending limit needs to be increased`. Portanto, a falha atual é de faturamento/limite de gastos do GitHub Actions, não uma falha comprovada dos testes ou do código. O run #248 também falhou antes de disponibilizar etapas/logs. A alteração anterior que adicionou `npm ci` permanece válida, mas ainda não pôde ser validada em CI.
- A integração GitHub/Vercel criou automaticamente um Preview para o commit `4ee70cc1b0c1b85d81e392bac8cf08032e0c1966`. O deployment está `READY`; a página inicial respondeu HTTP 200 e uma chamada GET sem autenticação a `/api/agent` respondeu HTTP 401 `AUTH_REQUIRED`, confirmando que a rota está ativa e exige sessão. Isso não substitui smoke tests autenticados.
- O deployment de Production consultado continua associado à branch `main`, commit `01669c3195f4b64310083686406bebba48ab39f0`; o Preview desta branch não foi promovido para Production.
- Ainda faltam smoke tests autenticados de login, REST, Storage, chat com Kimi/Claude e API v1 com uma API key real. Nenhum tráfego real de inferência foi provocado nesta validação.

## Segurança e decisão

**Staging provisionado e isolado; validação funcional parcial. CI bloqueado por faturamento do GitHub Actions, aguardando revisão pelo titular da conta.**

- Nenhuma migration, SQL de escrita, publicação de Edge Function ou alteração de secrets foi executada no projeto de produção.
- Nenhum merge ou promoção para Production foi executado.
- O PR deve permanecer em draft até corrigir/explicar a falha do CI e concluir smoke tests autenticados e a configuração de Auth/credenciais necessárias.
