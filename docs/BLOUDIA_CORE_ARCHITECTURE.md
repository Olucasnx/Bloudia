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

- Timeout, indisponibilidade, rate limit ou resposta inválida não autorizam fallback automático.
- O servidor cria uma proposta curta contendo o provedor/modelo alternativo e um identificador de operação.
- O cliente pergunta ao usuário se deseja continuar com a alternativa.
- A aprovação deve referenciar exatamente a alternativa apresentada, ser autenticada, expirar e ser de uso único.
- Recusa encerra a tentativa sem enviar o conteúdo para outro provedor.
- A confirmação não pode reaproveitar texto/contexto alterado entre a proposta e a execução; o servidor mantém o snapshot da solicitação com TTL curto.

## Memória persistente

Separar três conceitos:
- Histórico: mensagens da conversa, com retenção própria.
- Memórias: fatos/preferências úteis entre conversas, explicitamente consentidos.
- Contexto temporário: dados da solicitação atual, não promovidos automaticamente a memória.

Tabela proposta `bloudia_user_memories`:
- `id` UUID primary key
- `user_id` UUID not null references auth.users(id)
- `category` enum/check: preference, project, learning_goal, workflow
- `content` text not null (limite de tamanho no servidor)
- `source` text
- `consented_at` timestamptz not null
- `status` text: active, archived, deleted
- `created_at`, `updated_at`

RLS obrigatória: usuário autenticado só pode selecionar, inserir, atualizar ou excluir as próprias memórias. Service role apenas no servidor. Não armazenar senhas, tokens, chaves, dados de pagamento ou categorias sensíveis. Fornecer operações para listar, corrigir, arquivar e excluir memórias. A exclusão deve remover também vetores/índices derivados, quando existirem.

## Componentes e responsabilidades

- IntentEngine: classifica intenção e modalidade.
- ModelRouter: filtra compatibilidade e aplica a política de qualidade.
- ProviderManager: catálogo, credenciais, limites e adaptadores.
- MemoryEngine: consulta e manutenção de memórias autorizadas.
- ToolEngine: permissões, confirmação de ações e execução.
- ResponseEngine: normalização e validação de respostas.
- UsageTracker: latência, tokens, custo estimado, falhas e modelo utilizado.

## Integração incremental com o repositório atual

O endpoint existente `supabase/functions/bloudia-agent/index.ts` já concentra autenticação, chamadas Gemini/Groq, ferramentas, quota e execução do agente. A migração deve ser incremental:
1. Introduzir o módulo puro `_shared/bloudia-core.js` e testes unitários.
2. Extrair catálogo e adaptadores Gemini/Groq sem alterar o contrato HTTP atual.
3. Substituir o fallback silencioso por uma etapa explícita de confirmação, incluindo persistência temporária e expiração da proposta.
4. Adicionar migração SQL/RLS e operações da memória persistente.
5. Conectar chat, Agente e criador de sites ao mesmo contrato do Core.
6. Testar em preview/staging; só depois planejar deploy.

## Estado desta entrega

O módulo inicial de políticas de roteamento, proposta de fallback e memória consentida está implementado e acompanhado de testes. Ainda não está ligado ao caminho de produção. Não há migração de banco, mudança de contrato HTTP, deploy ou alteração de secrets nesta etapa.
