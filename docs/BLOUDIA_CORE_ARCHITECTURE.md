# Bloudia Core — arquitetura técnica

## Decisões aprovadas

- Roteamento: qualidade primeiro. Capacidade/qualidade é o critério primário; adequação à tarefa, latência e custo desempatarão.
- Falhas: pedir autorização. O Core pode propor um modelo alternativo, mas nunca trocar silenciosamente o provedor.
- Memória: persistente, sempre vinculada ao usuário autenticado e gravada somente após consentimento explícito.

## Limites arquiteturais

O frontend nunca chama provedores diretamente. Toda solicitação passa pela camada server-side do Bloudia Core. Chaves de API permanecem em secrets do Supabase/Vercel e nunca são enviadas ao navegador.

O Core não é um modelo novo: é a camada proprietária de orquestração, políticas, memória, ferramentas, observabilidade e experiência.

## Fluxo de uma solicitação

1. Validar sessão, ação, tamanho e formato da solicitação.
2. Normalizar a tarefa: chat, coding, site, research, document ou multimodal.
3. Recuperar apenas memórias ativas, consentidas e pertencentes ao usuário autenticado.
4. Montar o contexto com limites explícitos.
5. Consultar o catálogo de modelos habilitados e compatíveis com a tarefa.
6. Selecionar o candidato de maior qualidade; usar task-fit, latência e custo como desempate.
7. Executar via adaptador do provedor.
8. Validar a resposta, registrar métricas sem conteúdo sensível e retornar ao cliente.

## Política de falha e confirmação

- Falha, rate limit ou indisponibilidade não autorizam fallback automático.
- O servidor retorna uma proposta com o modelo alternativo compatível.
- O cliente solicita confirmação explícita antes de reenviar a mesma solicitação ao provedor alternativo.
- A nova chamada é autenticada e o servidor valida novamente se o provedor aprovado está habilitado e suporta a tarefa.
- Recusa encerra a tentativa sem enviar a solicitação ao provedor alternativo.
- Implementação atual: confirmação nativa do navegador e repetição da solicitação original. Ainda não há token de aprovação de uso único nem armazenamento temporário da proposta; isso é uma melhoria de segurança/UX futura.

## Memória persistente

Implementação inicial adicionada à branch (migration ainda não aplicada ao projeto Supabase):

- `bloudia_user_memory_settings`: uma linha por usuário, desativada por padrão; guarda o consentimento explícito e o estado da memória.
- `bloudia_user_memories`: fatos escolhidos manualmente pelo usuário, com categoria, data de consentimento e estado.
- Categorias permitidas: `preference`, `project`, `learning_goal`, `workflow`.
- A interface em Configurações → Memória permite ativar/desativar, adicionar, listar, excluir um item ou apagar todos.
- Nenhuma extração automática é feita nesta primeira etapa. A memória só recebe texto submetido pelo próprio usuário enquanto a opção está ativa.
- Desativar a memória apaga fisicamente os registros ativos. Excluir item e apagar tudo também usam DELETE no banco.
- A memória é consultada no modo Agente/Site apenas quando o usuário ativou o recurso; o contexto é limitado a 6.000 caracteres e filtrado pelo ID do usuário autenticado.
- O módulo rejeita conteúdos com padrões comuns de credenciais (senhas, API keys, tokens). Isso é uma barreira básica, não um detector universal de dados sensíveis; a interface orienta o usuário a não salvar informações confidenciais.
- As tabelas têm RLS ativada e não concedem acesso a `anon` ou `authenticated`; somente `service_role` no servidor tem privilégios. O Edge Function deriva o usuário da sessão verificada pelo gateway e sempre filtra as consultas pelo mesmo `user_id`.
- A recuperação de contexto foi extraída para `_shared/bloudia-memory.ts` e conectada ao Chat comum e ao fluxo Agente/Site. As operações de gestão (ativar, listar, salvar, excluir) continuam centralizadas no endpoint autenticado do Agente.

A migration é `supabase/migrations/20261216100354_bloudia_persistent_memory.sql`. Ela está apenas no branch/PR; não foi aplicada ao banco remoto. Antes de qualquer uso real, aplicar a migration, validar RLS/grants e executar testes de isolamento no ambiente de desenvolvimento/staging.

## Componentes e responsabilidades

- IntentEngine: classifica intenção e modalidade.
- ModelRouter: filtra compatibilidade e aplica a política de qualidade.
- ProviderManager: catálogo, credenciais, limites e adaptadores.
- MemoryEngine: consulta e manutenção de memórias autorizadas.
- ToolEngine: permissões, confirmação de ações e execução.
- ResponseEngine: normalização e validação de respostas.
- UsageTracker: latência, tokens, custo estimado, falhas e modelo utilizado.

## Integração incremental com o repositório atual

O endpoint existente `supabase/functions/bloudia-agent/index.ts` concentra autenticação, chamadas Gemini/Groq, ferramentas, quota e execução do agente. A integração está sendo feita incrementalmente:
1. Módulo puro `_shared/bloudia-core.js` e testes unitários: concluído.
2. Catálogo inicial Gemini/Groq e seleção por qualidade no `bloudia-agent`: implementado. Os pesos atuais são provisórios, não benchmarks; precisam ser substituídos por avaliações reproduzíveis.
3. Fallback explícito: implementado. O servidor propõe o provedor alternativo e o frontend pede confirmação antes de reenviar a solicitação.
4. Migration SQL/RLS e operações de memória com consentimento explícito: implementadas na branch; migration ainda não aplicada ao banco.
5. Integração do contexto de memória no Chat comum e no Agente/Site: implementada na branch.
6. Testes automatizados de fluxo e isolamento da memória: adicionados; validação real de banco e staging continua pendente.

## Estado desta entrega

O ModelRouter está conectado ao fluxo Agente/Site usando os adaptadores Gemini e Groq existentes. O fallback exige confirmação do usuário no frontend. A memória persistente possui migration, API autenticada e controles na interface na branch; o contexto está conectado ao Chat comum e ao Agente/Site, mas a migration ainda não foi aplicada ao banco remoto. Não houve deploy, alteração de secrets ou publicação em produção nesta etapa.


## Benchmark reproduzível de modelos

O conjunto inicial está em `evaluation/bloudia-core-cases.json`, com casos em português para os modos Agente e Site. Cada provedor deve receber exatamente os mesmos casos, configurações equivalentes e condições de execução. Execute cada caso pelo menos três vezes por provedor, usando `runId` diferente em cada repetição; alterne a ordem dos provedores e oculte a identidade do provedor dos avaliadores. A suíte agrega repetições e rejeita duplicatas do mesmo caso/modelo/execução.

Formato de cada medição em `evaluation/results.json`:

```json
{
  "results": [
    {
      "modelId": "gemini",
      "caseId": "agent-01",
      "quality": 4,
      "taskFit": 5,
      "latencyMs": 850,
      "inputTokens": 120,
      "outputTokens": 220,
      "costUsd": 0.0004
    }
  ]
}
```

- `quality` e `taskFit`: notas humanas de 1 a 5, avaliadas às cegas usando os critérios de cada caso e a rubrica global incluída no JSON.
- `latencyMs`, tokens e custo: métricas observadas, nunca estimadas pelo avaliador.
- Cada modelo precisa ter resultado para todos os casos; duplicatas, notas fora da escala e medições incompletas são rejeitadas.
- O relatório calcula qualidade e adequação por tarefa, latência média, tokens totais e custo por mil tokens.
- A ordenação respeita qualidade primeiro; adequação, latência e custo só desempatarão notas de qualidade iguais.

Executar: `npm run evaluate:models -- evaluation/results.json`.

O arquivo `evaluation/results.example.json` é apenas ilustrativo, fictício e incompleto; não deve ser usado para calibrar o roteador. A suíte não chama provedores nem altera pesos automaticamente. Após coletar uma amostra real e revisada, os pesos em `configuredAgentModels` podem ser atualizados manualmente com os resultados, mantendo histórico da avaliação e evitando promover um modelo com base em uma única resposta.


### Execução real do benchmark (Gemini x Groq)

Foi adicionado `scripts/run-bloudia-benchmark.js`. Ele chama diretamente os mesmos modelos configurados no agente (`gemini-3.5-flash-lite` e `openai/gpt-oss-20b`), envia os mesmos dez prompts para ambos, alterna a ordem dos provedores e repete cada caso de 1 a 5 vezes (padrão: 3). Isso gera até 60 respostas no padrão recomendado.

Configure as variáveis de ambiente `GEMINI_API_KEY` e `GROQ_API_KEY` e execute `BENCHMARK_RUNS=3 node scripts/run-bloudia-benchmark.js`. O script grava:
- `evaluation/output/blinded-responses.json`: respostas com aliases aleatórios; use para a avaliação humana sem abrir a chave dos provedores.
- `evaluation/output/measurements.json`: latência e tokens observados, além de erros.
- `evaluation/output/provider-key.json`: correspondência entre alias e provedor; abra apenas depois de terminar as notas cegas.

Para calcular custos, configure também `GEMINI_INPUT_USD_PER_MILLION`, `GEMINI_OUTPUT_USD_PER_MILLION`, `GROQ_INPUT_USD_PER_MILLION` e `GROQ_OUTPUT_USD_PER_MILLION` com os preços atuais da conta. Sem essas tarifas, o custo fica como desconhecido (não é tratado como zero). O script não grava nem envia chaves ao repositório.

Depois de avaliar cada resposta, adicione `quality` e `taskFit` (1 a 5) a cada linha de `measurements.json`, preservando `modelId`, `caseId` e `runId`; então gere o relatório com `npm run evaluate:models -- evaluation/output/measurements.json`. O conjunto "site" testa planejamento/especificação textual, não a renderização final de HTML/CSS/JS; um benchmark visual de sites deve ser uma etapa separada.

O workflow manual `.github/workflows/bloudia-core-benchmark.yml` pode ser acionado pelo GitHub Actions quando estiver disponível na branch selecionada. Ele exige os GitHub Actions Secrets `GEMINI_API_KEY` e `GROQ_API_KEY`; não roda automaticamente para evitar chamadas pagas inesperadas. Os artefatos de respostas cegas e chave de provedores são publicados separadamente.
