/**
 * CLI dashboard asset entry point — `bun run packages/cli/scripts/build-web.ts`.
 *
 * The dashboard bundle and its generated module are owned by
 * `@mstar-harness/commands` together with the server that serves them, so this
 * entry delegates to that package's generator. The CLI's `typecheck:src` runs it
 * before tsc so a fresh checkout materializes the generated module first.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const generator = path.join(cliRoot, "../commands/src/dashboard/build-web.ts");
const proc = Bun.spawnSync(["bun", "run", generator, ...process.argv.slice(2)], {
  cwd: cliRoot,
  stdio: ["inherit", "inherit", "inherit"],
});
process.exit(proc.exitCode ?? 1);
