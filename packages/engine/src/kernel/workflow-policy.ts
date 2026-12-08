/**
 * `execution_policy.plan_parallelism`: the only values the approved
 * concurrency contract names.
 *
 * Lives in the kernel because BOTH authority routes (ACTIVE DB
 * `execution-policy` transition and the file route) apply the SAME closed set,
 * and the command transport's published `z.enum` must build from it: one rule,
 * one list, no mirror to drift. The kernel surface publishes this tuple as
 * `@mstar-harness/engine/kernel`.
 */
export const PLAN_PARALLELISM_VALUES = ["serial", "parallel"] as const;

export type PlanParallelism = (typeof PLAN_PARALLELISM_VALUES)[number];
