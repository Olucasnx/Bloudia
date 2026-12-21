# Staging e Production — isolamento de ambientes

## Projetos Supabase

- Produção: projeto `Bloudia`, ref `xzvuihlchawfpskumukw`.
- Staging: projeto `Bloudia Staging`, ref `dvfuyxgvjfnxvfdhvtrh`, região `sa-east-1`.
- Staging foi confirmado como `ACTIVE_HEALTHY` antes das alterações.
- A Publishable key usada no cliente foi confirmada pelo Supabase como pertencente ao projeto Staging.
- Nenhum dado de usuário de produção foi copiado.

## Isolamento no código

- `services/supabaseConfig.js` centraliza URL e publishable key públicas de cada ambiente.
- Produção continua sendo o padrão quando não há seleção explícita.
- Staging pode ser selecionado com `?supabase_env=staging`; a escolha fica guardada apenas na sessão da aba para sobreviver ao retorno OAuth.
- Para voltar explicitamente à produção, use `?supabase_env=production`.
- Valores desconhecidos são rejeitados; não há fallback silencioso.
- As sessões de autenticação de Production e Staging usam chaves de armazenamento distintas.
- A interface exibe um aviso destacado de `AMBIENTE DE TESTES · STAGING` sempre que a sessão está conectada ao projeto Staging.
- O cliente de IA identifica o ambiente em um cabeçalho próprio.
- A rota Vercel `/api/agent` escolhe URL e publishable key pelo ambiente explícito informado pelo cliente. Chamadas marcadas como Staging são encaminhadas somente ao projeto Staging; valores inválidos são rejeitados. Production continua sendo o padrão.

## Banco de dados Staging

Foram aplicadas, em ordem, as 30 migrations versionadas do repositório no projeto `dvfuyxgvjfnxvfdhvtrh`. A consulta posterior confirmou:

- 30 entradas de migration registradas no histórico do projeto.
- 28 tabelas `public.bloudia_*` criadas.
- RLS habilitado nas 28 tabelas verificadas.
- 22 funções SQL `public.bloudia_*` criadas.
- Bucket `avatars` criado com as regras de acesso definidas pela migration.
- As tabelas de aplicação estão sem dados de usuários após a preparação.

As migrations foram aplicadas somente ao Staging. O projeto de produção `xzvuihlchawfpskumukw` não foi alvo de nenhuma chamada de migration ou SQL de escrita nesta etapa.

## Edge Functions Staging

As 10 funções abaixo foram publicadas no projeto Staging e confirmadas como `ACTIVE`. Após as integrações de Kimi e Claude, `bloudia-provider-chat` está `ACTIVE`, com `verify_jwt=true`. A versão 16 ainda contém o registro antigo da API oficial da Kimi; a branch de trabalho já corrige o roteamento para NVIDIA NIM, mas essa correção ainda precisa ser publicada no Staging:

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

As opções `verify_jwt` foram definidas conforme `supabase/config.toml`. As funções foram implantadas a partir dos arquivos da branch de trabalho, incluindo dependências compartilhadas necessárias.

## Configurações que ainda faltam no Staging

As credenciais externas não foram copiadas de Production nem expostas. Para ativar todos os recursos, ainda precisam ser cadastradas como Edge Function Secrets no projeto Staging, conforme os recursos que serão testados:

- Provedores de IA: `GROQ_API_KEY` (e variantes `GROQ_API_KEY_1` a `GROQ_API_KEY_10`, se utilizadas), `GEMINI_API_KEY`, `Kimi` (secret cadastrada com o nome Kimi, usada para autenticar na NVIDIA NIM somente para o modelo Kimi) e `CLAUDE_API_KEY`. Não há um provedor/modelo NVIDIA independente no catálogo.
- Google OAuth: `GOOGLE_OAUTH_CLIENT_ID` e `GOOGLE_OAUTH_CLIENT_SECRET`.
- GitHub App: `GITHUB_APP_SLUG`, `GITHUB_APP_ID` e `GITHUB_APP_PRIVATE_KEY`.
- Administração do Registry: `BLOUDIA_MODEL_REGISTRY_ADMIN_USER_IDS` com os UUIDs autorizados especificamente no Staging.

As variáveis internas `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` são fornecidas pelo runtime Supabase; nunca devem ser adicionadas ao código do navegador. A Secret key/service role não foi colocada no cliente.

Também é necessário configurar os provedores de Auth e os URLs de redirect permitidos no painel de Staging antes de testar login Google/OAuth. As credenciais OAuth de produção não foram reutilizadas.

## Validação e limitações

- A API do Supabase confirmou as migrations, tabelas, RLS, funções SQL, bucket e estado das Edge Functions.
- A publicação de uma função confirma o bundle implantado e o estado `ACTIVE`, mas não substitui smoke tests HTTP autenticados.
- O GitHub Actions está executando o workflow `Bloudia Core tests` no commit mais recente. Três execuções recentes terminaram com `failure`, mas a API de logs retornou `BlobNotFound` nas tentativas de leitura; a causa exata ainda não foi identificada. Não há evidência suficiente para atribuir a falha ao faturamento ou ao código.
- As migrations `add_kimi_provider_registry`, `add_claude_provider_registry`, `remove_nvidia_provider` e `rename_claude_provider` foram aplicadas somente ao Staging. O catálogo registra Kimi e Claude (com o nome de exibição `Claude`) e não registra NVIDIA como provedor/modelo independente. No banco, o registro Kimi ainda aponta para Moonshot; a migration `route_kimi_via_nvidia` da branch corrige o endpoint e o identificador upstream para NVIDIA NIM, mas ainda não foi aplicada ao Staging. Isso não comprova que as credenciais estejam configuradas nem que as APIs upstream estejam respondendo.
- A versão 16 da Edge Function `bloudia-provider-chat` está `ACTIVE`, mas seu bundle ainda usa o endpoint oficial Moonshot e não corresponde à correção Kimi-via-NVIDIA da branch. Após publicar a versão corrigida, ainda faltam smoke tests autenticados para comprovar a leitura da secret `Kimi` e de `CLAUDE_API_KEY` e respostas reais dos provedores.
- O app servido no domínio principal continua apontando para Production por padrão. A seleção Staging só estará disponível no app publicado depois que a mudança de código for integrada e implantada.
- Nenhum merge ou deploy da aplicação Vercel foi realizado.

## Segurança e decisão

**Staging provisionado em banco e Edge Functions; validação funcional ainda pendente.**

- Nenhuma migration, SQL de escrita, publicação de Edge Function ou alteração de secrets foi executada no projeto de produção.
- Nenhum deploy da aplicação Vercel, merge ou promoção foi executado.
- O PR deve permanecer em draft até executar os testes automatizados, cadastrar as secrets necessárias e concluir smoke tests de Auth, REST, Storage, IA e Registry no projeto Staging.
