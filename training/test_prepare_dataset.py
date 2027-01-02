import json
import tempfile
import unittest
from pathlib import Path

from prepare_dataset import DatasetError, prepare


def sft(group: str, index: int) -> dict:
    return {
        "messages": [
            {"role": "user", "content": f"Pergunta exclusiva {index}?"},
            {"role": "assistant", "content": f"Resposta verificada {index}."},
        ],
        "metadata": {"source_id": f"source-{index}", "rights": "synthetic", "split_group": group},
    }


class PrepareDatasetTests(unittest.TestCase):
    def write_jsonl(self, path: Path, rows: list[dict]) -> None:
        path.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows), encoding="utf-8")

    def test_reproducible_group_split_and_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / "source.jsonl"
            rows = [sft(f"group-{index}", index) for index in range(20)]
            self.write_jsonl(source, rows)
            first = prepare(source, root / "out-a", "sft", 17, 0.2, 0.2)
            second = prepare(source, root / "out-b", "sft", 17, 0.2, 0.2)
            self.assertEqual(first, second)
            for split in ("train", "validation", "test"):
                self.assertEqual((root / "out-a" / f"{split}.jsonl").read_bytes(), (root / "out-b" / f"{split}.jsonl").read_bytes())
            self.assertEqual(sum(first["records"].values()), 20)
            self.assertTrue(first["split_group_isolation"])
            group_sets = {}
            for split in ("train", "validation", "test"):
                group_sets[split] = {
                    json.loads(line)["metadata"]["split_group"]
                    for line in (root / "out-a" / f"{split}.jsonl").read_text(encoding="utf-8").splitlines()
                }
            self.assertFalse(group_sets["train"] & group_sets["validation"])
            self.assertFalse(group_sets["train"] & group_sets["test"])
            self.assertFalse(group_sets["validation"] & group_sets["test"])

    def test_rejects_same_prompt_across_groups(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            rows = [sft("group-a", 1), sft("group-b", 2)]
            rows[1]["messages"][0]["content"] = rows[0]["messages"][0]["content"]
            self.write_jsonl(root / "source.jsonl", rows)
            with self.assertRaisesRegex(DatasetError, "prompt duplicado"):
                prepare(root / "source.jsonl", root / "out", "sft", 1, 0.1, 0.1)

    def test_rejects_missing_rights_pii_and_secret_patterns(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            bad_rights = sft("a", 1)
            bad_rights["metadata"].pop("rights")
            self.write_jsonl(root / "rights.jsonl", [bad_rights])
            with self.assertRaisesRegex(DatasetError, "metadata.rights"):
                prepare(root / "rights.jsonl", root / "rights-out", "sft", 1, 0.1, 0.1)

            pii = sft("a", 1)
            pii["messages"][0]["content"] = "Contate pessoa@example.com"
            self.write_jsonl(root / "pii.jsonl", [pii])
            with self.assertRaisesRegex(DatasetError, "e-mail/segredo"):
                prepare(root / "pii.jsonl", root / "pii-out", "sft", 1, 0.1, 0.1)

            secret = sft("a", 1)
            secret["messages"][0]["content"] = "bld_live_" + "a" * 40
            self.write_jsonl(root / "secret.jsonl", [secret])
            with self.assertRaisesRegex(DatasetError, "e-mail/segredo"):
                prepare(root / "secret.jsonl", root / "secret-out", "sft", 1, 0.1, 0.1)

    def test_rejects_dpo_identical_preferences_and_existing_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            row = {
                "prompt": [{"role": "user", "content": "Escolha a resposta correta"}],
                "chosen": [{"role": "assistant", "content": "mesma resposta"}],
                "rejected": [{"role": "assistant", "content": " MESMA   RESPOSTA "}],
                "metadata": {"source_id": "review-1", "rights": "consented", "split_group": "group-a"},
            }
            self.write_jsonl(root / "dpo.jsonl", [row])
            with self.assertRaisesRegex(DatasetError, "idênticos"):
                prepare(root / "dpo.jsonl", root / "dpo-out", "dpo", 1, 0.1, 0.1)

            out = root / "existing"
            out.mkdir()
            with self.assertRaisesRegex(DatasetError, "já existe"):
                prepare(root / "dpo.jsonl", out, "dpo", 1, 0.1, 0.1)

    def test_requires_three_groups_for_three_way_split(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.write_jsonl(root / "source.jsonl", [sft("only-a", 1), sft("only-b", 2)])
            with self.assertRaisesRegex(DatasetError, "ao menos 3"):
                prepare(root / "source.jsonl", root / "out", "sft", 1, 0.1, 0.1)


if __name__ == "__main__":
    unittest.main()
