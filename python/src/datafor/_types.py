"""Response shapes of the datafor.dev API, as TypedDicts.

Responses are plain ``dict`` objects; these types only describe them for editors
and type checkers.
"""

from typing import Any, NotRequired, TypedDict

__all__ = [
    "RunResult",
    "RunAccepted",
    "RunStatus",
    "ScriptDefinition",
    "ScriptParam",
]


class RunResult(TypedDict):
    """A finished run: ``POST /v1/run`` answered 200."""

    correlation_id: str
    """ID of this run."""
    transaction_id: str
    """ID of the credit charge for this run."""
    script_name: str
    cost: float
    """Credits charged."""
    result: Any
    """The script's output."""
    balance_after: float
    """Credit balance after the charge."""


class RunAccepted(TypedDict):
    """A run started with ``run_async=True``: ``POST /v1/run`` answered 202.

    Poll it with ``client.runs.retrieve(correlation_id)`` or wait for it with
    ``client.runs.wait(correlation_id)``.
    """

    correlation_id: str
    status: str
    """``"pending"``."""
    balance_after: float
    """Credit balance after the hold for this run."""
    transaction_id: NotRequired[str]
    script_name: NotRequired[str]
    cost: NotRequired[float]
    """Credits held for this run (the most it can cost)."""


class RunStatus(TypedDict):
    """Status of a run: ``GET /v1/runs/{correlation_id}``.

    ``status`` is ``"pending"``, ``"running"``, ``"completed"`` or ``"failed"``.
    ``result`` is present once the run completed, ``error_message`` once it failed.
    """

    correlation_id: str
    status: str
    script_name: str
    logs: NotRequired[list[dict[str, Any]]]
    result: NotRequired[Any]
    error_message: NotRequired[str]


class ScriptParam(TypedDict):
    """One parameter of a script, as listed by ``GET /v1/scripts``."""

    name: str
    type: str
    """``"string"``, ``"integer"``, ``"number"`` or ``"boolean"``."""
    required: bool
    description: str
    enum: NotRequired[list[str]]
    default: NotRequired[str | int | float | bool]
    minimum: NotRequired[float]
    maximum: NotRequired[float]
    format: NotRequired[str]


class ScriptDefinition(TypedDict):
    """A script with its parameters and credit cost, from ``GET /v1/scripts``."""

    name: str
    description: str
    credits_per_request: float
    """Credits per billed request with default params."""
    cost_per_run: float
    """The most a run with default params costs."""
    billing: str
    """What one billed request is for this script."""
    params: list[ScriptParam]
    timeout_ms: NotRequired[int]
