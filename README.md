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

O chat usa exclusivamente o modelo Groq `openai/gpt-oss-120b`. Para ativá-lo, defina `GROQ_API_KEY` entre as secrets do projeto Supabase. Secrets antigas `GROQ_API_KEY_1` a `GROQ_API_KEY_10` também são aceitas, usando apenas a primeira chave disponível. Nunca coloque a chave no navegador, no `localStorage` ou no repositório.

Como o cadastro é aberto, configure limites e alertas de uso nas contas Supabase e Groq.

## Dados e interface

O histórico de conversas e as preferências ficam neste dispositivo. Configurações incluem instruções, criatividade, tema e limpeza do histórico. Anexos de texto e código têm limite de 80 KB por arquivo e cinco arquivos por mensagem.
