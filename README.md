# Bloudia

Bloudia é um app de conversas mobile-first para navegador, Android WebView e instalação como PWA.

## Executar

Requer Python 3 para servir os módulos ES no navegador:

```bash
npm start
```

Abra `http://localhost:4173`. Entre ou crie uma conta para usar o assistente. A demonstração local permite explorar a interface sem gerar respostas conectadas.

Execute os testes com:

```bash
npm test
```

## Configuração

O chat usa exclusivamente modelos Groq permitidos pela Edge Function. A pré-consulta limita o seletor aos modelos ativos retornados pela conta; se ela falhar, o app mantém a allowlist fixa (GPT-OSS 120B, padrão; GPT-OSS 20B; e Qwen 3.8 27B, em prévia) para permitir que o usuário tente enviar. A disponibilidade é então confirmada no envio, com erros de autenticação, configuração, modelo ou limite exibidos no chat. Para ativar o chat, defina `GROQ_API_KEY` entre as secrets do projeto Supabase. Secrets antigas `GROQ_API_KEY_1` a `GROQ_API_KEY_10` também são aceitas, usando apenas a primeira chave disponível. A chave é validada no servidor e nunca deve ser colocada no navegador, no `localStorage` ou no repositório.

Como o cadastro é aberto, configure limites e alertas de uso nas contas Supabase e Groq.

## Dados e interface

O histórico de conversas e as preferências ficam neste dispositivo. Configurações incluem instruções, criatividade, tema e limpeza do histórico. Anexos de texto e código têm limite de 80 KB por arquivo e cinco arquivos por mensagem.
