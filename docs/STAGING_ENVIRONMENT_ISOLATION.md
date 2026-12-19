# Staging e Production — plano de isolamento

## Estado

- Projeto Supabase de produção existente: `xzvuihlchawfpskumukw`.
- Projeto Supabase Staging criado: `dvfuyxgvjfnxvfdhvtrh`.
- URL pública de Staging: `https://dvfuyxgvjfnxvfdhvtrh.supabase.co`.
- A URL informada pelo operador terminava em `/rest/v1/`; esse sufixo é a rota REST e não faz parte de `SUPABASE_URL`.
- O projeto Staging aparece como saudável, sem migrations e sem Edge Functions publicadas na captura fornecida.
- Não foram feitas alterações nos projetos Supabase.

## Constatações do código

Em `services/supabaseClient.js`, a URL e a publishable key de produção estão declaradas como constantes no código do navegador. Todas as chamadas de Auth, REST, Storage e Edge Functions usam essas constantes.

O repositório é servido como módulos ES estáticos: `npm start` executa apenas `python3 -m http.server`. Não há script de build nem configuração de Vite. Portanto, variáveis de ambiente de build da Vercel não serão incorporadas automaticamente ao JavaScript do navegador.

A configuração atual não oferece uma seleção segura de ambiente. Apenas trocar a URL seria insuficiente: também é necessária a publishable key correspondente ao projeto Staging e a configuração das URLs de callback, provedores e funções.

## Plano seguro de implementação

1. Introduzir configuração pública de runtime para o cliente Supabase, validada e carregada antes de inicializar `SupabaseClient`.
2. Fazer o cliente rejeitar configuração incompleta ou inválida; não permitir fallback silencioso de Staging para Production.
3. Manter os valores de produção como configuração exclusiva do deployment de produção. Staging deve receber a URL e a publishable key do projeto Staging por configuração própria.
4. Garantir que a configuração de runtime contenha somente URL e publishable key. Nunca colocar `sb_secret_*`, `service_role`, senhas de banco ou chaves de provedores no navegador.
5. Adicionar testes automatizados para validar seleção de ambiente, rejeição de configuração ausente e impedir mistura de URL/chave entre projetos.
6. Configurar separadamente Authentication redirect URLs, OAuth callbacks, Edge Functions e secrets no projeto Staging, somente depois de revisar as migrations e dependências.
7. Executar testes locais e testes que não consumam serviços pagos. Não considerar os workflows bloqueados por faturamento como aprovados.

## Bloqueios antes da conexão real

- Obter a publishable key de Staging diretamente do painel Supabase e cadastrá-la apenas no mecanismo de configuração pública do deployment de Staging. Não é necessário enviar a chave pelo chat.
- Definir como o deployment de Staging receberá a configuração pública. A aplicação atual não possui build-time env nem endpoint de configuração documentado.
- Revisar as migrations e políticas RLS antes de aplicá-las ao banco Staging.
- Configurar as Edge Functions e secrets separadamente; não copiar secrets de produção sem revisão.
- Confirmar que o projeto Staging não está conectado a dados ou credenciais de produção.

## Restrições desta etapa

- Não executar migrations remotas.
- Não publicar Edge Functions.
- Não alterar secrets, Auth ou configurações dos projetos Supabase.
- Não modificar o projeto de produção.
- Não fazer merge, deploy ou promoção.
- Não executar novamente workflows pagos enquanto o limite de gastos estiver esgotado.

## Critério de conclusão

A separação só será considerada concluída quando a aplicação em Staging usar exclusivamente a URL e a publishable key de Staging, os testes automatizados comprovarem a separação, e a configuração de produção permanecer inalterada. Até lá, o estado é **PREPARAÇÃO — NÃO APROVADO PARA DEPLOY**.
