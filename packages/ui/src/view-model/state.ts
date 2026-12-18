/**
 * The single absence-state resolver (IA `information-architecture.md` §5).
 *
 * Five arms, and every screen renders one of them for every member it shows —
 * screens never decide an absence themselves. The distinctions the arms protect:
 *
 *  - `not-applicable` — the subject does not resolve (no such record, no binding).
 *  - `absent`          — the subject resolves but declares no such concept.
 *  - `empty`           — the read succeeded and the collection is genuinely empty.
 *  - `unavailable`     — the read failed; the reason is the store's own message.
 *  - `loading`         — a transport phase, NOT a subject state, and it borrows
 *                        none of the four copies.
 *
 * `populated` is the default case, not a fifth absence arm.
 *
 * see docs/specs/architecture/store-authority.md
 */
import type { OverviewMember } from "@mstar-harness/engine/application";

/** The arm a screen renders. */
export type Resolved<T> =
  | { readonly kind: "loading" }
  | { readonly kind: "populated"; readonly value: T }
  | { readonly kind: "empty" }
  | { readonly kind: "absent" }
  | { readonly kind: "not-applicable"; readonly reason: string }
  | { readonly kind: "unavailable"; readonly reason: string };

/** A read phase the transport reports; never one of the four subject states. */
export type ReadPhase = "loading" | "loaded";

/**
 * What `null` means for this subject when the read succeeded with no value.
 *
 * The read model says `read` + `data: null` is "the authority answered and it
 * has nothing here", which is `absent` when the subject *declares no such
 * concept* (an iteration with no compass row) and `empty` when the subject owns
 * a collection that happens to hold nothing. The caller states which, because
 * only the screen knows which concept it asked about.
 */
export type NullMeaning = "absent" | "empty";

/** How to resolve one member. */
export type ResolveOptions<T> = {
  /** The transport's read phase. `loading` wins over everything. */
  readonly phase?: ReadPhase;
  /** What a successful read carrying no value means for this subject. */
  readonly whenNull: NullMeaning;
  /**
   * Optional emptiness test for a non-null value: a list is `empty` when it has
   * no rows even though the read succeeded. Omit for a value that cannot be
   * empty (a single record).
   */
  readonly isEmpty?: (value: T) => boolean;
  /** Whether the payload lives in the execution projection. Default `false`: the store-backed views (issues, milestones) answer successful envelopes with `generation: null`, and vetoing those made a working read render as `unavailable` everywhere. The views whose rows come *from* the projection set this, and keep the veto. see docs/specs/architecture/store-authority.md */
  readonly requiresProjection?: boolean;
  /**
   * Which arm an empty collection earns. Defaults to `empty`; a caller whose
   * domain distinguishes "nothing matched" from "this store attributes nothing
   * here" passes `absent` — the decision stays in the resolver, the judgement
   * stays in the caller.
   */
  readonly whenEmpty?: NullMeaning;
};

/**
 * Resolve one aggregate member. This is the only place the four absence states
 * are decided.
 *
 * `loading` is checked first and returns before the member is inspected: a
 * pending read has no subject state yet, and reporting `empty` while loading
 * would be a claim the transport has not made.
 */
export function resolveMember<T>(member: OverviewMember<T>, options: ResolveOptions<T>): Resolved<T> {
  if ((options.phase ?? "loaded") === "loading") return { kind: "loading" };

  switch (member.state) {
    case "unavailable":
      return { kind: "unavailable", reason: member.reason };
    case "read": {
      const value = member.data;
      // `read` with a null payload: the authority answered and holds nothing.
      if (value === null) return { kind: options.whenNull };
      if (options.isEmpty !== undefined && options.isEmpty(value)) return { kind: options.whenEmpty ?? "empty" };
      return { kind: "populated", value };
    }
  }
}

/** How to resolve a member whose subject may not exist at all. */
export type SubjectResolveOptions<T> = ResolveOptions<T> & {
  /**
   * Whether the subject this member belongs to resolves. `false` means "there is
   * no such subject here" — an unbound session — and it is what separates
   * `not-applicable` from `absent`.
   * see packages/ui/design-system/prototype.html
   */
  readonly subjectResolves: boolean;
  /** The subject-level reason, used when it does not resolve. */
  readonly unresolvedReason: string;
};

/**
 * Resolve a member whose subject may be missing entirely.
 *
 * This exists so `not-applicable` has exactly ONE decision point. It is not a
 * null meaning (`NullMeaning` is `absent` / `empty`): a read that answers `null`
 * says nothing about whether the subject exists, and a caller that decided that
 * question itself would become a second authority — which is how the same screen
 * ends up calling the same state two different things.
 *
 * Precedence, and the reason for it:
 *
 *   1. `loading` — a pending read has no subject state yet, so it borrows none.
   *   2. the member's own arm — when the read itself says `unavailable`, that
   *      answer wins; the subject test cannot override a statement the store
   *      already made.
 *   3. the subject test — an un-resolved subject is `not-applicable` for a
 *      *successful* read, because "there is nothing here" and "this thing does
 *      not exist" are different facts.
 *   4. the ordinary null / emptiness rules.
 */
export function resolveSubjectMember<T>(
  member: OverviewMember<T> | { readonly state: "not-applicable"; readonly reason: string },
  options: SubjectResolveOptions<T>,
): Resolved<T> {
  if ((options.phase ?? "loaded") === "loading") return { kind: "loading" };
  if (member.state === "not-applicable") return { kind: "not-applicable", reason: member.reason };
  if (member.state !== "read") return resolveMember(member, options);
  if (!options.subjectResolves) return { kind: "not-applicable", reason: options.unresolvedReason };
  return resolveMember(member, options);
}

/**
 * Resolve a plain envelope read (the `ReadEnvelope` views: issues, workflows,
 * iterations, milestones) into the same arms.
 *
 * This exists so a screen does not need two resolvers: a view that answers with
 * a DTO directly is expressed as a `read` member with its projection-derived
 * state, and everything downstream is identical. A projection with no valid
 * generation promotes the whole read to `unavailable` — a projected view with no
 * rows to show must not report `empty`, which would claim the store is idle.
 */
export function resolveRead<T>(
  read: { readonly data: T; readonly projection: { readonly generation: number | null } },
  options: ResolveOptions<T>,
): Resolved<T> {
  const requiresProjection = options.requiresProjection ?? false;
  if ((options.phase ?? "loaded") === "loading") return { kind: "loading" };
  // A host mapping that omits the projection or the payload must reach the
  // promised `unavailable` arm, not throw inside a renderer. The types say these
  // are present; a transport boundary is exactly where that stops being true.
  if (read?.projection === undefined) {
    return { kind: "unavailable", reason: "the read envelope carries no projection" };
  }
  // Only a read whose rows *live in* the projection may be vetoed by a missing
  // generation. The store-backed views (issues, milestones) answer successful
  // envelopes with `generation: null` — treating that as a failure made a working
  // read render as unavailable everywhere. see docs/specs/architecture/store-authority.md
  if (requiresProjection && read.projection.generation === null) {
    return { kind: "unavailable", reason: "the execution projection has no valid generation" };
  }
  if (read.data === undefined) {
    return { kind: "unavailable", reason: "the read envelope carries no payload" };
  }
  const value = read.data;
  if (value === null) return { kind: options.whenNull };
  if (options.isEmpty !== undefined && options.isEmpty(value)) return { kind: options.whenEmpty ?? "empty" };
  return { kind: "populated", value };
}

/** How to resolve a single-record read. */
export type RecordResolveOptions = {
  /** The transport's read phase. */
  readonly phase?: ReadPhase;
  /**
   * The reason to state when the read failed. It is used for the `unavailable`
   * arm only — never for a `null` payload, which is `absent`.
   */
  readonly unavailableReason: string;
  /**
   * Whether the payload lives in the execution projection.
   *
   * Default `false`: most reads are store-backed and answer successful envelopes with
   * `generation: null`. Only the views whose rows come *from* the projection
   * (workflows, iterations and their details) set this, and for them a missing
   * generation still means `unavailable`.
   */
  readonly requiresProjection?: boolean;
};

/**
 * Resolve a single-record read (`data: T | null` plus the projection disclosure).
 *
 * **`null` means absent, everywhere.** A failed read answers `unavailable` with
 * the store's reason; the engine guarantees that arm, so `null` cannot also mean
 * "could not read". An earlier revision of this function read `null` as
 * `unavailable`, which left the package answering the same fact two ways
 * (`roadmapFeatureArm` said absent, this said unavailable) with both answers
 * pinned by tests — the correction is what makes one fact have one answer.
 *
 * The failure arms that remain are the projection with no generation and a
 * transport error, both of which resolve to `unavailable` *before* the payload is
 * inspected, so a real failure can never be mistaken for an absence.
 */
export function resolveRecord<T>(
  read: { readonly data: T | null; readonly projection: { readonly generation: number | null } },
  options: RecordResolveOptions,
): Resolved<T> {
  if ((options.phase ?? "loaded") === "loading") return { kind: "loading" };
  // Same boundary guard as `resolveRead`: a malformed envelope is a failure, and
  // a failure is the `unavailable` arm — not a thrown renderer.
  if (read?.projection === undefined) {
    return { kind: "unavailable", reason: options.unavailableReason };
  }
  if ((options.requiresProjection ?? false) && read.projection.generation === null) {
    return { kind: "unavailable", reason: options.unavailableReason };
  }
  // A host mapping that omits the payload is a failure to state, not an absence:
  // `undefined` is not `null`, and treating it as a value would hand a record
  // screen `populated(undefined)`, which throws on first property access.
  if (read.data === undefined) return { kind: "unavailable", reason: options.unavailableReason };
  if (read.data === null) return { kind: "absent" };
  return { kind: "populated", value: read.data };
}

/**
 * The copy key family one absent arm maps to. The four states own four families
 * (IA §5 rule 5) and `populated` owns none — a generic "no data" key is the exact
 * defect the families prevent, so there is no fallback arm here.
 */
export function absenceCopyFamily(arm: Resolved<unknown>["kind"]): string | null {
  switch (arm) {
    case "not-applicable":
      return "state.not-applicable";
    case "absent":
      return "state.absent";
    case "empty":
      return "state.empty";
    case "unavailable":
      return "state.unavailable";
    default:
      return null;
  }
}

/** Whether an arm is one of the four absence states (as opposed to data/loading). */
export function isAbsence(arm: Resolved<unknown>["kind"]): boolean {
  return absenceCopyFamily(arm) !== null;
}
