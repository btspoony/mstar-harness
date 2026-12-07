import { assertExecutionSelection, readExecutionAuthority, type ExecutionReadSelection } from "../domains/workflow/execution-read.js";
import type { ExecutionPlanView, ExecutionRead, ExecutionState } from "../domains/workflow/execution-store.js";
import type { StoreContext } from "../kernel/contracts.js";
import { resolveCurrentAuthority } from "../kernel/uow.js";

export { resolveCurrentAuthority };

/** The single execution-source read route. */
export type ExecutionReadRoute = "execution";

/** Resolve the execution-source read route for one control harness. */
export async function resolveExecutionReadRoute(context: StoreContext): Promise<ExecutionReadRoute> {
  return (await resolveCurrentAuthority(context)).route;
}

/** Execution-source read envelope. */
export type ExecutionSourceRead = { route: "execution"; read: ExecutionRead<ExecutionState | ExecutionPlanView> };

/** Read execution state or a single plan view through the ACTIVE execution authority. */
export async function readExecutionSource(
  context: StoreContext,
  selection: ExecutionReadSelection = {},
): Promise<ExecutionSourceRead> {
  const addressed = assertExecutionSelection(selection);
  await resolveExecutionReadRoute(context);
  return { route: "execution", read: await readExecutionAuthority(context, addressed) };
}
