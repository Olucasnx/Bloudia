# Staging e Production — isolamento de ambientes

## Estado dos projetos Supabase

- Produção: projeto `Bloudia`, ref `xzvuihlchawfpskumukw`.
- Staging: projeto `Bloudia Staging`, ref `dvfuyxgvjfnxvfdhvtrh`.
- Ambos aparecem como saudáveis.
- Staging ainda não possui migrations, tabelas públicas ou Edge Functions publicadas.
- Nenhuma alteração foi aplicada aos projetos Supabase nesta etapa.

## Implementação no repositório

- `services/supabaseConfig.js` centraliza URL e publishable key públicas de cada ambiente.
- Produção continua sendo o padrão quando não há seleção explícita.
- A seleção de Staging é feita com `?supabase_env=staging`; a escolha fica guardada apenas na sessão da aba para sobreviver ao retorno OAuth.
- Para voltar explicitamente à produção, use `?supabase_env=production`.
- Valores de ambiente desconhecidos são rejeitados; não há fallback silencioso.
- `SupabaseClient` expõe o ambiente selecionado e usa URL/chave do mesmo projeto em Auth, REST, Storage e Edge Functions.
- O cliente de IA identifica o ambiente em um cabeçalho próprio.
- A rota Vercel `/api/agent` bloqueia chamadas marcadas como Staging até que a Edge Function de IA seja configurada nesse projeto. Isso impede encaminhar um token de sessão do Staging para a Edge Function de produção.

## Limitações que continuam bloqueando o uso completo de Staging

O banco Staging está vazio e não tem Edge Functions. Portanto, a seleção do ambiente já está implementada no código, mas o aplicativo completo ainda não pode funcionar nesse ambiente. Cadastro/login podem alcançar o Auth do Staging, porém recursos que dependem de tabelas, buckets, RPCs ou Edge Functions continuarão indisponíveis até a configuração própria do projeto.

A aplicação é servida como módulos ES estáticos: `npm start` executa apenas `python3 -m http.server`. Não há etapa de build que injete variáveis de ambiente no navegador. Por isso, a configuração pública está centralizada no módulo de configuração do cliente, e não em Secrets do GitHub Actions.

## Segurança

- Somente URL e publishable key são incluídas no código público. Publishable keys são destinadas a clientes públicos e dependem de grants/RLS corretos.
- Nunca colocar `sb_secret_*`, `service_role`, senha do banco ou credenciais de provedores no navegador.
- A rota Vercel permanece presa à produção e rejeita explicitamente chamadas de IA marcadas como Staging.
- A configuração de produção existente foi preservada.
- Não foram executadas migrations, publicações de Edge Functions, alterações de secrets, mudanças em Auth, deploys, merges ou promoções.

## Validação

Foram adicionados testes para:
- padrão de produção e seleção explícita de Staging;
- rejeição de ambiente inválido;
- identificação do ambiente nas chamadas de IA;
- bloqueio da rota de IA para Staging antes de qualquer chamada ao Supabase de produção.

Os testes ainda precisam ser executados em ambiente local/CI. O workflow GitHub Actions anteriormente consultado foi bloqueado por limite de faturamento antes de iniciar; isso não é evidência de falha no código nem de aprovação dos testes.

## Decisão

**IMPLEMENTAÇÃO DE ISOLAMENTO NO CÓDIGO — PARCIALMENTE PRONTA; STAGING NÃO APROVADO PARA USO COMPLETO.**

O próximo trabalho no projeto Supabase Staging — fora do escopo desta etapa — é revisar e aplicar migrations, configurar políticas RLS, Storage, Auth/redirects, secrets necessários e Edge Functions próprias. Só depois disso os fluxos completos poderão ser validados.
