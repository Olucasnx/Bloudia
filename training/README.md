# Bloudia Training System — etapa de preparação de dados

## Estado honesto

Há um validador local de JSONL SFT/DPO e um splitter determinístico por `metadata.split_group`. **Não há treinamento implementado ou executado**, seleção de checkpoint-base, GPU, Transformers/PEFT/TRL instalado, checkpoint próprio, armazenamento de pesos, avaliação pós-treino ou gate de publicação. A auditoria de 2026-12-18 encontrou 4 GB de RAM e não detectou GPU NVIDIA, PyTorch, Transformers, PEFT, TRL, Datasets ou Unsloth neste ambiente. Portanto, nenhum treino foi iniciado.

## Formatos de entrada

Uma linha por exemplo, em UTF-8. Todo registro exige proveniência e autorização na metadata.

SFT:

```json
{"messages":[{"role":"user","content":"Qual é a regra documentada?"},{"role":"assistant","content":"A regra é ..."}],"metadata":{"source_id":"policy-42","rights":"licensed","split_group":"document-set-42"}}
```

DPO:

```json
{"prompt":[{"role":"user","content":"Qual é a regra documentada?"}],"chosen":[{"role":"assistant","content":"Resposta fundamentada ..."}],"rejected":[{"role":"assistant","content":"Resposta incorreta ..."}],"metadata":{"source_id":"review-91","rights":"consented","split_group":"conversation-91"}}
```

Valores aceitos para `metadata.rights`: `synthetic`, `licensed`, `consented`, `public_domain`. São declarações de proveniência, não uma validação jurídica automática. Não use dados de usuários sem autorização verificável, base legal, minimização, retenção e fluxo de remoção definidos.

## Validar e dividir

```bash
python3 training/prepare_dataset.py \
  --input /caminho/privado/dataset.jsonl \
  --output-dir /caminho/privado/versao-001 \
  --format sft \
  --seed 20261218 \
  --validation-ratio 0.1 \
  --test-ratio 0.1
```

O destino deve ser novo. O script valida roles/conteúdo, chosen/rejected distintos, metadados de direitos e grupos, duplicação exata, prompts em grupos diferentes e padrões básicos de e-mail/segredo. Depois ordena grupos via SHA-256 com seed e grava `train.jsonl`, `validation.jsonl`, `test.jsonl` e `manifest.json`. Ele não chama modelo professor, não sobe dados e não apaga fontes. A proporção é aproximada **por grupo**, não por quantidade de linhas. Um scan de padrões não prova ausência de PII nem consentimento.

Testes:

```bash
python3 -m unittest discover -s training -p 'test_*.py' -v
```

## Treinamento remoto em GPU — somente preparação

O runbook `training/REMOTE_GPU_RUNBOOK.md` descreve o ciclo de aprovação e `training/remote-run.example.json` é apenas um template desativado, sem provedor, checkpoint, dataset, orçamento ou parâmetros inventados. Nenhum serviço GPU foi provisionado e nenhum treinamento foi executado. Não remova `enabled: false` até haver autorização explícita, preço/orçamento aprovado, licença/proveniência verificadas e todos os gates preenchidos.

## Antes de adicionar treino real

1. Selecionar um checkpoint e verificar a licença e os termos de uso para o objetivo comercial pretendido.
2. Verificar arquitetura/tokenizer/chat template e compatibilidade exata com Transformers, PEFT, TRL e quantização.
3. Medir VRAM/RAM/armazenamento; o treinamento pesado deve ocorrer em infraestrutura GPU dedicada, nunca nas Edge Functions Supabase ou Vercel.
4. Manter dataset versionado por hash, split congelado, consentimento/licença, relatório de PII e lineage dos dados sintéticos.
5. Fixar ambiente e hiperparâmetros; inspecionar máscaras de loss e algumas amostras antes de treinar.
6. Comparar baseline e candidato em holdout cego, por segmento; training loss não é critério de promoção.
7. Salvar checkpoint em object storage com SHA-256, proveniência, licença e estado `candidate`; só promover após aprovação humana e gates de regressão.

Nenhum artefato de treino ou conjunto de dados deve ser versionado no Git por padrão. Pesos devem permanecer fora do PostgreSQL.
