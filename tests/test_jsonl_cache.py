import json

import jsonl_cache


def _append(path, record):
    with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps(record) + "\n")


def test_reuses_parsed_records_until_the_file_changes(tmp_path):
    path = tmp_path / "history.jsonl"
    _append(path, {"id": "1"})
    first = jsonl_cache.read_records(path)
    assert jsonl_cache.read_records(path) is first  # no re-parse

    _append(path, {"id": "2"})
    assert [r["id"] for r in jsonl_cache.read_records(path)] == ["1", "2"]


def test_skips_blank_and_corrupt_lines_and_handles_a_missing_file(tmp_path):
    path = tmp_path / "history.jsonl"
    assert jsonl_cache.read_records(path) == []

    path.write_text('{"id": "ok"}\n\nnot json\n', encoding="utf-8")
    assert jsonl_cache.read_records(path) == [{"id": "ok"}]
