/**
 * Schedules on the fake Sensei. It reads the few ways of writing a time
 * that Genba's starting shapes use, in UTC, and starts the agent then.
 */
import type { Schedule } from "@senselab-ai/sensei";
import { isFinished } from "../sensei/types.js";
import type { Runs } from "./runs.js";
import { Refused } from "./runs.js";
import type { World } from "./world.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Words or five cron fields, as five cron fields. Null when the fake cannot read it. */
export function cronOf(when: string): string | null {
  const text = when.trim().toLowerCase();
  if (/^(\S+\s+){4}\S+$/.test(text)) return text;
  const at = /^every (weekday|day) at (\d{1,2}):(\d{2})$/.exec(text);
  if (at) return `${Number(at[3])} ${Number(at[2])} * * ${at[1] === "weekday" ? "1-5" : "*"}`;
  if (text === "every hour") return "0 * * * *";
  const minutes = /^every (\d{1,2}) minutes$/.exec(text);
  if (minutes && Number(minutes[1]) >= 5) return `*/${Number(minutes[1])} * * * *`;
  return null;
}

/** The next time a cron of the kinds above is due after `now`, or null for any other cron. */
export function nextRun(cron: string, now: number): number | null {
  const [minute, hour, , , weekdays] = cron.split(/\s+/);
  const step = /^\*\/(\d+)$/.exec(minute);
  if (step && hour === "*") {
    const every = Number(step[1]) * 60_000;
    return now - (now % every) + every;
  }
  if (!/^\d+$/.test(minute)) return null;
  if (hour === "*") {
    const next = now - (now % HOUR) + Number(minute) * 60_000;
    return next > now ? next : next + HOUR;
  }
  if (!/^\d+$/.test(hour)) return null;
  let next = now - (now % DAY) + Number(hour) * HOUR + Number(minute) * 60_000;
  for (let tries = 0; tries < 8; tries++) {
    const weekday = new Date(next).getUTCDay();
    if (next > now && (weekdays !== "1-5" || (weekday >= 1 && weekday <= 5))) return next;
    next += DAY;
  }
  return null;
}

export class Schedules {
  constructor(
    private readonly world: World,
    private readonly runs: Runs,
  ) {}

  list(agent?: string): Schedule[] {
    return [...this.world.schedules.values()].filter((schedule) => !agent || schedule.agent === agent);
  }

  get(id: string): Schedule {
    const schedule = this.world.schedules.get(id);
    if (!schedule) throw new Refused(404, "schedule_not_found", "No such schedule.");
    return schedule;
  }

  create(body: { agent?: unknown; when?: unknown; cron?: unknown; timezone?: unknown; input?: unknown }): Schedule {
    if (typeof body.agent !== "string" || !body.agent) throw new Refused(400, "missing_agent", "A schedule needs an agent.");
    if (!this.world.agents.has(body.agent)) throw new Refused(404, "agent_not_found", "No such agent.");
    if (this.world.schedules.size >= 50) throw new Refused(429, "too_many_schedules", "At most 50 schedules.");
    const when = String(body.when ?? body.cron ?? "");
    const cron = cronOf(when);
    if (!cron) throw new Refused(400, "invalid_schedule", "Cannot read when.");
    const schedule: Schedule = {
      id: this.world.id(),
      object: "schedule",
      agent: body.agent,
      input: (body.input as Record<string, unknown> | undefined) ?? null,
      when,
      cron,
      timezone: typeof body.timezone === "string" ? body.timezone : "UTC",
      enabled: true,
      next_run_at: null,
      last_run_at: null,
      last_run_id: null,
      last_status: null,
      paused_reason: null,
      created_at: this.world.clock.iso(),
    };
    this.world.schedules.set(schedule.id, schedule);
    this.#plan(schedule);
    return schedule;
  }

  update(id: string, body: { enabled?: unknown; when?: unknown; cron?: unknown; timezone?: unknown }): Schedule {
    const schedule = this.get(id);
    if (body.when !== undefined || body.cron !== undefined) {
      const when = String(body.when ?? body.cron);
      const cron = cronOf(when);
      if (!cron) throw new Refused(400, "invalid_schedule", "Cannot read when.");
      schedule.when = when;
      schedule.cron = cron;
    }
    if (typeof body.timezone === "string") schedule.timezone = body.timezone;
    if (typeof body.enabled === "boolean") {
      schedule.enabled = body.enabled;
      if (body.enabled) schedule.paused_reason = null;
    }
    this.#plan(schedule);
    return schedule;
  }

  remove(id: string): void {
    this.get(id);
    this.world.schedules.delete(id);
  }

  /** Starts the schedule's agent now, as Sensei does when the time comes. One live run a schedule. */
  fire(id: string): string | null {
    const schedule = this.world.schedules.get(id);
    if (!schedule || !schedule.enabled) return null;
    const last = schedule.last_run_id ? this.world.runs.get(schedule.last_run_id) : undefined;
    if (last && !isFinished(last.run)) return null;
    if (last) schedule.last_status = last.run.status;
    try {
      const kept = this.runs.start(schedule.agent, schedule.input ?? {}, { schedule_id: id });
      schedule.last_run_id = kept.run.id;
      schedule.last_run_at = this.world.clock.iso();
      return kept.run.id;
    } catch {
      // Too many runs, or no credit: this time is skipped.
      return null;
    }
  }

  #plan(schedule: Schedule): void {
    const next = schedule.enabled ? nextRun(schedule.cron, this.world.clock.now) : null;
    schedule.next_run_at = next === null ? null : new Date(next).toISOString();
    if (next === null) return;
    const planned = schedule.next_run_at;
    this.world.clock.later(next - this.world.clock.now, () => {
      // A schedule that was changed since has planned its own next time.
      if (this.world.schedules.get(schedule.id) !== schedule || schedule.next_run_at !== planned) return;
      this.fire(schedule.id);
      this.#plan(schedule);
    });
  }
}
