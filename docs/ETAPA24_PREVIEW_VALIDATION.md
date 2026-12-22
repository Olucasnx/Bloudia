# ETAPA 24 — Validação integrada em Preview | Bloudia

**Decisão final: NO-GO para a Etapa 25 neste momento.** A candidata mantém evidência local forte (incluindo 20 testes PGlite direcionados nesta etapa), mas inexiste projeto Supabase independente comprovado, o código implantado não pode ser comparado integralmente com as fontes, a configuração Vercel não corresponde à candidata, o Core CI permanece bloqueado por billing e não foi autorizada validação remota/Preview. Sem isolamento e sem evidência de integração real, a auditoria final não pode concluir com segurança.

Classificações usadas: **PASS** = evidência suficiente para o escopo indicado; **PARTIAL** = evidência local/parcial sem confirmar integração real; **BLOCKED** = depende de isolamento, autorização ou ação externa; **FAIL** = falha técnica reproduzível. Não foi classificado como FAIL nenhum componente local; há gates críticos BLOCKED.

## 1. Estado inicial — PASS

- Repositório: `Olucasnx/Bloudia`; origin confirmado como `https://github.com/Olucasnx/Bloudia.git`.
- Branch: `arena/459f551b-bloudia`.
- HEAD: `f5f370a97da0a2e497e605640ebd9e0dce3b8d2c`.
- PR #12: OPEN, draft, base `main`, head SHA igual ao HEAD local, estado de merge `UNSTABLE`.
- Workspace no início: 30 arquivos modificados + 34 não rastreados. A diferença em relação ao registro da Etapa 23 é o próprio relatório `docs/ETAPA23_INFRASTRUCTURE_CI.md`; nenhuma alteração de código posterior à Etapa 23 foi identificada. Nenhum arquivo existente foi sobrescrito nesta etapa.
- Backup `evaluation/output/etapa22-original/`: 61 arquivos.
- Os quatro ZIPs originais permanecem intactos; SHA-256 atual coincide com o registrado anteriormente:
  - `bloudia-arquivos-completos-alterados.zip`: `15fc4803c0cc6c230a211526902be5c95208ae966d44a71d220e4fa7f0b087c8`
  - `bloudia-freebuff-arquivos-completos.zip`: `cf49e4050963a05d8345572ca76ea4c0a8db8051c68437ec825c77992b8f07f7`
  - `bloudia-logo-refinement-complete.zip`: `317d32f80a76e1a106ac377833ddfbd9675adf9a94a554e7f49662f9cc838cc7`
  - `bloudia-estilo-3d-completo.zip`: `125c1f633bb7a9b5d417a44ada18b2a9c75818aca3d0d5932fde123542bdc7b2`

## 2. Candidata utilizada e integridade — PARTIAL

Referência mantida: `evaluation/output/etapa22-clean-candidate-final/`, com `docs/ETAPA22_RECONCILIATION.md` e `docs/ETAPA23_INFRASTRUCTURE_CI.md` consultados. O snapshot contém 240 arquivos; cada caminho também existe no workspace. 237 conteúdos coincidem byte a byte. As três diferenças são artefatos ignorados/gerados, não fontes de aplicação: `.vercel-output.bloudia-build.lock` e dois arquivos `.pyc` em `training/__pycache__/`. O lock dentro do snapshot tem 8192 bytes e não foi removido nem sobrescrito; artefatos/locks não devem ser incluídos no PR.

Conferência complementar: as 20 fontes em `supabase/functions/` e 29 migrations locais coincidem integralmente entre snapshot e workspace. Os arquivos de entrada das quatro Edge Functions também coincidem com seus pares no snapshot. A Etapa 22 registrou `npm test` 450/450, Python 5/5, build aprovado no workspace e no snapshot, e verificações PGlite das migrations candidatas. Não há manifesto criptográfico global do snapshot; portanto, esta é uma reconciliação por caminhos/hashes, e não uma assinatura de pacote.

## 3. Estado do Supabase Preview — BLOCKED

Consulta atual encontrou somente dois projetos acessíveis:

- Bloudia: `xzvuihlchawfpskumukw`, `ACTIVE_HEALTHY`, região `sa-east-1`.
- GaragemTech: `mdepiewjceqanxwpwdbj`, `INACTIVE`; não é staging e não foi utilizado.

O único branch listado em Bloudia continua sendo `pr-12-staging`: `project_ref` e `parent_project_ref` iguais a `xzvuihlchawfpskumukw`, `is_default=true`, associação Git `arena/459f551b-bloudia`, `FUNCTIONS_DEPLOYED`, preview status `ACTIVE_HEALTHY`. Ele não é um projeto independente. Auth, DB, REST e Storage do projeto principal estão saudáveis, mas saúde não demonstra isolamento.

Não há novo projeto com ref distinto, banco isolado ou secrets próprios comprovados. Nenhuma migration, query de escrita ou teste contra o projeto principal foi executado. A criação do ambiente requer aprovação específica para qualquer custo/uso de infraestrutura, um Supabase Organization Owner/Admin com capacidade de criar projeto e selecionar região/plano, credenciais próprias de banco geridas fora do chat e configuração de secrets independentes. Deve-se confirmar que Vercel Preview aponta apenas para esse ref distinto.

## 4. Migrations — PASS local / BLOCKED remoto

O histórico remoto permanece no projeto principal até `20261218140000`; as migrations locais 15–17 não constam no histórico remoto consultado. Não há projeto isolado em que avaliar o estado remoto, então nenhum arquivo foi aplicado remotamente.

Foram executados agora **20 testes locais**, em quatro arquivos direcionados (`bloudia-api-foundation`, `bloudia-model-registry`, `claude-usage-quota`, `local-migration-candidate`): **20 passaram, 0 falharam**. Cobriram o contrato de endpoint da migration 15 e reexecução segura; o registro Claude como metadados sem acesso direto do browser e sem reabilitar estado desativado; e a migration 17 com policy desligada, limites/reservas, concorrência, settlement, idempotência e reexecução. A leitura estática também confirmou constraints/validações, índices de janela e concorrência, RLS habilitada, revogação de papéis `public`/`anon`/`authenticated` e grants de RPCs/tabelas limitados a `service_role` onde aplicável.

A migration 16 registra provider/model/capabilities sem credenciais e sem declarar verificação externa concluída. A 17 define `enabled=false`, sem preços/defaults de quota, e recusa reserva quando a policy está desligada. Esses resultados são de PGlite/local e não provam o estado de qualquer banco remoto.

## 5. Configuração Vercel — BLOCKED

O projeto remoto `bloudia` continua divergente da candidata:

| Configuração | Projeto Vercel atual | Candidata local |
|---|---|---|
| Build Command | comando manual que copia arquivos para `dist` | `npm run build` |
| Output Directory | `dist` | `vercel-output/` |
| Framework Preset | `null` | sem preset explícito no `vercel.json` |
| Install Command | `true` | sem comando explícito no `vercel.json`; dependências descritas em `package.json` |
| Node Runtime | `26.x` | workflow usa Node 22; `vercel.json` não fixa versão Node |
| Root Directory | raiz/padrão | raiz do repositório |

A candidata já contém `api/runtime-config.js`, configuração de cache `no-store`, e build local `npm run build` → `vercel-output/`; o build isolado foi aprovado na Etapa 22. O runtime local configura Supabase por ambiente e mantém service-role no backend. Porém, não há build sob a configuração remota atual nem evidência de que Preview/Production usem ambientes Supabase diferentes. A correção desejada é alinhar Vercel ao `npm run build` e `vercel-output`, fixar uma versão Node compatível (validando-a no builder Vercel; Node 22 é a referência do CI) e revisar rotas server-side. Nenhuma configuração remota foi alterada.

Existe deployment Vercel `READY`/`STAGED` associado ao SHA `f5f370a97da0a2e497e605640ebd9e0dce3b8d2c`; o projeto também tem deployment de produção existente. São metadados de deployments já listados, não testes feitos nesta etapa nem prova de que o build/output da candidata foi usado. Não fiz requisições ao Preview, deploy ou promoção.

## 6. Paridade das Edge Functions — PARTIAL

As quatro funções-alvo continuam `ACTIVE`. Metadados remotos atuais e hash de bundle ESZIP:

| Função | Versão | `verify_jwt` | SHA-256 local (fonte) | SHA-256 remoto (bundle ESZIP) |
|---|---:|---:|---|---|
| `bloudia-api-v1` | 4 | `false` | `6ad4ec58915de5debe8ff8f91f24b6dd4033e668410bd28f72f000661e8c025c` | `59cd23a01e56515c4b24be36b2832d88da585f130f3c8a16302ae38e00b59e92` |
| `bloudia-api-keys` | 4 | `true` | `4fc45f7ac0d2f934bb2228658ada5214dd875a3e2d4475f4acf43d67a04468d9` | `2ecdf182b325f07fda0bcf00928f9f18bc102a9981e1767abdb3ce7bf421502c` |
| `bloudia-provider-chat` | 8 | `true` | `c2be8c4e7cc00e572e48955c169a934cbc78ac961bda0f47a3c13c9d7b4753d1` | `7ec4b56b7deb2e6ef5df0e55fbc86d2da5bdf4d89a258f95ddf01d889252301f` |
| `bloudia-model-registry` | 3 | `false` | `6abe82b9de9f1c0145410730bca32226f6ff92f3d1c730bfb8d044bce0e9bad7` | `ed554f86be7b1e007afdb094ca5da53d13e80deea3e88e8a01e8e413d8196880` |

A listagem retorna `body:null`; detalhes disponibilizam bundle compilado/source map grande, mas a resposta do conector é truncada. Os hashes locais das fontes de entrada e o hash remoto do bundle são objetos distintos, sem igualdade direta possível. Não há código remoto íntegro recuperado para comparar imports/dependências e fluxos ponta a ponta; portanto não se afirma paridade. A checagem local Deno dos quatro pontos de entrada passou na Etapa 23 e não foi repetida, pois as fontes não mudaram. Nenhuma Edge Function foi publicada/atualizada.

A revisão local e os testes cobrem autenticação/validação, API keys e ownership, assinatura HMAC do gateway, rate-limit/uso, contrato de registry, streaming SSE, cancelamento, erros e tolerância à falha de telemetria. Essa evidência não confirma o código que está em execução no Supabase remoto.

## 7. Testes integrados da API e Gateway — PARTIAL

Não houve execução contra Supabase real: falta ambiente separado e autorização para qualquer interação de teste remota. A linha de base Etapa 22 continua sendo a suíte Node com 450/450 aprovados, com integrações simuladas/mocks; seus testes cobrem gateway, API v1, API keys, streaming, validação e erro de telemetria sem derrubar geração bem-sucedida.

Não foram comprovados remotamente autenticação com usuários reais isolados, `/v1/models`, `/v1/chat/completions`, limites efetivos, comportamento de RPC, streaming/cancelamento da função implantada, segregação de dados entre usuários ou telemetria. Mocks não são tratados como integração real. Nenhuma chamada paga à Arena AI, Anthropic ou outro provedor foi feita.

## 8. Testes de Vercel Preview — BLOCKED

Nenhum teste controlado de aplicação, rota server-side, runtime config, Auth, API Gateway ou Service Worker foi executado contra Preview. A condição prévia de Preview Supabase independente não existe; a configuração Vercel diverge; e não há autorização específica para executar esse teste remoto. As verificações locais da Etapa 22 e o estado READY/STAGED do deployment existente não substituem um teste de Preview seguro.

O teste futuro deve verificar ref Supabase exclusivo de Preview, carregamento e cache `no-store` do runtime config, funcionamento das rotas, sessão Auth, APIs, Service Worker e ausência de service-role/credenciais no bundle do cliente, sem tocar Production.

## 9. GitHub Actions / Core CI — BLOCKED

Foi consultado novamente o run `50340860557` e check-run `155292740246` no SHA atual: estado `completed`, conclusão `failure`, job sem steps executados. A anotação atual informa que o job não iniciou porque pagamentos recentes falharam ou o spending limit precisa ser aumentado. Isso é bloqueio de billing, não falha técnica do teste.

Não iniciei workflow, rerun nem contorno. Ação necessária: proprietário/administrador de billing corrigir pagamento/limite; em seguida, obter autorização específica para executar `Bloudia Core tests` no SHA exato da candidata. Benchmark não foi iniciado e exigiria autorização adicional por fazer chamadas externas pagas.

## 10. Estado de Claude e Arena AI — PASS (política local)

O código local mantém `TRUSTED_CLAUDE_TOKEN_ESTIMATOR_AVAILABLE = false`; a função de estimativa confiável retorna `null` quando indisponível. As migrations locais mantêm a policy Claude desabilitada e fail-closed. Não houve chamada a Anthropic/Claude ou Arena AI real nem leitura/exposição de credenciais. A existência ou não de secrets não foi inferida; secret algum foi lido. A política operacional permanece: não habilitar Claude nesta etapa.

## 11. Testes executados e evidências — PASS local / PARTIAL integração

| Evidência | Resultado | Escopo |
|---|---|---|
| Etapa 22 `npm test` | 450/450 | suíte completa local, mocks quando aplicável; não repetida sem mudança de código |
| Etapa 22 testes Python | 5/5 | preparação de dataset; não repetidos |
| Etapa 22 build workspace e snapshot | aprovado | build local para saída candidata; não prova builder remoto |
| Etapa 23 `deno check` | 4 entradas aprovadas | local, mesmas fontes; não repetido |
| Etapa 24 PGlite direcionado | 20/20 | migrations 15–17, segurança, reexecução e quotas locais |
| Supabase saúde/metadados | Auth/DB/REST/Storage saudáveis | projeto principal, leitura somente; não representa Preview isolado |
| Checks Vercel/deployment | deployment READY/STAGED | estado/metadados, não smoke test da aplicação |
| Core CI | failure antes dos steps | billing/spending limit; nenhum teste remoto executado |

Nenhuma falha reproduzível de código apareceu nos testes locais executados nesta etapa. Os cenários remotos permanecem BLOCKED, não FAIL.

## 12. Bloqueios restantes — BLOCKED

1. Criar/identificar projeto Supabase Preview ativo com `project_ref` diferente do principal; garantir banco/dados/secrets próprios e sem dependência de produção.
2. Obter confirmação segura, sem valores, dos nomes/tipos/targets/escopos de variáveis por ambiente Vercel. A ferramenta disponível para listagem pode devolver campos `value` (ainda que cifrados); não foi chamada para respeitar a proibição de ler valores.
3. Alinhar a configuração remota Vercel à candidata e comprovar build real, rotas server-side, Node runtime e isolamento por ambiente.
4. Obter artefatos/fontes remotas Edge completos em formato comparável ou uma reconciliação autorizada; bundles truncados não provam paridade.
5. Resolver billing do GitHub e executar Core CI somente com autorização específica.
6. Executar testes integrados e smoke tests de Preview apenas após isolamento, configuração e autorização, sem promover ou publicar.
7. Aplicar migrations remotas somente com projeto isolado e autorização específica para refs, conteúdo e janela da operação.

## 13. Autorizações e permissões necessárias — BLOCKED

- **Supabase:** autorização explícita para provisionar eventual infraestrutura (incluindo plano/custo); permissão de Organization Owner/Admin para criar projeto separado; configurar credenciais e secrets próprios diretamente no painel seguro; aprovação separada para qualquer migration remota.
- **Vercel:** autorização explícita do proprietário para atualizar Build Command, Output Directory e Node Runtime; controle Owner/Admin do projeto para configuração; acesso do administrador a uma visualização sanitizada de metadados de env vars; autorização separada para smoke test remoto. Não ler valores.
- **GitHub:** administrador de billing para resolver o bloqueio; autorização explícita para disparar o workflow Core no SHA alvo.
- **Integrações:** nenhuma credencial ou chamada paga de provedor é necessária para os testes mockados. Arena AI real e Anthropic permanecem proibidos/desabilitados nesta etapa.

Não solicitar credenciais privadas no chat. Qualquer operação remota além das consultas de leitura e testes locais requer autorização específica antes de execução.

## 14. Decisão sobre a Etapa 25 — NO-GO

A Etapa 25 **não deve começar como auditoria final de aprovação**: a candidata não foi validada numa infraestrutura isolada e não existem evidências de integração real de Preview. Esta decisão decorre diretamente do critério de ausência de isolamento, não de uma falha de código local.

A Etapa 25 pode ser retomada após comprovar o projeto Supabase independente, corrigir/alinha a configuração Vercel com revisão segura de env metadata, obter evidência comparável das Edge Functions e concluir Core CI autorizado e os smoke tests controlados. Até lá, apenas planejamento e revisão local são seguros.

## 15. Limites de autorização e encerramento — PASS

Nesta etapa foram feitas consultas de leitura, reconciliação local e testes locais PGlite. Não houve commit, push, merge, deploy, promoção, migration remota, alteração de infraestrutura/configuração/secrets/variáveis, workflow remoto ou chamada real paga. Backups e ZIPs foram preservados; arquivos existentes não foram sobrescritos.

**Conclusão:** a validação local relevante passou, mas a integração real e o isolamento crítico permanecem BLOCKED. Resultado formal: **NO-GO para a Etapa 25 até resolver os gates acima**. O Bloudia não foi publicado.
