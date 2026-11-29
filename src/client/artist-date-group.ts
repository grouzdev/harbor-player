const dayMilliseconds = 86_400_000;
const relativeDay = new Intl.RelativeTimeFormat("ru", { numeric: "always" });

export function localCalendarDay(date: Date): number {
  return (
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) /
    dayMilliseconds
  );
}

export function artistDateGroup(
  addedAt: string | null | undefined,
  today: number,
): string {
  // Compare calendar dates, not elapsed 24h intervals (midnight and DST).
  const days = addedAt ? today - localCalendarDay(new Date(addedAt)) : NaN;
  if (days <= 0) return "Сегодня";
  if (days === 1) return "Вчера";
  if (days <= 30) return relativeDay.format(-days, "day");
  return "Ранее";
}
