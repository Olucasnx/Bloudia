# Auditoria técnica Bloudia — 2026-12-18

## Escopo e método

Leitura do checkout e do histórico Git local, inventário de repositórios/branches/PRs no GitHub, consulta somente leitura de status/migrations/funções/saúde do Supabase e de deployments/projeto da Vercel. Nenhuma migration foi aplicada, função publicada, secret lida, deployment criado ou tráfego de inferência provocado nesta auditoria.

## Repositórios e histórico

- Repositórios da conta com acesso: `Olucasnx/Bloudia` (privado) e `Olucasnx/GaragemTech` (descrição de jogo/website, sem indício de relação com a plataforma Bloudia). Não foi identificado outro repositório de modelos/treinamento.
- Repositório em trabalho: `Olucasnx/Bloudia`, branch `arena/459f551b-bloudia`, base informada pelo Arena `2e53564a977e727dd61929be5d90c12ac1a4014a`. Mantida a branch atual.
- O histórico contém a fundação da API (`474e034`), gerenciamento de chaves (`d630467`), OpenAPI (`86f7fa7`), melhorias de UX e exclusão (`29d28b1`) e gate de exclusão (`e383301`).
- PR #9, “Publicar Bloudia API v1 e gerenciamento de chaves”, foi fechado sem merge. Sua revisão registrou defeitos de autenticação/catálogo e inconsistências entre UI e contrato. A linha atual contém correções posteriores e PR #11 aparece como mergeado no GitHub. A CI associada ao PR #11 reportou falha antes de iniciar passos do job; o log remoto não foi recuperável nesta execução. O status do GitHub e o status de branch fornecido pelo Arena podem divergir.
- Quatro ZIPs não rastreados estão presentes no checkout; foram preservados sem leitura, alteração ou remoção.

## Arquitetura encontrada

- Aplicação web/PWA estática, servidor Vercel para `api/agent.js`, autenticação/banco/Edge Functions no Supabase.
- Edge Functions incluem chat de provedores, Agent, proxy, integrações OAuth, voz, API v1 e gerenciamento de chaves.
- A API v1 tem gateway compatível apenas com um subconjunto de Chat Completions OpenAI: alias `bloudia`, mensagens textuais `system/user/assistant`, `temperature`, limite de tokens, SSE e uso quando medido. Tool calling, multimodalidade, JSON Schema, logprobs e múltiplas escolhas não estão implementados no contrato público.
- API keys: 32 bytes aleatórios, prefixo identificável, SHA-256 armazenado (o segredo bruto aparece apenas na criação), owner-scoped management, revogação, exclusão permanente com endpoint de suporte, uso sem prompt/completion e rate limit atômico de janela de minuto. A API usa `service_role` apenas do lado server. Não houve teste de uma chave real contra tráfego de produção nesta auditoria.
- Core integra em código NVIDIA NIM (`nvidia/nemotron-3-ultra-550b-a55b`), Groq (`llama-3.3-70b-versatile`) e Gemini (`gemini-3.5-flash-lite`), com fallback sequencial. Presença e validade de credenciais são secretas e não foram consultadas; disponibilidade upstream não foi testada.
- O catálogo público v1 retorna apenas o alias `bloudia`, não um catálogo administrativo versionado. A migration adicionada nesta branch cria esse registro interno relacional, sem adicionar modelos próprios ou publicar IDs upstream.
- Não foram encontrados checkpoints, treinamento SFT/DPO/LoRA, famílias Bloudia Native/Adapted nem infraestrutura GPU no repositório. O benchmark atual é um script de comparação de provedores externos; há uma revisão exploratória anterior, 59/60 respostas concluídas, avaliada por um único revisor, explicitamente não cega e não oficial.

## Supabase e Vercel observados

- Projeto Supabase `Bloudia` (`xzvuihlchawfpskumukw`), região `sa-east-1`, estado informado `ACTIVE_HEALTHY`. Auth, DB, REST e Storage responderam saudáveis na consulta.
- Histórico remoto informa 23 migrations aplicadas, incluindo fundação API, rate limits e nullable token usage. Funções `bloudia-api-v1` e `bloudia-api-keys` constam ativas; verificação JWT está desligada somente para o gateway público e ligada para API keys/Core.
- Consulta a `information_schema` confirmou que não há tabelas de model registry ou benchmark com os nomes consultados no momento da auditoria. Isso justificou criar nomes `bloudia_*` isolados em vez de alterar possíveis tabelas existentes.
- Projeto Vercel `bloudia`, privado, com build estático e função `api/agent.js` limitada a 60s. O deployment preview mais recente para o HEAD auditado estava `READY`/`STAGED`. O deployment de produção listado é um commit anterior e está `READY`/`PROMOTED`; não foi criado deployment nesta tarefa.

## Testes e workflow

- Antes das alterações: `npm test` — 318 testes aprovados, 0 falhas.
- CI no GitHub para PR #11: check `core` falhou sem registrar runner nem steps. A leitura do log falhou por EOF no endpoint remoto; não é possível atribuir causa ao código com os dados disponíveis.
- Benchmark histórico não foi repetido: chamadas a providers podem gerar custo e dependem de credenciais/quotas. Nenhum resultado novo foi criado.

## Implementação iniciada neste branch

- Registry compartilhado em `supabase/functions/_shared/bloudia-model-registry.js`, reutilizado pelo adapter de provedor; contém apenas os três IDs que já estavam no código.
- Migrations `20261218120000_bloudia_model_registry.sql` (providers, models, versions, capabilities) e `20261218130000_bloudia_mlops_metadata.sql` (datasets, benchmark, training runs, avaliações, deployments e eventos de evolução). Guardam metadados/hashes/URIs, não pesos nem conteúdo bruto; incluem RLS/grants apenas para backend e triggers de promoção `stable` condicionada a benchmark concluído + aprovação explícita.
- Validador local de JSONL SFT/DPO e split determinístico por grupos, com metadados de direitos/proveniência, scan básico de PII/segredos e prevenção de leakage por prompt.
- Testes para registry, migrations e preparação de dados, mais documentação técnica do estado real.
- As migrations foram **apenas criadas e revisadas estaticamente**; não foram aplicadas no projeto Supabase. A auditoria inicial confirmou que as tabelas de registry/MLOps não existiam.

## Gaps prioritários

1. Rodar CI limpo em commit atual; diagnosticar a falha de job anterior quando houver logs acessíveis.
2. Aplicar a migration de registry somente após revisão/autorização, depois implementar leitura/gestão administrativa com controles de papel, disponibilidade e auditoria.
3. Exercitar API v1 e ciclo de API key em um ambiente de teste com provedores configurados; verificar ownership, SSE, cancelamento, rate limits e uso real sem imprimir segredo.
4. Resolver ações de disponibilidade/configuração e monitoramento operacional de API; hoje a configuração de provider é verificada em cada request, não há health/alerting versionado.
5. Definir dataset autorizado, modelo-base e hardware; implementar pipeline de preparação/treino, sem usar dados privados sem consentimento. Nenhum treinamento foi executado.
6. Evoluir benchmark para datasets versionados, avaliações cegas/humanas, métricas pareadas e gates de promoção; não publicar pontuações não reproduzidas.
7. Criar infraestrutura de serving GPU e armazenamento de pesos fora do Postgres. Não existe deployment de modelo próprio.

## Conclusão

A base de produto e integrações de API já existe; a API própria não equivale a um modelo próprio. Nesta etapa, foi iniciado o catálogo interno com metadados comprováveis e isolamento por RLS. A plataforma ainda não cumpre a missão integral: catálogo administrativo, benchmark robusto, treinamento, checkpoint próprio, evolução automatizada e serving GPU permanecem pendentes. A implantação pública ou alterações remotas não foram feitas.
