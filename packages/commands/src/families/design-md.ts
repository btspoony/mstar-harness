import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { refreshAgentsRepoSkillsIndex, seedDesignSystemSkill } from "@mstar-harness/engine/application";
import { commandEnvelopeSchema, refusalEnvelope } from "../envelope.js";
import { resolveCliPath } from "../host-health.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";
import { launchDirectoryRefusal } from "./launch-workspace.js";

const ID = "design-md.init-skill";

function ok(data: unknown): CommandEnvelope {
  return { version: 1, command: ID, status: "ok", code: `${ID}.ok`, exitCode: 0, data };
}

/**
 * Explicit CLI entry for seeding `.agents/skills/design-system/SKILL.md`
 * and refreshing an existing root `AGENTS.md` repo-skills marker block.
 */
export function getDesignMdCommandDefinitions(): readonly CommandDefinition[] {
  return [
    {
      id: ID,
      cli: {
        path: ["design-md", "init-skill"],
        arguments: [],
        options: [
          {
            key: "projectDir",
            flags: "--project-dir <abs>",
            required: false,
            help: "Target repository root (defaults to the invocation workspace directory).",
          },
          {
            key: "force",
            flags: "--force",
            required: false,
            help: "Overwrite an existing .agents/skills/design-system/SKILL.md file.",
          },
        ],
      },
      input: z.object({
        projectDir: z.string().min(1).optional(),
        force: z.boolean().optional(),
      }).strict(),
      output: commandEnvelopeSchema,
      effects: ["read", "write"],
      description: "Seed the read-only, zero-CLI .agents/skills/design-system/SKILL.md template in a repository and refresh an existing root AGENTS.md mstar:repo-skills marker block if present (zero plugin skills, never touches CLAUDE.md).",
      async execute(input: { projectDir?: string; force?: boolean }, context: InvocationContext): Promise<CommandEnvelope> {
        const unnamedRoot = launchDirectoryRefusal(ID, context, {
          fields: [{ field: "projectDir", subject: "the target project directory", value: input.projectDir }],
        });
        if (unnamedRoot !== undefined) return unnamedRoot;

        const targetRoot = input.projectDir === undefined
          ? context.cwd
          : resolveCliPath(input.projectDir, context.cwd);

        if (!fs.existsSync(targetRoot) || !fs.statSync(targetRoot).isDirectory()) {
          return refusalEnvelope({
            command: ID,
            status: "refused",
            code: "design-md.init-skill.invalid-dir",
            exitCode: 1,
            message: `target project directory does not exist or is not a directory: ${targetRoot}`,
            details: { projectDir: targetRoot },
            recovery: "Pass an existing repository root directory to mstar design-md init-skill --project-dir <abs> (add --force to overwrite an existing skill).",
          });
        }

        let seeded;
        try {
          seeded = seedDesignSystemSkill(targetRoot, { force: input.force === true });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message.includes("symlink-refused")) {
            return refusalEnvelope({
              command: ID,
              status: "refused",
              code: "design-md.init-skill.symlink-refused",
              exitCode: 1,
              message,
              details: { projectDir: targetRoot },
              recovery: "Replace the symlink under .agents/skills/design-system with a regular directory/file, then rerun mstar design-md init-skill --project-dir <abs> (add --force to overwrite an existing skill).",
            });
          }
          throw error;
        }

        const agentsIndex = refreshAgentsRepoSkillsIndex(targetRoot);
        const relPath = path.relative(targetRoot, seeded.path).split(path.sep).join("/");
        return ok({
          projectDir: targetRoot,
          path: seeded.path,
          relativePath: relPath,
          created: seeded.created,
          overwritten: seeded.overwritten,
          skipped: seeded.skipped,
          syncCommit: seeded.syncCommit,
          agentsIndexUpdated: agentsIndex.updated,
          agentsIndexReason: agentsIndex.reason,
          agentsIndexSkills: agentsIndex.skills,
          ...(agentsIndex.reason === "markers-missing"
            ? { note: "Root AGENTS.md has no <!-- mstar:repo-skills:start/end --> block; left untouched." }
            : {}),
        });
      },
    },
  ];
}
