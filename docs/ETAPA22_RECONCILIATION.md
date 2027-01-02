# Etapa 22 — Consolidação candidata e reconciliação

**Estado:** consolidação local candidata; não é aprovação de publicação.
**Repositório / PR:** `Olucasnx/Bloudia`, PR #12 (aberto/draft), branch `arena/459f551b-bloudia`.
**HEAD de referência:** `f5f370a97da0a2e497e605640ebd9e0dce3b8d2c` (HEAD local e do PR confirmados).
**Limites respeitados:** sem commit/push/merge, workflow remoto, deploy/promoção, migration remota, alteração remota de secrets/variáveis ou chamadas reais/pagas a Arena AI/Anthropic.

## Composição escolhida

A composição candidata usa o HEAD do PR como base, mantém as alterações locais depois de revisão — sem substituição automática do PR — e integra os módulos locais relacionados como conjuntos:

- **API/gateway:** gateway `bloudia-api-v1`, API keys, model registry, provider-chat, RPCs e migrations correspondentes; contratos de chat, catálogo, autenticação, rate limit e telemetria são verificados por testes simulados.
- **Ambientes Supabase:** bootstrap do navegador obtém `/api/runtime-config` server-side sem cache; a URL/ref/host/ambiente são validados antes de importar `app.js`. As chaves entregues ao navegador são apenas publishable/anon; service-role e chaves de provedores permanecem server-side.
- **Build:** estratégia candidata única `npm run build` → `vercel-output/`, configuração local em `vercel.json`; publicação estática por geração isolada e troca atômica. A saída contém 37 arquivos e não contém configuração runtime Supabase. O build local não valida a plataforma Vercel.
- **Frontend/PWA:** bootstrap adicionado ao HTML e service worker atualizado para incluir os módulos de ambiente e ignorar endpoints de API/configuração runtime.
- **Arena:** adaptador usa `https://api.arena.ai/v1`, com autenticação server-side, validação, cache de catálogo, timeout/cancelamento, tratamento de 429/`Retry-After`, normalização e SSE. As respostas usadas nos testes são simuladas; não houve chamada real.
- **Claude:** adaptador/metadados/quota permanecem fail-closed. O estimador confiável continua indisponível (`false`/`null`), a policy sem defaults é desabilitada, e Claude não é habilitado nem chamado.
- **Arquivos ZIP:** preservados sem alteração e fora do artefato estático. Backups dos caminhos presentes no workspace antes das edições estão em `evaluation/output/etapa22-original/` (diretório ignorado pelo Git).

## Correções e verificações adicionadas nesta etapa

- A migration `20261218160000_bloudia_claude_provider_registry.sql` deixa de sobrescrever o estado operacional (`status`) de um modelo Claude já existente quando reaplicada. Isso mantém a idempotência sem reabilitar um modelo desativado por operador.
- Novo teste PGlite cobre a migration de endpoint da API, incluindo aceite de `/v1/chat/completions` e `/v1/models`, rejeição de rotas não autorizadas e reaplicação.
- Novos testes PGlite cobrem reexecução das migrations do registry Claude e de quotas, preservação de estados `disabled`, policy inicial desabilitada, e grants das RPCs restritos a `service_role`.
- Novo teste de gateway confirma que falha HTTP ou indisponibilidade da telemetria não transforma uma leitura de catálogo ou uma geração SSE bem-sucedida em falha da operação principal.
- `.gitignore` agora ignora o lock durável criado pelo build em `.vercel-output.bloudia-build.lock`.

## Validação local

### Passou

- `npm test`: **450/450** testes passaram na composição atual; repetido também no snapshot isolado de candidato, **450/450**.
- `python3 -m unittest test_prepare_dataset` executado em `training/`: **5/5**.
- `node --check` em arquivos `.js`/`.mjs` de `api/`, `scripts/`, `services/` e `tests/`: passou.
- Parse sintático de `scripts/build-web-lock.py`: passou.
- `npm run build` no workspace: passou; saída com 37 arquivos, incluindo `index.html`, `app.js` e `services/supabaseBootstrap.js`, sem arquivo estático de runtime-config.
- Build do snapshot isolado de candidato para saída separada: passou; mesma verificação de 37 arquivos e ausência de runtime-config estática.
- PGlite: migrations 15–17 exercitadas em banco local isolado; sintaxe/reexecução, constraint de endpoints, estado desabilitado do Claude, grants e quotas foram cobertos. As migrations remotas não foram tocadas.
- Imports relativos: 125 arquivos de código/teste examinados; nenhum caminho local quebrado encontrado.
- `git diff --check` e verificações de whitespace dos dois novos arquivos: passaram.

### Recuperação das migrations (somente plano local)

- **15 — endpoint da API:** troca uma constraint de `endpoint`; recuperação consiste em recriar a constraint anterior que aceita apenas `/v1/chat/completions`. As operações de leitura não são interrompidas pela falha de telemetria, mas até a correção remota a gravação de `/v1/models` pode ser recusada.
- **16 — registry Claude:** registra provider/model/capabilities sem credenciais; não promove estado `disabled` em reaplicação. Reversão só deve remover as linhas inseridas por esta migration depois de confirmar que não há referências/alterações operacionais posteriores; não executar um `DELETE` genérico em ambiente compartilhado.
- **17 — quotas Claude:** cria tabelas/RPCs sem ativar policy e sem defaults de consumo. Não há rollback automático proposto: após qualquer uso, preservar reservas/auditoria; o gate de código permanece desligado. Uma eventual reversão exigirá snapshot e aprovação específica, pois remover tabelas elimina o accounting.
- Testes do adaptador Arena, gateway, streaming, cancelamento, Supabase/runtime config, service worker e quota são simulados; passaram dentro da suíte Node.

### Falhou e foi corrigido na forma de execução

- Uma primeira execução de `python3 -m unittest test_prepare_dataset` na raiz não encontrou `prepare_dataset` por causa do diretório de import. Reexecutado do diretório `training/`, com **5/5** passando.
- A primeira tentativa de build do snapshot isolado carregou por engano o lock gerado no workspace original, cujo registro apontava para outro diretório de saída; o runner falhou fechado sem publicar geração parcial. O lock foi incluído na regra de ignorados e um snapshot limpo, sem esse artefato, foi montado novamente. `npm run build` então passou tanto na raiz do workspace quanto no snapshot final isolado.

### Bloqueado / não executado

- `deno check`/verificação de tipos Deno: **bloqueado**, `deno` não está instalado neste workspace. Os módulos TypeScript usados pela suíte foram importados e exercitados em Node, o que não substitui a checagem Deno de tipos/runtime.
- Build/deployment real em Vercel, teste remoto de rotas, Preview Supabase independente, verificação das variáveis por ambiente e comparação de hashes das Edge Functions remotas: não executados nesta etapa.
- Nenhuma chamada real a Arena/Anthropic, nenhum workflow remoto e nenhum teste de produção.

## Diferenças do PR e pendências

As alterações locais preexistentes não foram descartadas. O PR permanece no HEAD confirmado; o workspace contém a composição candidata não commitada. Os arquivos de build/ambiente, adaptador Arena, helper Claude, documentação/testes novos e migrations 15–17 continuam fora do PR até revisão e decisão do proprietário. Os quatro ZIPs permanecem apenas como arquivos preservados, não como conteúdo de build.

Persistem bloqueios externos conhecidos: (1) o Preview Supabase independente ainda não foi comprovado; (2) a configuração remota Vercel observada usa `dist`/cópia manual e Node 26, divergindo da estratégia local `npm run build`/`vercel-output`; (3) compatibilidade do runner Python (`fcntl`/operação atômica) com o ambiente Vercel não foi demonstrada; (4) o Core CI do PR estava bloqueado por billing/spending limit antes do início do job; (5) migrations 15–17 seguem locais, sem aprovação para aplicação; (6) hash/código efetivamente implantado das Edge Functions e variáveis por ambiente não foram verificados.

**Decisão desta etapa:** composição local testada, porém **não aprovada para publicação** até resolução dos bloqueios de infraestrutura e execução do CI remoto autorizada.
