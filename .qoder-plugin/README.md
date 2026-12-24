# Morning Star Harness for Qoder

Morning Star provides role-based workflows, skills, commands, and subagents for Qoder. In Qoder Desktop, import the ZIP through **Extensions → Plugins → Add Plugins → Import plugin**. In Qoder CLI, extract the ZIP into a directory, run `qoder plugins install <directory>`, and reload with `/plugins reload`.

Select `/morning-star-harness:orche` for cross-session orchestration, `/morning-star-harness:pm` (or `:pm-iteration`) for coordinated delivery, `/morning-star-harness:mgr` for persistent multi-`drt` work, or `/morning-star-harness:drt` for one bounded task; the 11 direct commands live under `commands/`. Qoder loads plugin roles as `morning-star-harness:<role-id>`. Manage or uninstall the plugin through **Extensions → Installed**, or use `qoder plugins uninstall morning-star-harness` in the CLI.

Node.js at the floor declared in `packages/cli/package.json#engines`, and `npx`, must be available on PATH. Install the matching CLI globally with `npm install -g @mstar-harness/cli@<version>`, replacing `<version>` with this plugin's version (without the leading `v`); coordinated workflows invoke `mstar` from PATH. The packaged MCP server uses that same CLI version and may require network access to the npm registry. Qoder's packaged hooks live under `.qoder-plugin/hooks/` and are process backstops; their execution depends on the host environment. Qoder does not enforce the shared role shells' host-specific permission maps.

The package contains shared skills and their Qoder host adapter; host-specific references for other clients are omitted. The plugin uses no accounts or credentials of its own.
