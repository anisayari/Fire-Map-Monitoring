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
  if (range !== 30) {
    return {
      start: new Date(now.getTime() - range * 24 * 60 * 60 * 1000),
      end: now,
      label: range === 1 ? "Dernières 24 h" : "7 derniers jours",
      calendarMonth: false,
    };
  }

  const currentMonth = now.getUTCMonth();
  const julyYear =
    currentMonth < 6 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
  const start = new Date(Date.UTC(julyYear, 6, 1));
  const endOfJuly = new Date(Date.UTC(julyYear, 7, 1));

  return {
    start,
    end: new Date(Math.min(now.getTime(), endOfJuly.getTime())),
    label: `Juillet ${julyYear}`,
    calendarMonth: true,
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
