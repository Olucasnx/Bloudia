# Revisão preliminar do benchmark Bloudia Core — 2026-12-16

## Escopo e limitações

- Execução analisada: [GitHub Actions #49847481302](https://github.com/Olucasnx/Bloudia/actions/runs/49847481302).
- Foram esperadas 60 respostas (10 casos × 2 modelos × 3 repetições); 59 foram concluídas. Houve uma falha Gemini HTTP 503 em `site-04`, repetição 3. O Gemini teve 29 respostas e o Groq 30.
- Modelo A = Gemini `gemini-3.5-flash-lite`; Modelo B = Groq `openai/gpt-oss-20b`.
- A avaliação de conteúdo abaixo é uma **revisão preliminar feita por um único avaliador (assistente)**, depois de os aliases terem sido mapeados aos provedores. Portanto, não é uma avaliação cega independente nem substitui revisão humana.
- As notas resumem as respostas disponíveis para cada caso (até três repetições), não representam uma nota independente para cada resposta.
- Os casos de Site avaliam especificações textuais, não a qualidade visual de HTML/CSS efetivamente renderizado. O benchmark também é pequeno (10 prompts) e em português.
- Não foi possível calcular custo: o artefato não contém tarifas de preço verificadas. Tokens são medidos, mas não bastam para inferir custo sem preço por modelo e modalidade.

## Métricas operacionais medidas

| Métrica | Gemini (Modelo A) | Groq (Modelo B) |
|---|---:|---:|
| Respostas concluídas | 29 | 30 |
| Latência média | 10.743 ms | 1.445 ms |
| Latência mediana | 8.632 ms | 1.460 ms |
| Tokens de saída médios | 1.026 | 1.100 |
| Tokens de entrada médios | 100 | 170 |
| Falhas observadas | 1 (HTTP 503) | 0 |

O Groq foi aproximadamente **7,4× mais rápido** na latência média desta execução. Isso é uma vantagem operacional real neste conjunto, mas não prova superioridade de qualidade.

### Latência por tarefa

| Tarefa | Gemini (n; média; mediana) | Groq (n; média; mediana) |
|---|---:|---:|
| Agent | 18; 10.564 ms; 7.639 ms | 18; 1.287 ms; 1.227 ms |
| Site | 11; 11.034 ms; 10.211 ms | 12; 1.682 ms; 1.610 ms |

## Rubrica preliminar de conteúdo

Escala 1–5: 1 = inutilizável/incorreto; 3 = atende parcialmente; 5 = correto, completo para o escopo e diretamente utilizável. A nota de adequação mede o quanto a resposta cumpriu o pedido e seus critérios.

| Caso | Gemini qualidade | Gemini adequação | Groq qualidade | Groq adequação |
|---|---:|---:|---:|---:|
| agent-01 — Web Storage | 4,0 | 4,0 | 4,0 | 4,0 |
| agent-02 — async/Promise | 4,0 | 4,5 | 4,5 | 4,5 |
| agent-03 — API REST | 4,5 | 4,5 | 4,3 | 4,5 |
| agent-04 — diagnóstico Salvar | 4,0 | 4,0 | 4,5 | 4,5 |
| agent-05 — Supabase Auth | 4,5 | 4,5 | 2,8 | 3,2 |
| agent-06 — política quality-first | 5,0 | 5,0 | 5,0 | 5,0 |
| site-01 — landing Faísca | 4,0 | 4,0 | 3,5 | 3,5 |
| site-02 — dashboard admin | 4,0 | 4,0 | 3,5 | 3,0 |
| site-03 — página SaaS | 4,5 | 4,5 | 4,0 | 4,0 |
| site-04 — botões e links | 4,5 | 4,5 | 3,5 | 3,5 |
| **Média preliminar** | **4,30** | **4,35** | **3,96** | **3,97** |

Essas médias são apenas uma síntese exploratória de julgamento qualitativo. Não devem ser tratadas como benchmark oficial nem alimentar automaticamente os pesos de produção.

## Evidências qualitativas relevantes

### Onde Gemini se destacou

- **Supabase Auth (agent-05):** separou melhor o cliente com chave pública, o uso administrativo da `service_role` em Edge Functions/backend e as políticas RLS. É o caso de maior diferença entre os modelos.
- **Site (site-03 e site-04):** trouxe explicações mais completas sobre a função de cada seção SaaS e abordou com maior precisão a interceptação de links por roteadores SPA e o isolamento entre construtor e página gerada.
- **Consistência de especificação:** em vários casos apresentou mais contexto e justificativas, embora isso aumente a latência.

### Onde Groq se destacou

- **Velocidade:** vantagem expressiva em Agent e Site nesta execução.
- **Diagnóstico (agent-04):** sequência clara, com verificação de evento, validação, requisição e resposta.
- **async/Promise (agent-02):** explicação correta e didática, com exemplo claro.

### Problemas encontrados nos dois modelos

- **Web Storage (agent-01):** ambos sugeriram cenários com tokens de autenticação em armazenamento acessível por JavaScript em algumas respostas. Para tokens de sessão, cookies `HttpOnly` e uma arquitetura de sessão adequada são preferíveis quando aplicável; não se deve armazenar segredos em Web Storage.
- **Diagnóstico (agent-04):** uma resposta Gemini sugeriu desativar validação nativa com `form.noValidate = true` como teste. Isso pode mascarar o defeito e não deve ser o primeiro passo de diagnóstico.
- **Links (site-04):** `target="_blank"` não é uma regra universal para todo link externo; o comportamento deve seguir o contrato de navegação do produto. A resposta Gemini também mostrou um exemplo de iframe com `allow-scripts allow-same-origin`, combinação que requer cuidado e não deve ser adotada como sandbox de segurança sem análise.
- **Especificações Site:** ainda há tendências a soluções genéricas (cards, carrosséis, depoimentos, dashboards convencionais) em vez de decisões visuais diferenciadas.

### Problemas específicos de Groq

- **Supabase Auth (agent-05):** recomenda um fluxo de backend com `service_role` para autenticação de usuário, sugere APIs antigas/incompatíveis em alguns trechos e mistura conceitos de cookies e variáveis públicas. Não é seguro copiar a implementação sem revisão.
- **Dashboard (site-02):** incluiu números concretos de usuários, retenção e receita sem deixar explícito que eram placeholders. Métricas ilustrativas precisam ser marcadas como dados fictícios.
- **API REST (agent-03):** uma repetição incluiu `DELETE /tasks` para excluir a coleção e associou resposta com corpo a status `204 No Content`, o que é contraditório. A API deveria definir claramente a semântica e o status.
- **Web Storage (agent-01):** também apresentou `localStorage`/ `sessionStorage` como opções para tokens em cenários sem ressalvas suficientes.

## Decisão de roteamento

**Manter os pesos provisórios atuais (Gemini 92; Groq 86) e a política `quality`.**

Motivos:
1. A revisão preliminar favorece Gemini em qualidade/adequação média, especialmente em segurança e especificações técnicas.
2. Groq apresenta vantagem grande de latência, mas a política definida pelo produto diz que latência só desempata; ela não pode compensar uma queda de qualidade.
3. A avaliação foi feita por um único avaliador e não às cegas; não há base robusta para recalibrar pesos.
4. Sem tarifas verificadas, custo deve continuar ausente da comparação, não estimado.

## Próximas ações recomendadas

1. Repetir o benchmark em mais execuções e incluir casos de código executável e geração de sites renderizados, com inspeção visual/E2E.
2. Fazer avaliação cega por pelo menos dois revisores independentes, resolver divergências e só então alimentar `evaluation/results.json`.
3. Registrar a tabela de preços e modalidade de tokens de cada provedor para calcular custo real.
4. **Fallback corrigido nesta branch:** a API deixou de confiar em `approvedFallbackProvider`. Após a falha do provedor principal, o servidor gera um token aleatório de uso único, armazena somente seu SHA-256, vincula-o ao usuário, tarefa e hash da solicitação, e expira em 90 segundos. Uma função SQL `SECURITY DEFINER` consome o token atomicamente; replay, troca de usuário ou alteração do pedido são rejeitados. A migration ainda precisa ser aplicada antes de publicar a Edge Function.
5. Executar o smoke test de memória persistente com duas contas reais de teste. A suíte de regressão passou, mas isso não substitui a verificação de isolamento entre usuários em ambiente Supabase.

## Conclusão

Nesta execução, Gemini permanece o candidato preferido por qualidade preliminar; Groq é uma alternativa muito mais rápida. A decisão correta agora é **não alterar o roteamento de produção**. O próximo ganho de engenharia é melhorar a confiabilidade da avaliação, proteger a aprovação de fallback no servidor e executar o teste de isolamento da memória.


## Implementação de segurança do fallback — branch de trabalho

- Removida a seleção de provedor por campo controlado pelo navegador.
- A aprovação agora exige token aleatório emitido pelo servidor e armazenado somente como hash.
- Token vinculado ao usuário autenticado, à tarefa (Agent/Site) e ao hash dos parâmetros normalizados da solicitação.
- Expiração de 90 segundos e consumo atômico, de uso único, no PostgreSQL.
- Testes cobrem tentativa de escolher provedor diretamente, alteração do pedido, uso por outra conta, replay, retry aprovado e falhas seguras do provedor alternativo.
- Migration: `supabase/migrations/20261216130000_bloudia_one_time_fallback_approval.sql`.
- **Status de publicação:** código e migration estão apenas nesta branch. Não foram aplicados no Supabase, integrados à `main` nem publicados na Vercel.
