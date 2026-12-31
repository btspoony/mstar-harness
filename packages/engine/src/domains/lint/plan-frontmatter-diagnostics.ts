// see packages/engine/src/kernel/document-schema.ts - accepted plan fields come from the schema SSOT.
import { documentSchema } from "../../kernel/document-schema.js";
import { planQualityBar as kernelPlanQualityBar, type PlanQualityOptions, type PlanQualityResult } from "../../kernel/plan-quality.js";

const PLAN_FIELD_NAMES = [...documentSchema("plan").required, ...documentSchema("plan").optional].map((field) => field.name);

/**
 * why: the kernel quality bar owns validation and stays shared with workflow
 * registration; the lint surface adds the accepted-field list and a concrete
 * recovery to unknown-field diagnostics so `mstar lint --type plan` callers
 * can fix them in one pass.
 */
export function planQualityBar(planText: string, options?: PlanQualityOptions): PlanQualityResult {
  const result = kernelPlanQualityBar(planText, options);
  const accepted = PLAN_FIELD_NAMES.join(", ");
  return {
    ...result,
    violations: result.violations.map((violation) => {
      if (violation.code !== "lint.plan.frontmatter.unknown") return violation;
      const field = /unknown field (\S+)/.exec(violation.message)?.[1] ?? "this field";
      return {
        ...violation,
        message: `${violation.message}; accepted plan fields: ${accepted}`,
        fix: `remove ${field} from the plan front matter, or replace it with one of: ${accepted}`,
      };
    }),
  };
}
