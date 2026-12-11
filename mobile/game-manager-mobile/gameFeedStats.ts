export type RunningEventTotals = {
  goalTotal?: number;
  assist1Total?: number;
  assist2Total?: number;
  penaltyTotal?: number;
};

type GameStatEvent = {
  localId: string;
  eventType: string;
  teamId: string;
  playerId?: string;
  playerName?: string;
  assist1Id?: string;
  assist1Name?: string;
  assist2Id?: string;
  assist2Name?: string;
  period: number;
  timeInPeriod: string;
  createdAtIso: string;
};

function parseTimeInPeriod(timeInPeriod: string): number {
  const match = String(timeInPeriod || "")
    .trim()
    .match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return -1;
  return Number(match[1]) * 60 + Number(match[2]);
}

function playerKey(
  teamId: string,
  playerId?: string,
  playerName?: string,
): string | null {
  const id = String(playerId || "").trim().toLowerCase();
  if (id) return `${teamId.trim().toLowerCase()}\0id:${id}`;

  const name = String(playerName || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
  return name ? `${teamId.trim().toLowerCase()}\0name:${name}` : null;
}

function increment(
  totals: Map<string, number>,
  teamId: string,
  playerId?: string,
  playerName?: string,
): number | undefined {
  const key = playerKey(teamId, playerId, playerName);
  if (!key) return undefined;
  const total = (totals.get(key) || 0) + 1;
  totals.set(key, total);
  return total;
}

export function buildRunningGameStats(
  events: readonly GameStatEvent[],
): Record<string, RunningEventTotals> {
  const goalTotals = new Map<string, number>();
  const assistTotals = new Map<string, number>();
  const penaltyTotals = new Map<string, number>();
  const runningTotals: Record<string, RunningEventTotals> = {};

  const statEvents = events
    .map((event, sourceIndex) => ({
      event,
      sourceIndex,
      period: Number(event.period) || 0,
      time: parseTimeInPeriod(event.timeInPeriod),
      createdAt: Date.parse(event.createdAtIso),
    }))
    .filter(({ event }) =>
      event.eventType === "Goal" || event.eventType === "Penalty"
    )
    .sort((a, b) => {
      const periodDiff = a.period - b.period;
      if (periodDiff !== 0) return periodDiff;
      const timeDiff = a.time - b.time;
      if (timeDiff !== 0) return timeDiff;
      if (Number.isFinite(a.createdAt) && Number.isFinite(b.createdAt)) {
        const createdDiff = a.createdAt - b.createdAt;
        if (createdDiff !== 0) return createdDiff;
      }
      return b.sourceIndex - a.sourceIndex;
    });

  for (const { event } of statEvents) {
    runningTotals[event.localId] = event.eventType === "Goal"
      ? {
          goalTotal: increment(
            goalTotals,
            event.teamId,
            event.playerId,
            event.playerName,
          ),
          assist1Total: increment(
            assistTotals,
            event.teamId,
            event.assist1Id,
            event.assist1Name,
          ),
          assist2Total: increment(
            assistTotals,
            event.teamId,
            event.assist2Id,
            event.assist2Name,
          ),
        }
      : {
          penaltyTotal: increment(
            penaltyTotals,
            event.teamId,
            event.playerId,
            event.playerName,
          ),
        };
  }

  return runningTotals;
}

export function formatCompactRunningTotal(
  playerName: string | undefined,
  total: number | undefined,
): string {
  const name = String(playerName || "").trim();
  return total && total > 1 ? `${name} (${total})` : name;
}

export function formatOrdinal(total: number): string {
  const remainder100 = total % 100;
  if (remainder100 >= 11 && remainder100 <= 13) return `${total}th`;
  switch (total % 10) {
    case 1:
      return `${total}st`;
    case 2:
      return `${total}nd`;
    case 3:
      return `${total}rd`;
    default:
      return `${total}th`;
  }
}
