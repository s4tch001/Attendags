import { formatAttendanceTime, LOS_ANGELES, MANILA, timeZoneLabels } from "../../lib/attendance-time";

export function DualTimestamp({ label, instant }: { label: string; instant: number }) {
  return (
    <div className="grid gap-0.5 text-sm">
      <p className="font-semibold">{label}</p>
      {([MANILA, LOS_ANGELES] as const).map((zone) => (
        <p className="text-(--ink-muted)" key={zone}>
          {timeZoneLabels[zone]} · <time dateTime={new Date(instant).toISOString()}>{formatAttendanceTime(instant, zone)}</time>
        </p>
      ))}
    </div>
  );
}
