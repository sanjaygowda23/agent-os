"""Data processing (roadmap Section 3, Phase 2: "Calculator and data-processing
tools").

Operates on CSV or JSON held in the workspace file sandbox, or passed inline.
Filtering, sorting, aggregating and column selection cover what an agent
usually wants without it having to write code - and without the container
round-trip that tools/code_exec.py needs.
"""

from __future__ import annotations

import csv
import io
import json
import statistics
from typing import Any

from schemas import ToolPermissions
from tools.base import AgentTool, ToolContext, ToolError
from tools.sandbox import SandboxError
from tools.storage import get_storage, normalise_key

MAX_ROWS = 10_000
MAX_RETURNED_ROWS = 200
MAX_INLINE_CHARS = 500_000

OPERATIONS = ("summary", "filter", "sort", "aggregate", "select", "head")
AGGREGATIONS = ("count", "sum", "mean", "median", "min", "max")
COMPARATORS = ("eq", "ne", "gt", "gte", "lt", "lte", "contains")


def _coerce_number(value: Any) -> float | None:
    """CSV gives strings; treat anything numeric-looking as a number."""
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value.strip())
        except ValueError:
            return None
    return None


def _parse_rows(text: str, fmt: str) -> list[dict[str, Any]]:
    if fmt == "json":
        try:
            parsed = json.loads(text)
        except json.JSONDecodeError as error:
            raise ToolError(f"Invalid JSON: {error.msg}") from error

        if isinstance(parsed, dict):
            parsed = [parsed]
        if not isinstance(parsed, list):
            raise ToolError("JSON must be an array of objects, or one object.")
        if any(not isinstance(row, dict) for row in parsed):
            raise ToolError("Every JSON array element must be an object.")

        rows = parsed
    else:
        reader = csv.DictReader(io.StringIO(text))
        if reader.fieldnames is None:
            raise ToolError("CSV has no header row.")
        rows = [dict(row) for row in reader]

    if len(rows) > MAX_ROWS:
        raise ToolError(f"Dataset exceeds the {MAX_ROWS} row limit.")

    return rows


def _compare(actual: Any, comparator: str, expected: Any) -> bool:
    if comparator == "contains":
        return str(expected).lower() in str(actual).lower()

    if comparator in ("eq", "ne"):
        result = str(actual) == str(expected)
        return result if comparator == "eq" else not result

    left = _coerce_number(actual)
    right = _coerce_number(expected)
    if left is None or right is None:
        return False

    return {
        "gt": left > right,
        "gte": left >= right,
        "lt": left < right,
        "lte": left <= right,
    }[comparator]


class DataProcessingTool(AgentTool):
    name = "data_process"
    description = (
        "Filter, sort, aggregate or summarise tabular data (CSV or JSON). "
        "Reads from a workspace file via `path`, or from `content` inline."
    )
    input_schema = {
        "type": "object",
        "properties": {
            "operation": {
                "type": "string",
                "enum": list(OPERATIONS),
                "description": (
                    "summary: row/column overview. filter: keep matching rows. "
                    "sort: order by a column. aggregate: count/sum/mean/median/min/max "
                    "of a column, optionally grouped. select: keep chosen columns. "
                    "head: first N rows."
                ),
            },
            "path": {"type": "string", "description": "Workspace file to read."},
            "content": {"type": "string", "description": "Inline data instead of a file."},
            "format": {"type": "string", "enum": ["csv", "json"], "description": "Defaults to csv."},
            "column": {"type": "string", "description": "Column for sort, filter or aggregate."},
            "comparator": {"type": "string", "enum": list(COMPARATORS)},
            "value": {"description": "Value to compare against when filtering."},
            "aggregation": {"type": "string", "enum": list(AGGREGATIONS)},
            "group_by": {"type": "string", "description": "Column to group an aggregate by."},
            "descending": {"type": "boolean"},
            "limit": {"type": "integer", "description": "Rows to return. Defaults to 20."},
            "columns": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Columns to keep for `select`.",
            },
        },
        "required": ["operation"],
    }
    default_permissions = ToolPermissions(mode="read")
    default_timeout_ms = 20_000

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        operation = input.get("operation")
        if operation not in OPERATIONS:
            raise ToolError(f"`operation` must be one of: {', '.join(OPERATIONS)}")

        rows = self._load(input, context)
        if not rows:
            return {"operation": operation, "rowCount": 0, "rows": []}

        columns = list(rows[0].keys())

        if operation == "summary":
            return self._summary(rows, columns)
        if operation == "head":
            limit = self._limit(input)
            return {"operation": "head", "rowCount": len(rows), "rows": rows[:limit]}
        if operation == "select":
            return self._select(input, rows)
        if operation == "filter":
            return self._filter(input, rows)
        if operation == "sort":
            return self._sort(input, rows)
        return self._aggregate(input, rows)

    # -- input ------------------------------------------------------------

    def _load(self, input: dict[str, Any], context: ToolContext) -> list[dict[str, Any]]:
        fmt = (input.get("format") or "csv").lower()
        if fmt not in ("csv", "json"):
            raise ToolError("`format` must be csv or json.")

        content = input.get("content")
        path = input.get("path")

        if isinstance(content, str) and content.strip():
            if len(content) > MAX_INLINE_CHARS:
                raise ToolError(f"Inline content exceeds {MAX_INLINE_CHARS} characters.")
            return _parse_rows(content, fmt)

        if not path:
            raise ToolError("Provide either `path` or `content`.")

        try:
            key = normalise_key(path)
            raw = get_storage().read(context.workspace_id, key)
        except SandboxError as error:
            raise ToolError(str(error)) from error
        except (FileNotFoundError, IsADirectoryError) as error:
            raise ToolError("File not found.") from error

        # Infer the format from the extension when the caller did not say.
        if not input.get("format") and key.lower().endswith(".json"):
            fmt = "json"

        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError as error:
            raise ToolError("File is not UTF-8 text.") from error

        return _parse_rows(text, fmt)

    def _limit(self, input: dict[str, Any]) -> int:
        limit = input.get("limit", 20)
        if not isinstance(limit, int) or limit < 1:
            raise ToolError("`limit` must be a positive integer.")
        return min(limit, MAX_RETURNED_ROWS)

    def _column(self, input: dict[str, Any], rows: list[dict[str, Any]]) -> str:
        column = input.get("column")
        if not column:
            raise ToolError("`column` is required for this operation.")
        if column not in rows[0]:
            raise ToolError(f"Unknown column '{column}'. Available: {', '.join(rows[0])}")
        return column

    # -- operations -------------------------------------------------------

    def _summary(self, rows: list[dict[str, Any]], columns: list[str]) -> dict[str, Any]:
        profile = []

        for column in columns:
            values = [row.get(column) for row in rows]
            numbers = [n for n in (_coerce_number(v) for v in values) if n is not None]
            entry: dict[str, Any] = {
                "name": column,
                "nonEmpty": sum(1 for v in values if v not in (None, "")),
                "numeric": len(numbers) == len(values) and bool(numbers),
            }
            if entry["numeric"]:
                entry["min"] = min(numbers)
                entry["max"] = max(numbers)
                entry["mean"] = round(statistics.fmean(numbers), 6)
            profile.append(entry)

        return {
            "operation": "summary",
            "rowCount": len(rows),
            "columns": profile,
            "sample": rows[:5],
        }

    def _select(self, input: dict[str, Any], rows: list[dict[str, Any]]) -> dict[str, Any]:
        wanted = input.get("columns")
        if not isinstance(wanted, list) or not wanted:
            raise ToolError("`columns` must be a non-empty array for select.")

        missing = [c for c in wanted if c not in rows[0]]
        if missing:
            raise ToolError(f"Unknown columns: {', '.join(missing)}")

        limit = self._limit(input)
        return {
            "operation": "select",
            "rowCount": len(rows),
            "rows": [{c: row.get(c) for c in wanted} for row in rows[:limit]],
        }

    def _filter(self, input: dict[str, Any], rows: list[dict[str, Any]]) -> dict[str, Any]:
        column = self._column(input, rows)
        comparator = input.get("comparator", "eq")
        if comparator not in COMPARATORS:
            raise ToolError(f"`comparator` must be one of: {', '.join(COMPARATORS)}")

        if "value" not in input:
            raise ToolError("`value` is required for filter.")

        matched = [row for row in rows if _compare(row.get(column), comparator, input["value"])]
        limit = self._limit(input)

        return {
            "operation": "filter",
            "rowCount": len(matched),
            "rows": matched[:limit],
            "truncated": len(matched) > limit,
        }

    def _sort(self, input: dict[str, Any], rows: list[dict[str, Any]]) -> dict[str, Any]:
        column = self._column(input, rows)
        descending = bool(input.get("descending"))

        def key(row: dict[str, Any]):
            number = _coerce_number(row.get(column))
            # Numbers sort before strings, consistently, instead of raising on
            # a mixed column.
            return (0, number, "") if number is not None else (1, 0.0, str(row.get(column, "")))

        ordered = sorted(rows, key=key, reverse=descending)
        limit = self._limit(input)

        return {
            "operation": "sort",
            "rowCount": len(ordered),
            "rows": ordered[:limit],
        }

    def _aggregate(self, input: dict[str, Any], rows: list[dict[str, Any]]) -> dict[str, Any]:
        aggregation = input.get("aggregation", "count")
        if aggregation not in AGGREGATIONS:
            raise ToolError(f"`aggregation` must be one of: {', '.join(AGGREGATIONS)}")

        group_by = input.get("group_by")
        if group_by and group_by not in rows[0]:
            raise ToolError(f"Unknown column '{group_by}'.")

        column = None if aggregation == "count" else self._column(input, rows)

        def compute(subset: list[dict[str, Any]]) -> Any:
            if aggregation == "count":
                return len(subset)

            numbers = [
                n for n in (_coerce_number(row.get(column)) for row in subset) if n is not None
            ]
            if not numbers:
                return None

            if aggregation == "sum":
                return round(sum(numbers), 6)
            if aggregation == "mean":
                return round(statistics.fmean(numbers), 6)
            if aggregation == "median":
                return round(statistics.median(numbers), 6)
            return min(numbers) if aggregation == "min" else max(numbers)

        if not group_by:
            return {
                "operation": "aggregate",
                "aggregation": aggregation,
                "column": column,
                "value": compute(rows),
                "rowCount": len(rows),
            }

        groups: dict[str, list[dict[str, Any]]] = {}
        for row in rows:
            groups.setdefault(str(row.get(group_by, "")), []).append(row)

        return {
            "operation": "aggregate",
            "aggregation": aggregation,
            "column": column,
            "groupBy": group_by,
            "groups": [
                {"key": key, "value": compute(subset), "rowCount": len(subset)}
                for key, subset in sorted(groups.items())
            ],
        }
