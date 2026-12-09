# The Linear MCP server

Open when the host's Linear tool set must be configured, or a mirror run reports no `mcp__linear__*` tools even after `mcp__linear__load_tools`.

## The standard server

- Endpoint: `https://mcp.linear.app/mcp` over streamable HTTP; the host's Linear connector owns its authorization.
- The hosted server's read-only variant (`/mcp/readonly`) exists for read-only work; the mirror's create/update steps need the read-write endpoint.
- The tool list is NOT versioned upstream: discover tool names and arguments at runtime from the live tool list; never hardcode them. Tools appear as `mcp__linear__<tool>` on MCP hosts.

## DSH specifics

- dsh ships the native connector `@deepseek-ai/dsh-linear` (bundle patch row `id: linear`), which registers the `linear` server through the shared `mcpManager` with the fixed OAuth credential `mcp-client/linear`. mstar declares no Linear row and holds no Linear token.
- Install it into the profile (`dsh plugin --profile <profile> add @deepseek-ai/dsh-linear`), enable it, then **Connect Linear** on the Plugins page; sign-out lives there too. A profile must hold exactly one `linear` server.
- With `toolLoading: on-demand` (the default), the live list shows only `mcp__linear__load_tools`; load the tools through it before concluding Linear is unconfigured.
- Only an absent or disabled connector means unconfigured: install/enable it and Connect Linear — there is no mstar-owned fallback. A headless profile does not activate it (it needs `mcpManager`).
