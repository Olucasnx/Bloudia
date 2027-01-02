# NightRouter — catálogo e chat no Bloudia

## Escopo

A integração permite que usuários autenticados do app Bloudia consultem e escolham modelos que a credencial compartilhada do NightRouter autoriza. O catálogo vem de `GET https://api.nightrouter.ai/v1/models`; solicitações de chat seguem o contrato OpenAI-compatible em `/v1/chat/completions`.

A integração é para o seletor de Chat do produto. Ela não expande o catálogo da API pública de desenvolvedores Bloudia (`/v1/models`), cujo contrato permanece no alias estável `bloudia`.

## Credencial e custo

- O backend da Edge Function lê `BLOUDIA_API_KEY` via `Deno.env`; o valor nunca vai ao browser, ao payload de status, aos logs ou ao repositório.
- A credencial configurada é compartilhada pelos usuários autenticados. O consumo e eventuais limites/cobranças são da conta NightRouter associada a ela.
- A lista é armazenada somente em cache em memória por até 60 segundos e vinculada à impressão SHA-256 da credencial; IDs e metadados públicos do catálogo são exibidos no app.
- A ausência de credencial, falha de descoberta ou modelo removido resulta em indisponibilidade explícita; não há fallback silencioso para outro modelo quando a pessoa escolhe um modelo NightRouter específico.

## Compatibilidade e segurança

- A descoberta mantém IDs válidos e únicos, limita o catálogo a 500 itens e omite modelos que declarem uma lista de endpoints sem Chat Completions.
- A seleção é conferida novamente no backend contra o catálogo autorizado. O browser não escolhe URL, não transmite credenciais e não pode rotear para outro host.
- O adapter aceita respostas JSON/SSE, encaminha somente mensagens de texto, temperatura e limite de saída validado, limita o corpo da descoberta e sanitiza erros e `Retry-After`.
- O fluxo implementado é somente texto/Chat Completions. Responses API, Messages API, ferramentas, entrada multimodal, geração de imagem/vídeo e embeddings não são expostos por este seletor.
- O modo Automático preserva a seleção já existente dos provedores configurados; NightRouter só passa a ser o fallback automático quando não há outro provedor configurado. Uma escolha NightRouter explícita sempre usa o modelo escolhido.

## Validação e publicação

Os testes automatizados usam respostas simuladas e não consomem créditos nem comprovam a saúde da chave real. A alteração de código, por si só, não atualiza a Edge Function Supabase nem implanta o frontend. A disponibilidade em preview requer atualizar a função no Supabase de staging e implantar o frontend de preview. Não aplicar à produção nem alterar migrations sem autorização específica.
