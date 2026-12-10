/**
 * The sentence under each chart of Numbers: what the chart shows, said in
 * words, with the figures the chart draws. Plain functions, so tests hold
 * what they say.
 */
import type { NumbersResponse } from "../../shared/api.js";

const issues = (n: number): string => (n === 1 ? "1 issue" : `${n} issues`);
const dollars = (usd: number): string => `$${(Math.round(usd * 100) / 100).toFixed(2)}`;

/** Under the bars of each day: how many issues ended, and how. */
export function endedSentence(days: NumbersResponse["out_each_day"], span: number): string {
  const done = days.reduce((sum, day) => sum + day.out, 0);
  const stopped = days.reduce((sum, day) => sum + day.sent_back, 0);
  const failed = days.reduce((sum, day) => sum + day.stopped, 0);
  if (done + stopped + failed === 0) return `Each bar is a day. No issue ended in these ${span} days.`;
  const rest = [stopped > 0 ? `${stopped} ${stopped === 1 ? "was" : "were"} stopped` : null, failed > 0 ? `${failed} failed` : null].filter(Boolean).join(" and ");
  return `Each bar is a day. In ${span} days ${issues(done)} finished${rest ? `, ${rest}` : ""}.`;
}

/** Under the funnel: how many started, how many finished, and the step most stopped at. */
export function farSentence(go: NumbersResponse["where_items_go"], steps: boolean): string {
  if (go.came_in === 0) return "It shows how many issues reach each step. No issue ended in these days.";
  const worst = steps ? [...go.stations].sort((a, b) => b.stopped_here - a.stopped_here)[0] : undefined;
  const merged = go.merged !== null ? `, and ${go.merged} ${go.merged === 1 ? "was" : "were"} merged` : "";
  const where = worst && worst.stopped_here > 0 ? ` Of those that did not finish, most stopped at ${worst.name}.` : "";
  return `Of ${issues(go.came_in)} that started, ${go.came_out} finished${merged}.${where}`;
}

/** Under the line of money: what was spent, and what that is a day. */
export function spendSentence(spend: NumbersResponse["spend_each_day"], span: number): string {
  const spent = spend.reduce((sum, day) => sum + day.usd, 0);
  if (spent <= 0) return `What Sensei's work cost on each day. Nothing was spent in these ${span} days.`;
  return `What Sensei's work cost on each day: ${dollars(spent)} in ${span} days, about ${dollars(spent / Math.max(1, span))} a day.`;
}

/** Under the cost of a pull request: the usual cost, and what is counted. */
export function costSentence(cost: NumbersResponse["cost_of_a_pull_request"]): string {
  if (cost.typical_usd === null) return cost.counts === "merged" ? "What one merged pull request cost, day by day. None was merged in these days." : "What one pull request cost, day by day. None was opened in these days.";
  return cost.counts === "merged" ? `A merged pull request usually cost ${dollars(cost.typical_usd)}. Work that was not merged is counted in.` : `A pull request usually cost ${dollars(cost.typical_usd)}.`;
}
