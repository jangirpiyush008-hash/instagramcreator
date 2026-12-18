// Pure status transitions for one creator after one bio check.
//
// Invariants:
//  - A failed / unavailable check never changes link_state, so it can
//    never produce a removal.
//  - A removal requires `removal_confirmations` consecutive SUCCESSFUL
//    checks with no Relay link (default 2), to absorb provider glitches
//    that return a profile without its link-in-bio.
//  - Events are only emitted on transitions, so a creator who stays
//    ACTIVE or NOT ADDED does not produce an event every cycle.

import type { BioCheckResult } from "./bio-provider";
import { primaryRelayLink } from "./relay";
import type { CheckOutcome, CreatorStatus, EventType, MonitoredCreator, MonitoringSettings } from "./types";

export interface PendingEvent {
  event_type: EventType;
  from_status: CreatorStatus | null;
  to_status: CreatorStatus | null;
  lafetch_username: string | null;
  relay_url: string | null;
  previous_lafetch_username: string | null;
  previous_relay_url: string | null;
  last_confirmed_at: string | null;
  details: Record<string, unknown>;
}

export interface TransitionResult {
  patch: Partial<MonitoredCreator>;
  events: PendingEvent[];
  outcome: CheckOutcome;
  lafetchUsername: string | null;
  relayUrl: string | null;
}

const HOUR = 3600_000;

/** Back-off for failed checks: 15 min, 1 h, 4 h, then normal frequency. */
export function retryDelayMs(consecutiveFailures: number, settings: Pick<MonitoringSettings, "max_retries" | "check_frequency_hours">): number {
  const steps = [0.25, 1, 4];
  if (consecutiveFailures <= settings.max_retries) {
    return (steps[Math.min(consecutiveFailures - 1, steps.length - 1)] ?? 4) * HOUR;
  }
  return settings.check_frequency_hours * HOUR;
}

export function applyCheckResult(
  c: MonitoredCreator,
  result: BioCheckResult,
  now: Date,
  settings: Pick<MonitoringSettings, "removal_confirmations" | "max_retries" | "check_frequency_hours">,
): TransitionResult {
  const nowIso = now.toISOString();
  const normalNext = new Date(now.getTime() + settings.check_frequency_hours * HOUR).toISOString();
  const events: PendingEvent[] = [];
  const base = {
    lafetch_username: c.lafetch_username,
    relay_url: c.relay_url,
    previous_lafetch_username: null as string | null,
    previous_relay_url: null as string | null,
    last_confirmed_at: c.last_confirmed_at,
  };

  // ── Failures: never touch link_state ────────────────────────────────
  if (result.kind === "failed" || result.kind === "unavailable") {
    const failures = c.consecutive_failures + 1;
    const toStatus: CreatorStatus = result.kind === "failed" ? "CHECK_FAILED" : "PROFILE_UNAVAILABLE";
    if (c.status !== toStatus) {
      events.push({
        ...base,
        event_type: toStatus === "CHECK_FAILED" ? "CHECK_FAILED" : "PROFILE_UNAVAILABLE",
        from_status: c.status,
        to_status: toStatus,
        details: { error: result.kind === "failed" ? result.error : result.reason, provider: result.provider },
      });
    }
    return {
      outcome: result.kind,
      lafetchUsername: null,
      relayUrl: null,
      events,
      patch: {
        status: toStatus,
        last_checked_at: nowIso,
        consecutive_failures: failures,
        last_error: result.kind === "failed" ? result.error : result.reason,
        // An inconclusive read won't change by retrying soon: use the normal cadence.
        next_check_at: result.kind === "failed" && result.inconclusive ? normalNext : new Date(now.getTime() + retryDelayMs(failures, settings)).toISOString(),
      },
    };
  }

  // ── Successful check ───────────────────────────────────────────────
  const link = primaryRelayLink([result.bio, ...result.links]);
  const recovered = c.status === "CHECK_FAILED" || c.status === "PROFILE_UNAVAILABLE";
  const patch: Partial<MonitoredCreator> = {
    last_checked_at: nowIso,
    last_success_at: nowIso,
    consecutive_failures: 0,
    last_error: null,
    next_check_at: normalNext,
  };
  if (result.fullName && !c.display_name) patch.display_name = result.fullName;

  if (link) {
    patch.pending_removal_count = 0;
    patch.last_confirmed_at = nowIso;
    patch.lafetch_username = link.lafetchUsername;
    patch.relay_url = link.relayUrl;
    patch.status = "ACTIVE";
    patch.link_state = "active";

    if (c.link_state === "never") {
      patch.first_detected_at = c.first_detected_at ?? nowIso;
      events.push({ ...base, event_type: "LINK_DETECTED", from_status: c.status, to_status: "ACTIVE", lafetch_username: link.lafetchUsername, relay_url: link.relayUrl, last_confirmed_at: nowIso, details: { provider: result.provider } });
    } else if (c.link_state === "removed") {
      patch.restored_at = nowIso;
      events.push({
        ...base,
        event_type: "LINK_RESTORED",
        from_status: c.status,
        to_status: "ACTIVE",
        lafetch_username: link.lafetchUsername,
        relay_url: link.relayUrl,
        previous_lafetch_username: c.previous_lafetch_username,
        previous_relay_url: c.previous_relay_url,
        last_confirmed_at: nowIso,
        details: { provider: result.provider, removed_at: c.removed_at },
      });
    } else {
      // Already active.
      if (c.lafetch_username && c.lafetch_username.toLowerCase() !== link.lafetchUsername.toLowerCase()) {
        events.push({
          ...base,
          event_type: "RELAY_CHANGED",
          from_status: "ACTIVE",
          to_status: "ACTIVE",
          lafetch_username: link.lafetchUsername,
          relay_url: link.relayUrl,
          previous_lafetch_username: c.lafetch_username,
          previous_relay_url: c.relay_url,
          last_confirmed_at: nowIso,
          details: {},
        });
      } else if (recovered) {
        events.push({ ...base, event_type: "CHECK_RECOVERED", from_status: c.status, to_status: "ACTIVE", lafetch_username: link.lafetchUsername, relay_url: link.relayUrl, last_confirmed_at: nowIso, details: {} });
      }
    }
    return { outcome: "found", lafetchUsername: link.lafetchUsername, relayUrl: link.relayUrl, events, patch };
  }

  // No link on a successful check.
  if (c.link_state === "active") {
    const misses = c.pending_removal_count + 1;
    if (misses < settings.removal_confirmations) {
      // Not yet confirmed — keep ACTIVE, re-check soon (1h) to confirm.
      patch.pending_removal_count = misses;
      patch.status = "ACTIVE";
      patch.next_check_at = new Date(now.getTime() + HOUR).toISOString();
      return { outcome: "not_found", lafetchUsername: null, relayUrl: null, events, patch };
    }
    patch.pending_removal_count = 0;
    patch.status = "REMOVED";
    patch.link_state = "removed";
    patch.removed_at = nowIso;
    patch.previous_lafetch_username = c.lafetch_username;
    patch.previous_relay_url = c.relay_url;
    patch.lafetch_username = null;
    patch.relay_url = null;
    events.push({
      ...base,
      event_type: "LINK_REMOVED",
      from_status: c.status === "ACTIVE" ? "ACTIVE" : c.status,
      to_status: "REMOVED",
      lafetch_username: null,
      relay_url: null,
      previous_lafetch_username: c.lafetch_username,
      previous_relay_url: c.relay_url,
      last_confirmed_at: c.last_confirmed_at,
      details: { provider: result.provider, confirmations: misses },
    });
    return { outcome: "not_found", lafetchUsername: null, relayUrl: null, events, patch };
  }

  if (c.link_state === "removed") {
    patch.status = "REMOVED";
    if (recovered) events.push({ ...base, event_type: "CHECK_RECOVERED", from_status: c.status, to_status: "REMOVED", details: {} });
    return { outcome: "not_found", lafetchUsername: null, relayUrl: null, events, patch };
  }

  // never had a link
  patch.status = "NOT_ADDED";
  if (c.status === "PENDING") {
    events.push({ ...base, event_type: "NOT_ADDED_CONFIRMED", from_status: "PENDING", to_status: "NOT_ADDED", details: { provider: result.provider } });
  } else if (recovered) {
    events.push({ ...base, event_type: "CHECK_RECOVERED", from_status: c.status, to_status: "NOT_ADDED", details: {} });
  }
  return { outcome: "not_found", lafetchUsername: null, relayUrl: null, events, patch };
}
