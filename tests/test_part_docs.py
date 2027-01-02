"""#207: the docs say an approved part stays on your computer until you publish it."""

from pathlib import Path

REPO = Path(__file__).resolve().parents[1]


def doc(name):
    return " ".join((REPO / name).read_text(encoding="utf-8").split())


def test_security_says_publishing_takes_your_choice():
    assert "**An approved part** stays on your computer" in doc("SECURITY.md")
    assert "by itself when you approve" not in doc("SECURITY.md")


def test_architecture_says_a_kept_part_can_be_removed():
    assert "only kept can be removed" in doc("ARCHITECTURE.md")


def test_no_doc_says_every_approved_part_waits_to_merge():
    for name in ("ARCHITECTURE.md", "docs/CONFIG.md", "docs/OPERATIONS.md"):
        assert "approved parts waiting to merge" not in doc(name), name
