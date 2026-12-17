/** The `calculate` tool: exact arithmetic (shared/math/calculator.ts) with errors returned to the model. */
import { calculate, CalcError } from "../../../shared/math/calculator";

export function calculateTool(args: Record<string, unknown>): unknown {
  const expression = typeof args.expression === "string" ? args.expression : "";
  const decimals = typeof args.decimals === "number" ? args.decimals : undefined;
  try {
    return calculate(expression, decimals);
  } catch (err) {
    if (err instanceof CalcError) return { error: `${err.message}. Expression: ${expression}` };
    throw err;
  }
}
