# Arena AI no Bloudia

## Estado

A integração está implementada no backend e coberta por testes locais com mocks. Ela **não foi validada contra a API real nem no runtime Deno/Supabase Edge**. Não faça chamadas reais para validar sem autorização específica de custo/uso.

## Configuração

Configure `ARENA_API_KEY` no ambiente de secrets das Edge Functions do Supabase, no projeto de destino aprovado. A aplicação lê a variável somente no backend. Não a coloque em código, arquivos `.env` versionados, frontend, logs ou solicitações de suporte. A ausência ou formato inválido da variável deixa Arena indisponível sem revelar seu conteúdo; os demais provedores continuam independentes.

## Fluxo e funcionalidades

- O Gateway Bloudia mantém a autenticação da chave do cliente, a aplicação do rate limit existente para chat e a normalização pública.
- `bloudia-model-registry.js` reconhece Arena e encaminha a descoberta para o adaptador compartilhado. O Gateway `GET /v1/models` devolve os IDs e metadados retornados pela descoberta autenticada; o catálogo em memória dura 60 segundos e fica associado a uma impressão SHA-256 da chave, não ao valor da chave.
- A seleção de um modelo Arena específico é conferida contra a descoberta atual/cacheada antes do chat. O identificador original é encaminhado sem substituição.
- `arena-auto` é o seletor de roteamento. `arena-router` é apenas um rótulo de roteador na resposta e não é oferecido como modelo específico. O modo de roteamento é preservado em metadados/cabeçalho quando informado.
- O adaptador usa `https://api.arena.ai/v1/models` e `/chat/completions`, autenticação Bearer, streaming SSE, `temperature`, `top_p`, `stop` e limite de tokens.
- Os timeouts de cabeçalho/leitura são limitados; o stream tem timeout de inatividade, duração máxima de 180 segundos, limite de quadro SSE de 512.000 caracteres, saída máxima de 8 MB e resposta de até 100.000 caracteres.
- Respostas e erros upstream são normalizados/sanitizados. `429` preserva um `Retry-After` numérico limitado. HTTP 401, 403, 404, 429 e 5xx têm tratamento próprio no adaptador.

## Limitações

- A descoberta é dinâmica e em memória; não grava modelos em `bloudia_models` nem cria registros persistentes. O Registry administrativo reconhece o provedor para registros autorizados, mas a sincronização automática/persistente não está implementada.
- Cache em memória é local ao isolate/instância e pode haver uma descoberta simultânea em cada isolate. O cache não substitui os limites do provedor.
- O adaptador cobre Chat Completions de texto e streaming. Ferramentas/function calling, áudio, embeddings e outras extensões não são encaminhadas por este fluxo.
- A API pode responder metadados de roteamento apenas em alguns formatos. Quando não há sinal upstream, Bloudia não inventa qual modelo específico serviu.

## Validação

`npm test` usa mocks e não comprova credenciais, disponibilidade, compatibilidade operacional, consumo, preço ou limites atuais da Arena. A validação real requer uma etapa posterior, isolada e explicitamente autorizada. Deno não estava instalado no ambiente desta auditoria, então não foi possível executar `deno check` ou testes no Supabase Edge Runtime.
