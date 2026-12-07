from __future__ import annotations

import importlib.metadata
import re
import tomllib
from pathlib import Path

import datafor
from datafor._transport import USER_AGENT

ROOT = Path(__file__).resolve().parent.parent


def test_version_is_defined_once_and_used_by_pyproject() -> None:
    pyproject = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    assert "version" not in pyproject["project"]
    assert "version" in pyproject["project"]["dynamic"]
    assert pyproject["tool"]["hatch"]["version"]["path"] == "src/datafor/_version.py"

    source = (ROOT / "src" / "datafor" / "_version.py").read_text(encoding="utf-8")
    match = re.fullmatch(r'__version__ = "([^"]+)"\n', source)
    assert match is not None
    assert match.group(1) == datafor.__version__


def test_installed_metadata_matches() -> None:
    assert importlib.metadata.version("datafor") == datafor.__version__


def test_user_agent_uses_the_version() -> None:
    assert USER_AGENT == f"datafor-python/{datafor.__version__}"


def test_changelog_has_the_version() -> None:
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    assert re.search(rf"^## {re.escape(datafor.__version__)}\b", changelog, re.MULTILINE)
