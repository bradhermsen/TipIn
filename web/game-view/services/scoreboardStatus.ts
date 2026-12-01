import type { ApiGameSummary } from "../types/gameView";

const FINAL_STATUS_KEYS = new Set(["final", "completed", "closed"]);

export function isFinalStatus(status?: string): boolean {
  return FINAL_STATUS_KEYS.has(String(status || "").trim().toLowerCase());
}

function inferCurrentPeriodFromStatus(status: string): number | undefined {
  if (/\b(?:ot|overtime)\b/i.test(status)) return 4;

  const periodMatch = status.match(/\b(?:p|period)\s*([1-3])\b/i);
  if (periodMatch) return Number(periodMatch[1]);

  const ordinalMatch = status.match(/\b([1-3])(?:st|nd|rd)\b/i);
  return ordinalMatch ? Number(ordinalMatch[1]) : undefined;
}

function toPeriodToken(period?: number): string {
  if (!period) return "";
  if (period >= 4) return "OT";
  if (period === 1) return "1ST";
  if (period === 2) return "2ND";
  return "3RD";
}

export function getScoreboardStatus(
  status: string | null | undefined,
  summary: Pick<ApiGameSummary, "currentPeriod"> | null,
) {
  const statusRaw = String(status || "SCHEDULED").trim();
  const statusKey = statusRaw.toLowerCase();
  const isIntermission = statusKey.includes("intermission");
  const isInProgress =
    statusKey.includes("in progress") ||
    statusKey.includes("in_progress") ||
    statusKey.includes("live") ||
    statusKey.includes("ongoing");
  const hasStarted = isInProgress || isIntermission || isFinalStatus(statusRaw);
  const reportedPeriod = summary?.currentPeriod;
  const currentPeriodNumber = hasStarted
    ? (typeof reportedPeriod === "number" &&
      Number.isInteger(reportedPeriod) &&
      reportedPeriod > 0
        ? reportedPeriod
        : inferCurrentPeriodFromStatus(statusRaw))
    : undefined;

  return {
    isInProgress,
    statusLabel: isIntermission
      ? "Intermission"
      : isInProgress
        ? "In Progress"
        : statusRaw,
    currentPeriodNumber,
    periodLabel: toPeriodToken(currentPeriodNumber),
  };
}
