#!/usr/bin/env python3
"""Validate authorized SFT/DPO JSONL and create deterministic leakage-safe splits.

This tool does not call a teacher model, upload data, download model weights, or
start training. It writes private dataset records only to a caller-selected local
output directory and refuses to overwrite an existing directory.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import unicodedata
from pathlib import Path
from typing import Any

RIGHTS = {"synthetic", "licensed", "consented", "public_domain"}
EMAIL_RE = re.compile(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", re.I)
SECRET_PATTERNS = (
    re.compile(r"\bbld_live_[A-Za-z0-9_-]{32,}\b"),
    re.compile(r"\bsk-[A-Za-z0-9_-]{20,}\b"),
    re.compile(r"\bAIza[0-9A-Za-z_-]{30,}\b"),
    re.compile(r"\bgh[pousr]_[A-Za-z0-9_]{30,}\b"),
)


class DatasetError(ValueError):
    pass


def canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def normalize_text(value: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def messages_text(value: Any, *, field: str, require_user: bool = False) -> str:
    if not isinstance(value, list) or not value:
        raise DatasetError(f"{field} precisa ser uma lista de mensagens não vazia")
    parts: list[str] = []
    roles: set[str] = set()
    for message in value:
        if not isinstance(message, dict) or message.get("role") not in {"system", "user", "assistant"}:
            raise DatasetError(f"{field} contém mensagem ou role inválido")
        content = message.get("content")
        if not isinstance(content, str) or not content.strip():
            raise DatasetError(f"{field} contém conteúdo vazio ou não textual")
        parts.append(f"{message['role']}:{normalize_text(content)}")
        roles.add(message["role"])
    if require_user and "user" not in roles:
        raise DatasetError(f"{field} precisa conter mensagem user")
    return "\n".join(parts)


def validate_record(record: Any, dataset_format: str) -> tuple[str, str, str]:
    if not isinstance(record, dict):
        raise DatasetError("registro precisa ser um objeto JSON")
    metadata = record.get("metadata")
    if not isinstance(metadata, dict):
        raise DatasetError("metadata obrigatório; informe source_id, rights e split_group")
    source_id = metadata.get("source_id")
    rights = metadata.get("rights")
    split_group = metadata.get("split_group")
    if not isinstance(source_id, str) or not source_id.strip():
        raise DatasetError("metadata.source_id obrigatório")
    if rights not in RIGHTS:
        raise DatasetError("metadata.rights deve ser synthetic, licensed, consented ou public_domain")
    if not isinstance(split_group, str) or not split_group.strip():
        raise DatasetError("metadata.split_group obrigatório para impedir vazamento entre splits")

    if dataset_format == "sft":
        messages = record.get("messages")
        text = messages_text(messages, field="messages", require_user=True)
        if "assistant" not in {m.get("role") for m in messages}:
            raise DatasetError("SFT precisa conter resposta assistant")
        # Keep identical user/system contexts in the same split even if answers differ.
        input_messages = [message for message in messages if message.get("role") != "assistant"]
        prompt_key = "sft\n" + messages_text(input_messages, field="messages", require_user=True)
    else:
        prompt = messages_text(record.get("prompt"), field="prompt", require_user=True)
        chosen = messages_text(record.get("chosen"), field="chosen")
        rejected = messages_text(record.get("rejected"), field="rejected")
        if "assistant:" not in chosen or "assistant:" not in rejected:
            raise DatasetError("chosen e rejected precisam conter resposta assistant")
        if chosen == rejected:
            raise DatasetError("chosen e rejected são idênticos após normalização")
        prompt_key = "dpo\n" + prompt
        text = prompt + "\nchosen\n" + chosen + "\nrejected\n" + rejected

    for message_text in (text, canonical(metadata)):
        if EMAIL_RE.search(message_text) or any(pattern.search(message_text) for pattern in SECRET_PATTERNS):
            raise DatasetError("possível e-mail/segredo detectado; sanitize e revise o dado antes de continuar")
    return split_group.strip(), prompt_key, canonical(record)


def split_groups(groups: set[str], *, seed: int, validation: float, test: float) -> dict[str, str]:
    if len(groups) < 3:
        raise DatasetError("são necessários ao menos 3 split_group distintos para train/validation/test")
    if validation <= 0 or test <= 0 or validation + test >= 1:
        raise DatasetError("as proporções validation/test devem ser positivas e somar menos que 1")
    ordered = sorted(groups, key=lambda group: hashlib.sha256(f"{seed}\0{group}".encode()).hexdigest())
    n_validation = max(1, round(len(ordered) * validation))
    n_test = max(1, round(len(ordered) * test))
    if n_validation + n_test >= len(ordered):
        raise DatasetError("número de grupos insuficiente para as proporções escolhidas")
    n_train = len(ordered) - n_validation - n_test
    assignment: dict[str, str] = {}
    for group in ordered[:n_train]:
        assignment[group] = "train"
    for group in ordered[n_train:n_train + n_validation]:
        assignment[group] = "validation"
    for group in ordered[n_train + n_validation:]:
        assignment[group] = "test"
    return assignment


def prepare(input_path: Path, output_dir: Path, dataset_format: str, seed: int, validation: float, test: float) -> dict[str, Any]:
    if not input_path.is_file():
        raise DatasetError("arquivo de entrada não encontrado")
    if output_dir.exists():
        raise DatasetError("diretório de saída já existe; escolha um destino novo")

    records: list[tuple[dict[str, Any], str, str, str]] = []
    prompt_groups: dict[str, str] = {}
    record_hashes: set[str] = set()
    dataset_digest = hashlib.sha256()
    with input_path.open("r", encoding="utf-8") as source:
        for line_number, line in enumerate(source, start=1):
            if not line.strip():
                continue
            try:
                record = json.loads(line)
                group, prompt_key, record_key = validate_record(record, dataset_format)
            except (json.JSONDecodeError, DatasetError) as exc:
                raise DatasetError(f"linha {line_number}: {exc}") from None
            previous_group = prompt_groups.setdefault(prompt_key, group)
            if previous_group != group:
                raise DatasetError(f"linha {line_number}: prompt duplicado em split_group diferente (risco de leakage)")
            record_hash = hashlib.sha256(record_key.encode()).hexdigest()
            if record_hash in record_hashes:
                raise DatasetError(f"linha {line_number}: registro duplicado")
            record_hashes.add(record_hash)
            dataset_digest.update(record_key.encode())
            dataset_digest.update(b"\n")
            records.append((record, group, prompt_key, record_hash))
    if not records:
        raise DatasetError("dataset vazio")

    groups = {group for _, group, _, _ in records}
    assignment = split_groups(groups, seed=seed, validation=validation, test=test)
    if output_dir.parent.exists() is False:
        output_dir.parent.mkdir(parents=True, exist_ok=True)
    temp_dir = Path(tempfile.mkdtemp(prefix=f".{output_dir.name}.", dir=output_dir.parent))
    counts = {split: 0 for split in ("train", "validation", "test")}
    group_counts = {split: 0 for split in counts}
    for split in counts:
        group_counts[split] = sum(1 for assigned in assignment.values() if assigned == split)
    try:
        handles = {split: (temp_dir / f"{split}.jsonl").open("w", encoding="utf-8", newline="\n") for split in counts}
        try:
            for record, group, _, _ in records:
                split = assignment[group]
                handles[split].write(canonical(record) + "\n")
                counts[split] += 1
        finally:
            for handle in handles.values():
                handle.close()
        manifest = {
            "format_version": 1,
            "dataset_format": dataset_format,
            "input_sha256": dataset_digest.hexdigest(),
            "seed": seed,
            "ratios_by_group": {"train": 1 - validation - test, "validation": validation, "test": test},
            "records": counts,
            "groups": group_counts,
            "split_group_isolation": True,
            "pii_secret_scan": "passed_basic_patterns_only",
            "warning": "A passing pattern scan is not proof of consent, license compliance, or absence of personal data.",
        }
        (temp_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        os.replace(temp_dir, output_dir)
    except Exception:
        shutil.rmtree(temp_dir, ignore_errors=True)
        raise
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path, help="source JSONL")
    parser.add_argument("--output-dir", required=True, type=Path, help="new directory for split files")
    parser.add_argument("--format", required=True, choices=("sft", "dpo"))
    parser.add_argument("--seed", type=int, default=20261218)
    parser.add_argument("--validation-ratio", type=float, default=0.1)
    parser.add_argument("--test-ratio", type=float, default=0.1)
    args = parser.parse_args()
    try:
        manifest = prepare(args.input, args.output_dir, args.format, args.seed, args.validation_ratio, args.test_ratio)
    except (DatasetError, OSError) as exc:
        print(f"dataset preparation failed: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(manifest, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
