# Security Engineering

Five rules for security-sensitive implementation and review. Each names the protection that earns its place, the decorative substitute it replaces, and a settling test answerable from a read, diff, or short observation.

## 1. Isolate the execution sink

Put untrusted data into a structure the sink interprets as data, rather than trying to recognize and remove dangerous text before execution.

- **Positive target**: parameterized SQL; argv subprocess execution with shell disabled; canonical path containment via `realpath`/`resolve` plus a prefix check; context-aware output escaping; handler-level validation of LLM tool calls against an explicit tool schema and argument constraints.
- **Anti-theater contrast**: string replacement, keyword blacklists, and hand-rolled regexes such as `.replace("<script>", "")`, stripping `../`, or filtering `DROP TABLE` leave equivalent encodings and parser differentials available; prompt-only LLM filtering is an input hint, not tool-execution authority.
- **Settling test**: can one of the sink's alternate encodings or an unlisted dangerous value reach execution while the filter accepts it, or does the sink structurally preserve the data/instruction boundary?

## 2. Fail closed on configuration and errors

Security configuration and verification outcomes are explicit gates: absence or invalidity stops startup or rejects the request.

- **Positive target**: require secrets, tokens, and signing keys through explicit configuration; reject startup or the request when they are missing; propagate or reject authentication, signature-verification, and authorization errors; keep TLS certificate verification and approved crypto algorithms enabled.
- **Anti-theater contrast**: `process.env.JWT_SECRET || "dev-secret"`, catch-all handlers that turn verification failures into anonymous success, disabled TLS verification, and algorithm downgrades produce a green path by discarding the guarantee they claim to provide.
- **Settling test**: with the key absent and with verification made to fail, does the protected operation stop and surface an actionable error rather than succeed with a weaker identity or algorithm?

## 3. Name the trust boundary

Treat every client-controlled value as untrusted input, and place the decision that protects a resource on the server that owns it.

- **Positive target**: keep frontend validation, hidden fields, and client-supplied `role`, `userId`, or `price` as UX hints only; authorize the requested resource server-side for each operation; store passwords with a standard password KDF such as Argon2id, scrypt, or bcrypt.
- **Anti-theater contrast**: client-side checks and authentication without resource-level authorization leave IDOR open; Base64, obfuscation, client-side encryption, and bare `Referer`/`Origin` checks are encoding or caller-controlled metadata rather than proof of authority; raw MD5/SHA-256 password hashes and custom cryptography lack password-hardening or established security properties.
- **Settling test**: can a caller alter client state or replay a request for another user's resource identifier and still obtain access, and does the stored-password construction use a standard password KDF?

## 4. Match the defense to the deployment

Choose stateful controls whose shared state and guarantees exist in the actual runtime topology.

- **Positive target**: use shared, atomic storage for rate limiting and replay protection across stateless, multi-instance, or serverless replicas; if the control intentionally lives in one process, state the single-node boundary and its reset/restart and scaling limits explicitly; keep usability rules tied to demonstrated risk.
- **Anti-theater contrast**: an in-memory `Map` limiter or replay cache gives each replica its own counters and resets on cold start, so it cannot bound aggregate abuse in those topologies; arbitrary password character bans and over-stripping valid special characters add friction without stopping an additional attack.
- **Settling test**: do requests across replicas or after a cold start share the same rate/replay decision, and if not, does the design state that it protects only one node and stop claiming broader coverage?

## 5. Disclose the boundary beyond code

Separate what application code enforces from what requires an external control, and state the prerequisite and residual risk plainly.

- **Positive target**: when a risk needs infrastructure policy, OS sandboxing, network policy, WAF, or KMS, name that prerequisite, owner, and remaining exposure next to the code-layer mitigation; leave the bypassable portion visible rather than presenting a local patch as complete protection.
- **Anti-theater contrast**: prompt-only filters, application allowlists, or argument scrubbing presented as solutions to host, network, or key-management threats give reviewers a false boundary while the stronger control is absent.
- **Settling test**: if the external prerequisite is missing or disabled, does the change report the residual risk and limited coverage, or still claim the risk is solved?

## Enforcement and evidence

Use the strongest applicable carrier from `constraint-ladder.md`; a constraint held only by prose is a residual, not enforcement. Committed-secret pattern scanning belongs to `mstar audit scan secret-scan`. No deterministic check is added here for `shell: true` or disabled TLS verification.
