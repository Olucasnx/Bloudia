# Auditoria técnica da Bloudia — estado da branch

**Escopo:** checkout `arena/459f551b-bloudia`, código local e metadados remotos acessíveis nesta sessão. Esta é uma auditoria de engenharia incremental; não representa aprovação de produção.

## Arquitetura realmente encontrada

- Front-end é HTML/CSS/JavaScript ES modules, PWA estática e sem dependências runtime npm; `BloudiaApp` coordena o estado da sessão, chats e telas, com componentes em `components/` e serviços em `services/`.
- O bootstrap chama `GET /api/runtime-config`, valida somente configuração pública Supabase por ambiente e só então importa `app.js`.
- A função Vercel `api/agent.js` é um relay autenticado; a execução dos provedores ocorre nas Edge Functions Supabase. Não encontrei chave de provedor no código de cliente.
- Chat e configurações locais usam armazenamento do navegador. O Bloud tem componente `BlouPet`, estado local/versionado e caminho de sincronização Supabase; a conversa dedicada reutiliza o composer e a geração do aplicativo.
- Há 30 migrations SQL no checkout, além de Edge Functions para chat, Agent, proxy, voz, integrações, API v1, chaves e registry. Migrations locais não são prova de aplicação remota.
- O código de `Bloudia Core` contém seleção quality-first, proposta de fallback com aprovação e políticas de memória persistente com consentimento. Não há evidência neste checkout de pesos/modelo proprietário treinado: as respostas de produção dependem dos provedores integrados.

## Achados priorizados

### P0 — dependência remota, estado não confirmado

A consulta Supabase desta sessão retornou os projetos `Bloudia` e `Bloudia Staging` como `INACTIVE`; as chamadas de saúde responderam que não há serviços ativos. A listagem de migrations falhou por timeout. Separadamente, a listagem de Edge Functions ainda as marcou `ACTIVE`, portanto os metadados estão inconsistentes e não permitem concluir a disponibilidade efetiva. **Não restaurei projeto, alterei configuração, apliquei migration ou li secrets**: restauração pode ter custo e requer autorização. Até confirmar com o proprietário, login, sincronização de memória e modelos reais não podem ser considerados validados.

### P1 — bootstrap silencioso quando o módulo falha

Antes desta auditoria, a falha ao importar a aplicação após validar a configuração podia deixar uma tela vazia/unhandled rejection. Corrigi o bootstrap para mostrar uma mensagem acessível e um botão de recarga, sem revelar diagnóstico interno. O fluxo de configuração Supabase continua fail-closed.

### P1 — demonstração não equivale a inferência real

A demonstração executa `streamDemoChat` localmente com resposta declaradamente ilustrativa; não chama provedor, e Agente/Site seguem protegidos por autenticação. A seleção visual de modelos em demo é apenas prévia. O botão de demonstração agora encaminha para a conversa Bloud; isso não autentica nem habilita chamadas pagas.

### P1 — falta de validação E2E de navegador

A suíte automatizada cobre serviços e componentes com testes Node/mocks, mas não há navegador headless disponível no ambiente para validar cliques, layout calculado, console e rede em cada breakpoint. Não rodei credenciais ou tráfego pago de provedor. Testes de UI abaixo são evidência de unidade, não prova de browser real.

### P2 — cascata de CSS complexa

A interface tem folhas separadas, mas `styles/main.css` tem aproximadamente 247 KB e um scanner textual simples encontrou muitos seletores repetidos (ex.: `.suggestion-card` aparece 23 vezes). `freebuff.css`, `editorial-ui.css`, `landing-concept.css` e `blou.css` também acrescentam overrides. Isso eleva o risco de regressão visual; o scanner é aproximado e não substitui parser/computed styles. Não fiz uma reescrita global que pudesse apagar a identidade visual atual.

### P2 — limitações e dependências externas

- Availability de provedores depende de secrets e saúde remota, não verificadas por segurança/autorização nesta auditoria.
- A migration `20261224090000_blou_memory.sql` habilita sincronização RLS da memória do Bloud no código local; a execução remota não foi confirmada.
- O smoke de provedores exige credenciais explícitas e pode consumir quota; não foi executado.
- O controle de testes de browser e os acessos remotos de RLS foram classificados como pendentes, não aprovados por inferência a partir de mocks.

## Mudanças de engenharia nesta etapa

- `services/supabaseBootstrap.js`: exceção ao importar a aplicação agora mostra erro recuperável e recarga segura; detalhes internos não são mostrados.
- `tests/supabase-environment.test.js`: cobertura de import failure, mensagem sanitizada e ação de recarga.
- O fluxo de demonstração previamente ajustado em `app.js` foi coberto em `tests/blou-public-access.test.js`.

## Validação disponível

- Suíte Node completa após a alteração de bootstrap: **493 testes passaram**.
- Testes Python de preparação de dados: **5 passaram**.
- `node --check` em todos os arquivos JavaScript/MJS/CJS rastreados passou; `git diff --check` passou.
- Build estático concluiu após as mudanças finais. Não houve navegador E2E.
- O deploy de Preview `dpl_ApVZRTgk3D8BUHdeirX1jMDGsdXo` ficou `READY` para o commit `1bcd171` (URL: `https://bloudia-khylx1tnr-olucasnx.vercel.app`). O branch recebeu depois um commit apenas documental (`acfeefd`), então esse deploy não representa o SHA exato mais recente. Não houve publicação em produção.
- Não houve teste visual via navegador, login real, chamadas de modelo, migration, promoção, alteração de secrets ou operação destrutiva remota.

## Próximos gates

1. Resolver com o proprietário a situação `INACTIVE`/inconsistente dos projetos Supabase; obter aprovação antes de qualquer restauração com possível custo.
2. Confirmar ambiente Supabase isolado de Preview e resultado final do deploy sem ler segredos.
3. Só então executar um smoke test controlado de login/chat e, separadamente, de provedores autorizados.
4. Fazer revisão de browser (console, rede, desktop/mobile) quando houver ferramenta disponível; reduzir CSS duplicado por tela com regressões visuais, não por substituição em massa.

Nenhuma migration remota foi aplicada. Nenhum PR foi mergeado. O estado de produção não é inferido a partir do build local ou de um deploy de Preview ainda não confirmado.
