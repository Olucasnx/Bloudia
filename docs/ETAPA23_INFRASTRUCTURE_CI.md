# ETAPA 23 — Infraestrutura, isolamento e CI

**Conclusão:** investigação documentada; os gates de infraestrutura que impedem publicação seguem abertos. **Classificação geral: C — bloqueada para avanço operacional/publicação.** A validação local de tipos Deno e a reconciliação do snapshot foram concluídas nesta etapa.

**Repositório/PR:** `Olucasnx/Bloudia`, PR #12 (OPEN/draft, `UNSTABLE`), branch `arena/459f551b-bloudia`.
**HEAD conferido:** `f5f370a97da0a2e497e605640ebd9e0dce3b8d2c`.
**Referência candidata:** `evaluation/output/etapa22-clean-candidate-final/` e `docs/ETAPA22_RECONCILIATION.md`.
**Limites:** consultas remotas somente de leitura; sem deploy, workflow/rerun, promoção, migration remota, criação de infraestrutura, alteração remota de configuração/variáveis/secrets, chamadas reais a provedores pagos, commit ou push.

## Critério de classificação

- **A — confirmado/concluído:** evidência direta suficiente para o item, dentro do escopo local ou remoto de leitura.
- **B — parcial:** há evidência útil, mas existe uma lacuna relevante de comparação ou validação.
- **C — bloqueado/não atendido:** o gate permanece aberto ou não foi possível comprovar a condição necessária.

## 1. Estado inicial e preservação — A

Estado confirmado no início: HEAD acima; workspace com 30 arquivos modificados e 33 não rastreados; snapshot final da Etapa 22 presente; backup `evaluation/output/etapa22-original/` com 61 caminhos. PR #12 continua aberto/draft. Não houve commit, push, merge nem alteração dos arquivos anteriores nesta etapa.

Os quatro ZIPs originais mantiveram seus hashes SHA-256:

| Arquivo | SHA-256 |
|---|---|
| `bloudia-arquivos-completos-alterados.zip` | `15fc4803c0cc6c230a211526902be5c95208ae966d44a71d220e4fa7f0b087c8` |
| `bloudia-freebuff-arquivos-completos.zip` | `cf49e4050963a05d8345572ca76ea4c0a8db8051c68437ec825c77992b8f07f7` |
| `bloudia-logo-refinement-complete.zip` | `317d32f80a76e1a106ac377833ddfbd9675adf9a94a554e7f49662f9cc838cc7` |
| `bloudia-estilo-3d-completo.zip` | `125c1f633bb7a9b5d417a44ada18b2a9c75818aca3d0d5932fde123542bdc7b2` |

## 2. Reconciliação da candidata e do workspace — A

Comparada a árvore inteira de `supabase/functions/` (20 arquivos) e `supabase/migrations/` (29 arquivos) entre o workspace e o snapshot: mesmas contagens, caminhos e conteúdos. Também coincidem com o snapshot os hashes/conteúdos dos quatro arquivos de entrada Edge, `_shared/bloudia-model-registry.js`, `vercel.json` e os dois workflows Core conferidos.

Isso confirma que as fontes Edge e migrations locais que foram tipadas/revisadas abaixo são as mesmas da candidata de Etapa 22. **Não** significa que esses arquivos locais estejam no commit/PR, nem que correspondam ao código atualmente implantado. As alterações locais preexistentes foram preservadas; não houve integração automática ou descarte.

## 3. Supabase Preview e isolamento — C

O projeto Bloudia `xzvuihlchawfpskumukw` está `ACTIVE_HEALTHY`. O branch `pr-12-staging` associa-se à branch Git correta e está ativo, com `FUNCTIONS_DEPLOYED`, mas seu `project_ref` e `parent_project_ref` são ambos `xzvuihlchawfpskumukw` e aparece como branch default. É um branch lógico do mesmo projeto, **não** um projeto Supabase independente. Portanto, não comprova isolamento e não atende ao gate de Preview.

Os serviços consultados (Auth, DB, REST e Storage) estavam saudáveis. O outro projeto acessível, GaragemTech (`mdepiewjceqanxwpwdbj`), está inativo e não será usado como staging. Não foi criado projeto pago nem branch novo.

**Decisão:** não aplicar migrations ao branch `pr-12-staging`; não conectar Preview ao banco de produção. Requer projeto de Preview com `project_ref` distinto, dados/configuração isolados e aprovação/capacidade do proprietário antes de qualquer ação de criação ou conexão.

## 4. Migrations locais versus histórico remoto — B

O histórico remoto consultado alcança `20261218120000`, `20261218130000` e `20261218140000`. As migrations locais da Etapa 22, versões `20261218150000` a `20261218170000`, não aparecem no histórico consultado. Isso é compatível com estarem pendentes no projeto principal, mas não autoriza aplicá-las. O Preview lógico compartilha o projeto principal; não serve como ambiente seguro para testá-las.

Nenhuma migration remota foi executada. Antes de uma futura aplicação, é necessário provisionar e identificar um projeto isolado, revisar a diferença de histórico nesse projeto e aprovar plano de migração/rollback conforme `docs/ETAPA22_RECONCILIATION.md`.

## 5. Edge Functions locais e remotas — B

As quatro funções existem remotamente e estão ativas. Metadados observados:

| Função | Versão remota | `verify_jwt` remoto | SHA-256 do bundle ESZIP remoto | SHA-256 do arquivo de entrada local |
|---|---:|---:|---|---|
| `bloudia-api-v1` | 4 | `false` | `59cd23a01e56515c4b24be36b2832d88da585f130f3c8a16302ae38e00b59e92` | `6ad4ec58915de5debe8ff8f91f24b6dd4033e668410bd28f72f000661e8c025c` |
| `bloudia-api-keys` | 4 | `true` | `2ecdf182b325f07fda0bcf00928f9f18bc102a9981e1767abdb3ce7bf421502c` | `4fc45f7ac0d2f934bb2228658ada5214dd875a3e2d4475f4acf43d67a04468d9` |
| `bloudia-provider-chat` | 8 | `true` | `7ec4b56b7deb2e6ef5df0e55fbc86d2da5bdf4d89a258f95ddf01d889252301f` | `c2be8c4e7cc00e572e48955c169a934cbc78ac961bda0f47a3c13c9d7b4753d1` |
| `bloudia-model-registry` | 3 | `false` | `ed554f86be7b1e007afdb094ca5da53d13e80deea3e88e8a01e8e413d8196880` | `6abe82b9de9f1c0145410730bca32226f6ff92f3d1c730bfb8d044bce0e9bad7` |

Os hashes das colunas representam objetos diferentes: bundle ESZIP remoto versus arquivo-fonte local; não são comparáveis como prova de igualdade. A listagem retornou corpos nulos; a consulta de detalhe expôs bundles compilados ESZIP/source maps, mas a resposta ficou truncada pelo conector, sem conteúdo íntegro recuperável para comparação determinística de cada fonte e dependência. Assim, **não** se declara equivalência entre implantação e candidata. Não houve deploy nem alteração remota.

## 6. Disponibilidade e checagem Deno — A

Deno não estava instalado no PATH nem nos locais convencionais pesquisados. Para não alterar dependências do projeto, foi consultado o pacote binário oficial publicado no npm (`@deno/linux-x64-glibc` 2.9.9), obtido com `npm pack --ignore-scripts`, extraído para `/tmp` e executado sem instalar scripts. A versão identificada foi Deno 2.9.9 (TypeScript 6.0.3).

Executado no snapshot final, sem configuração de projeto nem downloads remotos:

```sh
deno check --no-config --no-remote \
  supabase/functions/bloudia-api-v1/index.ts \
  supabase/functions/bloudia-api-keys/index.ts \
  supabase/functions/bloudia-provider-chat/index.ts \
  supabase/functions/bloudia-model-registry/index.ts
```

**Resultado:** os quatro arquivos passaram na checagem. Esta verificação de tipos locais não valida permissões, variáveis, runtime remoto, compatibilidade de implantação ou comportamento de integrações externas. O tarball temporário foi removido após a extração; não foi adicionado arquivo/binário ao repositório.

## 7. Configuração Vercel versus candidata — C

A configuração remota observada para o projeto `bloudia` diverge da candidata:

| Item | Vercel remota | Candidata local (`vercel.json`) |
|---|---|---|
| Root Directory | raiz/padrão | raiz do repositório |
| Framework | `null` | sem preset explícito em `vercel.json` |
| Install Command | `true` | sem comando explícito em `vercel.json`; dependências descritas no `package.json` |
| Build Command | cópia manual para `dist` | `npm run build` |
| Output Directory | `dist` | `vercel-output` |
| Node | `26.x` | workflow Core usa Node 22; versão Node da implantação Vercel não é fixada em `vercel.json` |

O Preview READY associado ao SHA `f5f370a97da0a2e497e605640ebd9e0dce3b8d2c` prova que existe um deployment para esse SHA, mas não que o build da candidata (`npm run build` → `vercel-output/`) tenha sido executado. Checks Vercel SUCCESS não resolvem essa divergência. Nenhuma configuração remota foi alterada.

## 8. Variáveis Vercel e secrets — C

Não foram lidos valores de variáveis remotas nem secrets. A inspeção dos nomes/tipos/targets ficou pendente: a ferramenta de listagem disponível pode retornar os campos `value` (inclusive cifrados), e a restrição vigente proíbe ler valores, não apenas revelá-los. Não foi chamada uma API de leitura de valores nem foi tentada qualquer edição.

Para fechar este item com segurança, obter uma listagem comprovadamente redigida de valores que informe apenas nomes, targets, escopo de branch e presença/tipo, ou uma exportação sanitizada pelo administrador. Confirmar separadamente que Preview aponta apenas para Supabase isolado e que nenhuma service-role está exposta ao frontend. Não inferir configuração de secrets a partir de deployment READY.

## 9. GitHub Actions, run e check indicados — C

O run `50340860557` e check `155292740246`, associados ao SHA atual, terminaram em falha **antes de qualquer step**: bloqueio por pagamentos recentes/spending limit da conta. Portanto não houve execução de `npm test` ou validações Python/JavaScript pelo job remoto; o resultado é bloqueio de billing, não falha de teste do código.

Não foi feito rerun nem contorno. A resolução exige intervenção do proprietário/administrador de billing para corrigir pagamentos/limite e, depois, autorização explícita para executar o workflow remoto. O status do check atual não deve ser apresentado como validação da candidata local não commitada.

## 10. Workflows relevantes e execução futura — B

Workflows ativos examinados:

1. **Bloudia Core tests** (`.github/workflows/bloudia-core-tests.yml`): disparo em `pull_request` ou `workflow_dispatch`; checkout, Node 22, `npm test`, testes `unittest` de `training`, `py_compile` e `node --check` dos arquivos listados.
2. **Bloudia Core model benchmark** (`.github/workflows/bloudia-core-benchmark.yml`): disparo em push de uma branch específica (`chatgpt/benchmark-resilience-2026-12-16`) ou `workflow_dispatch`; chama Gemini/Groq reais usando secrets, com até 90 minutos, e publica artefatos de benchmark.

Nenhum workflow foi disparado nesta etapa. Depois do desbloqueio de billing e autorização, a sequência segura é executar primeiro somente **Core tests** no SHA candidato exato que esteja no PR; revisar o resultado integral. O benchmark é opcional, usa provedores externos pagos e exige autorização separada, secrets deliberadamente configurados e escopo/limite de custo aprovados. Não chamar Anthropic/Claude nem Arena AI real; Claude continua desabilitado/fail-closed.

## 11. Testes e alterações locais nesta etapa — A

Nenhum teste de regressão da Etapa 22 foi repetido: não houve mudança de código/configuração nesta etapa que justificasse repetição. A checagem Deno do item 6 foi executada por conta da lacuna de tipagem explicitada no relatório anterior. Não houve alteração de workspace necessária para registrar os resultados, exceto este relatório.

Builds locais, testes mocks, status de checks Vercel/Supabase e saúde dos serviços não são tratados como prova de integração remota ou de isolamento. `vercel-output/` continua ignorado; backups, ZIPs e artefatos de build não devem ser incluídos no PR.

## 12. Pendências, decisão e prontidão para Etapa 24 — C

**Gates obrigatórios ainda abertos:**

1. obter Preview Supabase realmente independente (`project_ref` diferente), sem usar GaragemTech ou Supabase de produção;
2. alinhar, por autorização própria, a configuração Vercel remota com a candidata e validar build/output/versão de Node sem promover publicação;
3. confirmar variáveis por ambiente através de metadados estritamente redigidos, sem leitura de valores, incluindo isolamento e ausência de service-role no cliente;
4. obter comparação íntegra e verificável entre fontes locais e Edge Functions implantadas, ou declarar formalmente o limite e agendar uma janela autorizada de reconciliação;
5. resolver o bloqueio de billing e obter autorização para executar Core CI no SHA da candidata;
6. decidir, após revisão, se e quando aplicar migrations 15–17 em ambiente isolado; não aplicá-las ao projeto principal nesta etapa.

**Prontidão:** Etapa 24 pode começar apenas em atividades de planejamento/revisão que não dependam de deploy ou de banco remoto. **NO-GO para integração remota, migrations, testes de Preview, deploy, promoção ou publicação** até os gates 1–5 estarem comprovados e aprovados. A resolução de billing, provisionamento de projeto, alteração Vercel/secrets e qualquer execução remota continuam sujeitos a autorização específica.

**Resultado final:** Etapa 23 concluiu a investigação documental e a checagem Deno local; não conseguiu resolver os bloqueios externos sem exceder os limites autorizados. A candidata segue local, não publicada e sem aprovação para release.
