from pathlib import Path

import label_guide


def test_guide_survives_number_only_label_rename(tmp_path, monkeypatch):
    guide_file = tmp_path / "LABEL_GUIDE.md"
    guide_file.write_text(
        "# Labels\n\n## 4 - Money and bills/Info\n\nReceipts and statements.\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(label_guide, "GUIDE_FILE", Path(guide_file))
    # Without this the test would read the developer's own LABEL_GUIDE.local.md.
    monkeypatch.setattr(label_guide, "LOCAL_GUIDE_FILE", tmp_path / "absent.md")

    result = label_guide.enrich([
        {"id": "Label_Info", "name": "5 - Money and bills/Info"}
    ])

    assert result[0]["description"] == "Receipts and statements."


def test_local_guide_overrides_the_shipped_example(tmp_path, monkeypatch):
    """A personal taxonomy lives in the gitignored local file and wins when present."""
    shipped = tmp_path / "LABEL_GUIDE.md"
    shipped.write_text("## 1 - Todo\n\nExample description.\n", encoding="utf-8")
    local = tmp_path / "LABEL_GUIDE.local.md"
    local.write_text("## 1 - Todo\n\nMy real description.\n", encoding="utf-8")
    monkeypatch.setattr(label_guide, "GUIDE_FILE", shipped)
    monkeypatch.setattr(label_guide, "LOCAL_GUIDE_FILE", local)

    described = lambda: label_guide.enrich([{"id": "x", "name": "1 - Todo"}])[0]["description"]
    assert described() == "My real description."

    local.unlink()
    assert described() == "Example description."
