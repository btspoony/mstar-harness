/**
 * Native OpenCode V2 entry point (`@opencode/plugin@2.5.1`, pinned by the
 * package manifest). The installed declarations resolve the effect API as:
 * - `dist/effect/index.d.ts:1`: `Plugin` namespace export;
 * - `dist/effect/plugin.d.ts:62-66`: `Plugin` has `id` and `effect`, and
 *   `Plugin.define(plugin)` is the constructor;
 * - `dist/effect/agent.d.ts:5-14`: `ctx.agent.transform(editor => ...)`, with
 *   `AgentEditor.update(id, fn)` as its upsert operation and
 *   `AgentEditor.default(id)` as its default-agent selection;
 * - `dist/effect/command.d.ts:12-22`: `ctx.command.transform(editor => ...)`,
 *   with `CommandEditor.add(definition)`;
 * - `dist/effect/skill.d.ts:5-14`: `ctx.skill.transform(editor => ...)`, with
 *   `SkillEditor.add(info)`.
 * The tag cross-check is
 * https://github.com/anomalyco/opencode/blob/v2.5.1/packages/plugin/src/effect/plugin.ts.
 * These editor transform calls are the exact 2.5.1 registration surface.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Plugin as NativePlugin, Skill } from "@opencode/plugin/effect";
import type { Context } from "@opencode/plugin/effect/plugin";
import { Effect } from "effect";
import type * as Scope from "effect/Scope";

import {
  loadBundledAgents,
  loadBundledCommands,
  loadBundledSkills,
  projectAgentDefinition,
} from "./assets";
import type { CommandDefinition as AssetCommandDefinition, SkillEntry } from "./assets";
import { defaultStatusLogger } from "./log";
import { registerDispatchGate, registerHooks, registerWriteGate } from "./hooks/mod";

const PLUGIN_ID = "morning-star-harness";

type BundledAssets = {
  agents: Record<string, Record<string, unknown>>;
  commands: Record<string, AssetCommandDefinition>;
  skills: SkillEntry[];
  skillContent: Record<string, string>;
};

/** True when the project or global OpenCode config sets a non-empty string
 * `default_agent`; missing or unparseable config counts as unset. */
export function hasExplicitDefaultAgent(directory?: string): boolean {
  const globalConfigDir = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  const candidates = [
    path.join(directory ?? "", "opencode.json"),
    path.join(globalConfigDir, "opencode", "opencode.json"),
  ];
  return candidates.some((filePath) => {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return false;
      const value = (parsed as Record<string, unknown>).default_agent;
      return typeof value === "string" && value.trim() !== "";
    } catch {
      return false;
    }
  });
}

/** Register a preloaded immutable asset snapshot. Editor callbacks only mutate
 * their in-memory registrations; all package files were read before they run. */
export function registerAssets(
  context: Context,
  assets: BundledAssets,
  deps: { hasExplicitDefaultAgent?: (directory?: string) => boolean } = {},
): Effect.Effect<void, never, Scope.Scope> {
  const explicitDefaultAgent = deps.hasExplicitDefaultAgent ?? hasExplicitDefaultAgent;
  return Effect.gen(function* () {
    yield* context.agent.transform((editor) => {
      for (const [roleId, raw] of Object.entries(assets.agents)) {
        const bundled = projectAgentDefinition(raw);
        editor.update(roleId, (current) => {
          const merged: Record<string, unknown> = { ...current, ...bundled };
          // V2 permission rules are ordered last-match-wins: append the
          // host's existing (user) rules after the bundled defaults so a
          // stricter user rule (e.g. `shell:* = deny`) always wins over a
          // bundled allow. Host permissions are the documented security
          // boundary — bundling must never weaken them.
          const userRules = current.permissions;
          if (Array.isArray(userRules) && userRules.length > 0) {
            merged.permissions = [
              ...(Array.isArray(bundled.permissions) ? bundled.permissions : []),
              ...userRules,
            ];
          }
          Object.assign(current, merged);
        });
      }
      if (
        Object.hasOwn(assets.agents, "orchestrator") &&
        !explicitDefaultAgent(context.location?.directory)
      ) {
        editor.default("orchestrator");
      }
    });

    yield* context.command.transform((editor) => {
      for (const [name, command] of Object.entries(assets.commands)) {
        editor.add({
          name,
          ...(command.description === undefined ? {} : { description: command.description }),
          execute: (input) =>
            Effect.asVoid(context.session.prompt({
              sessionID: input.sessionID,
              text: [command.template, input.prompt.text].filter(Boolean).join("\n\n"),
              files: input.prompt.files,
              agents: command.agent === undefined ? input.prompt.agents : [{ name: command.agent }],
              skills: input.prompt.skills,
              delivery: input.delivery,
            })),
        });
      }
    });

    yield* context.skill.transform((editor) => {
      for (const skill of assets.skills) {
        editor.add({
          id: skill.name as Skill.ID,
          name: skill.name as Skill.Name,
          path: skill.location as Skill.Info["path"],
          content: assets.skillContent[skill.name] ?? "",
        });
      }
    });
  });
}

const plugin = NativePlugin.define({
  id: PLUGIN_ID,
  effect: (context: Context) => {
    const agents = loadBundledAgents();
    const commands = loadBundledCommands();
    const skills = loadBundledSkills();
    const skillContent = Object.fromEntries(
      skills.map((skill) => [skill.name, fs.readFileSync(skill.location, "utf8")]),
    );
    defaultStatusLogger(
      "info",
      `registering ${Object.keys(agents).length} agents, ${Object.keys(commands).length} commands, and ${skills.length} skills`,
    );
    return Effect.gen(function* () {
      yield* registerAssets(context, { agents, commands, skills, skillContent });
      yield* registerHooks(context);
      yield* registerDispatchGate(context);
      yield* registerWriteGate(context);
    });
  },
});

export default plugin;
