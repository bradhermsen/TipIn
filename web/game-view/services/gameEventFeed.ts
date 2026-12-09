import type { ApiSummaryGoal } from "../types/gameView";

export function formatEventTime(period?: number, timeInPeriod?: string) {
  if (period && timeInPeriod) {
    return `P${period} ${timeInPeriod}`;
  }
  if (period) return `P${period}`;
  if (timeInPeriod) return timeInPeriod;
  return "Time N/A";
}

export function parseClockToSeconds(timeInPeriod?: string): number {
  const raw = String(timeInPeriod || "").trim();
  const match = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return -1;
  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) return -1;
  return minutes * 60 + seconds;
}

function playerKey(teamName: string, playerName: string): string {
  return `${teamName.trim().toLowerCase()}\0${playerName
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()}`;
}

function incrementPlayerTotal(
  totals: Map<string, number>,
  teamName: string,
  playerName: string,
): number {
  const key = playerKey(teamName, playerName);
  const total = (totals.get(key) || 0) + 1;
  totals.set(key, total);
  return total;
}

function formatPlayerTotal(playerName: string, total: number): string {
  return total > 1 ? `${playerName} (${total})` : playerName;
}

export function buildGoalFeedEvents(goals: ApiSummaryGoal[]) {
  const goalTotals = new Map<string, number>();
  const assistTotals = new Map<string, number>();

  return goals
    .map((goal, sourceIndex) => ({
      goal,
      sourceIndex,
      sortPeriod: Number(goal.period) || 0,
      sortTimeSeconds: parseClockToSeconds(goal.timeInPeriod),
    }))
    .sort((a, b) => {
      const periodDiff = a.sortPeriod - b.sortPeriod;
      if (periodDiff !== 0) return periodDiff;
      const timeDiff = a.sortTimeSeconds - b.sortTimeSeconds;
      if (timeDiff !== 0) return timeDiff;
      return a.sourceIndex - b.sourceIndex;
    })
    .map(({ goal, sortPeriod, sortTimeSeconds }) => {
      const scorerName = String(goal.scorerName || "").trim();
      const scorerTotal = scorerName
        ? incrementPlayerTotal(goalTotals, goal.teamName, scorerName)
        : 0;
      const details = [goal.strength || "EV"];

      for (const [label, rawName] of [
        ["A1", goal.assist1Name],
        ["A2", goal.assist2Name],
      ] as const) {
        const assistName = String(rawName || "").trim();
        if (!assistName) continue;
        const assistTotal = incrementPlayerTotal(
          assistTotals,
          goal.teamName,
          assistName,
        );
        details.push(`${label}: ${formatPlayerTotal(assistName, assistTotal)}`);
      }

      return {
        eventId: `goal-${goal.eventId}`,
        eventType: "goal" as const,
        title: `${goal.teamName} GOAL - ${
          scorerName ? formatPlayerTotal(scorerName, scorerTotal) : "Goal"
        }`,
        subtitle: details.join(" • "),
        createdAtIso: formatEventTime(goal.period, goal.timeInPeriod),
        sortPeriod,
        sortTimeSeconds,
      };
    });
}
