import type { ReviewInlineComment, ReviewThreadFacts } from "@mstar-harness/engine/review-qc";
import type { CommandEnvelope, InvocationContext } from "../types.js";

/**
 * The forge seams `pr merge-gate` and `pr-review post` plug into, kept in a
 * domain-free module: the catalogue may register or look a provider up without
 * initializing `review-qc`, and both command families share ONE registry
 * instance (registration and lookup stay byte-for-byte the API they were).
 */
export interface MergeGateThreadPage {
  threads: ReviewThreadFacts[];
  hasNextPage: boolean;
  endCursor: string | null;
  readable: boolean;
  headRefOid: string | null;
}

/** Either the value the gate consumes, or the refusal envelope it returns unchanged. */
export type MergeGateOutcome<T> = { ok: true; value: T } | { ok: false; refusal: CommandEnvelope };

/**
 * A named forge adapter for the merge gate. `resolve` proves the requested
 * pull request exists, reports the head the enumeration pins and the
 * coordinate `threads` reads from; `threads` returns one parsed page. Head
 * pinning, pagination, the confirmation record and the decision all stay in
 * the gate — provider-neutral.
 */
export interface MergeGateProvider {
  resolve(input: { pr: number; requested: string }, context: InvocationContext): Promise<MergeGateOutcome<{ head: string; host: string; owner: string; repo: string }>>;
  threads(input: { host: string; owner: string; repo: string; pr: number; after: string | null }, context: InvocationContext): Promise<MergeGateOutcome<MergeGateThreadPage>>;
}

export type ReviewPostFailure =
  | { cause: "unauthorized"; detail: string }
  | { cause: "wrong-target"; detail: string }
  | { cause: "diff-unavailable"; detail: string }
  | { cause: "rejected"; detail: string; status: number }
  | { cause: "unknown-outcome"; detail: string; commitId: string };

export interface ReviewPublisher {
  // see packages/engine/src/prreview.ts
  // `resolve` returns the raw pr-view fields — planReviewPost is the only URL
  // and head validator, so a malformed view keeps its plan error, and a
  // resolved URL pointing at another PR is the command's wrong-target.
  resolve(input: { pr: number }, context: InvocationContext):
    Promise<MergeGateOutcome<{ url: string; head: string; base: string }>>;
  diff(input: { host: string; owner: string; repo: string; base: string; head: string }, context: InvocationContext):
    Promise<{ ok: true; value: string } | { ok: false; failure: ReviewPostFailure }>;
  postReview(input: { host: string; owner: string; repo: string; pr: number; commitId: string;
                      body: string; comments: readonly ReviewInlineComment[] }, context: InvocationContext):
    Promise<{ ok: true; value: { reviewUrl: string } } | { ok: false; failure: ReviewPostFailure }>;
}

export const mergeGateProviders = new Map<string, MergeGateProvider>();

/** why: the seam exists so a second forge — or a test fixture — plugs in by id; production registers GitHub only. */
export function registerMergeGateProvider(id: string, provider: MergeGateProvider): void {
  mergeGateProviders.set(id, provider);
}

/**
 * Install the built-in adapter only where nothing is registered yet: a caller
 * that registered its own `github` provider BEFORE the execution half first
 * loads keeps it (built-ins never override an existing registration).
 */
export function ensureMergeGateProvider(id: string, provider: MergeGateProvider): void {
  if (!mergeGateProviders.has(id)) mergeGateProviders.set(id, provider);
}


export const reviewPublishers = new Map<string, ReviewPublisher>();

/** why: the seam exists so a second forge — or a test fixture — plugs in by id; production registers GitHub only. */
export function registerReviewPublisher(id: string, publisher: ReviewPublisher): void {
  reviewPublishers.set(id, publisher);
}

/** Install the built-in publisher only where nothing is registered yet (default-before-override). */
export function ensureReviewPublisher(id: string, publisher: ReviewPublisher): void {
  if (!reviewPublishers.has(id)) reviewPublishers.set(id, publisher);
}

/** The publisher registered under `id`, or undefined for the unsupported-provider refusal. */
export function reviewPublisherFor(id: string): ReviewPublisher | undefined {
  return reviewPublishers.get(id);
}

/** Registered ids, for the unsupported-provider refusal's `details.registered`. */
export function registeredReviewPublisherIds(): readonly string[] {
  return [...reviewPublishers.keys()];
}
