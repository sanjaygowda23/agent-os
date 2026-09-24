"""Calculator (roadmap Section 3, Phase 2: "Calculator and data-processing tools").

Evaluated by walking a parsed AST with an explicit allowlist of node types and
functions. `eval` is never called on model-supplied text - it would hand an
agent arbitrary code execution in the runtime process, which Section 7 forbids
outright ("never expose unrestricted host access"). Code that genuinely needs
to run goes to tools/code_exec.py, in a container.
"""

from __future__ import annotations

import ast
import math
import operator
from typing import Any, Callable

from schemas import ToolPermissions
from tools.base import AgentTool, ToolContext, ToolError

# Caps an expression like 9**9**9, which would hang the process before any
# timeout could fire.
MAX_EXPRESSION_CHARS = 500
MAX_EXPONENT = 1000

_BINARY_OPS: dict[type[ast.operator], Callable[[Any, Any], Any]] = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
}

_UNARY_OPS: dict[type[ast.unaryop], Callable[[Any], Any]] = {
    ast.UAdd: operator.pos,
    ast.USub: operator.neg,
}

_FUNCTIONS: dict[str, Callable[..., Any]] = {
    "abs": abs,
    "round": round,
    "min": min,
    "max": max,
    "sum": sum,
    "sqrt": math.sqrt,
    "floor": math.floor,
    "ceil": math.ceil,
    "log": math.log,
    "log2": math.log2,
    "log10": math.log10,
    "exp": math.exp,
    "sin": math.sin,
    "cos": math.cos,
    "tan": math.tan,
    "atan": math.atan,
    "degrees": math.degrees,
    "radians": math.radians,
    "pow": math.pow,
}

_CONSTANTS: dict[str, float] = {"pi": math.pi, "e": math.e, "tau": math.tau}


def _evaluate(node: ast.AST) -> Any:
    if isinstance(node, ast.Expression):
        return _evaluate(node.body)

    if isinstance(node, ast.Constant):
        if isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
            return node.value
        raise ToolError("Only numeric literals are allowed.")

    if isinstance(node, ast.BinOp):
        handler = _BINARY_OPS.get(type(node.op))
        if handler is None:
            raise ToolError(f"Unsupported operator: {type(node.op).__name__}")

        left = _evaluate(node.left)
        right = _evaluate(node.right)

        if isinstance(node.op, ast.Pow) and abs(right) > MAX_EXPONENT:
            raise ToolError(f"Exponent is too large (limit {MAX_EXPONENT}).")

        try:
            return handler(left, right)
        except ZeroDivisionError as error:
            raise ToolError("Division by zero.") from error

    if isinstance(node, ast.UnaryOp):
        handler = _UNARY_OPS.get(type(node.op))
        if handler is None:
            raise ToolError(f"Unsupported unary operator: {type(node.op).__name__}")
        return handler(_evaluate(node.operand))

    if isinstance(node, ast.Call):
        if not isinstance(node.func, ast.Name):
            raise ToolError("Only direct calls to allowed functions are supported.")

        function = _FUNCTIONS.get(node.func.id)
        if function is None:
            raise ToolError(f"Unknown function: {node.func.id}")
        if node.keywords:
            raise ToolError("Keyword arguments are not supported.")

        return function(*[_evaluate(argument) for argument in node.args])

    if isinstance(node, ast.Name):
        if node.id in _CONSTANTS:
            return _CONSTANTS[node.id]
        raise ToolError(f"Unknown name: {node.id}")

    if isinstance(node, (ast.List, ast.Tuple)):
        # So sum([1,2,3]) and max(1,2) both work.
        return [_evaluate(element) for element in node.elts]

    raise ToolError(f"Unsupported expression element: {type(node).__name__}")


class CalculatorTool(AgentTool):
    name = "calculator"
    description = (
        "Evaluate a mathematical expression. Supports + - * / // % **, "
        "parentheses, and functions such as sqrt, log, sin, round, min, max, sum. "
        "Constants: pi, e, tau."
    )
    input_schema = {
        "type": "object",
        "properties": {
            "expression": {
                "type": "string",
                "description": "The expression to evaluate, e.g. (1 + 2) * sqrt(16)",
            }
        },
        "required": ["expression"],
    }
    default_permissions = ToolPermissions(mode="read")
    default_timeout_ms = 5_000

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        expression = (input.get("expression") or "").strip()

        if not expression:
            raise ToolError("`expression` is required.")
        if len(expression) > MAX_EXPRESSION_CHARS:
            raise ToolError(f"Expression exceeds {MAX_EXPRESSION_CHARS} characters.")

        try:
            tree = ast.parse(expression, mode="eval")
        except SyntaxError as error:
            raise ToolError(f"Could not parse the expression: {error.msg}") from error

        value = _evaluate(tree)

        if isinstance(value, float) and (math.isnan(value) or math.isinf(value)):
            raise ToolError("Result is not a finite number.")

        return {"expression": expression, "result": value}
