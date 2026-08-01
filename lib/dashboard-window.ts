import type { DashboardRange } from "@/lib/types";

export interface DashboardWindow {
  start: Date;
  end: Date;
  label: string;
  calendarMonth: boolean;
}

export function resolveDashboardWindow(
  range: DashboardRange,
  now = new Date(),
): DashboardWindow {
  return {
    start: new Date(now.getTime() - range * 24 * 60 * 60 * 1000),
    end: now,
    label: range === 1 ? "Dernières 24 h" : `${range} derniers jours`,
    calendarMonth: false,
  };
}

export function countCalendarDays(window: DashboardWindow): number {
  const startDay = Date.UTC(
    window.start.getUTCFullYear(),
    window.start.getUTCMonth(),
    window.start.getUTCDate(),
  );
  const inclusiveEnd = new Date(Math.max(window.start.getTime(), window.end.getTime() - 1));
  const endDay = Date.UTC(
    inclusiveEnd.getUTCFullYear(),
    inclusiveEnd.getUTCMonth(),
    inclusiveEnd.getUTCDate(),
  );
  return Math.floor((endDay - startDay) / (24 * 60 * 60 * 1000)) + 1;
}
