from pathlib import Path

import label_guide


def test_guide_survives_number_only_label_rename(tmp_path, monkeypatch):
    guide_file = tmp_path / "LABEL_GUIDE.md"
    guide_file.write_text(
        "# Labels\n\n## 4 - Money and bills/Info\n\nReceipts and statements.\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(label_guide, "GUIDE_FILE", Path(guide_file))

    result = label_guide.enrich([
        {"id": "Label_Info", "name": "5 - Money and bills/Info"}
    ])

    assert result[0]["description"] == "Receipts and statements."
