import { z } from "zod";

export const numericComparisonOperatorSchema = z.enum(["gte", "lte", "gt", "lt", "eq", "neq"]);
export type NumericComparisonOperator = z.infer<typeof numericComparisonOperatorSchema>;

export const swappedNumericComparisonOperator: Readonly<Record<NumericComparisonOperator, NumericComparisonOperator>> = {
  gte: "lte", lte: "gte", gt: "lt", lt: "gt", eq: "eq", neq: "neq",
};

export function compareNumeric(left: number, operator: NumericComparisonOperator, right: number): boolean {
  switch (operator) {
    case "gte": return left >= right;
    case "lte": return left <= right;
    case "gt": return left > right;
    case "lt": return left < right;
    case "eq": return left === right;
    case "neq": return left !== right;
  }
}
