import { dateInZone, formatAttendanceTime, LOS_ANGELES, MANILA, timeZoneLabels, viewerTimeZone } from "../../lib/attendance-time";
import type { AttendanceViewer } from "../../lib/attendance-time";

export function WorkspaceClock({ instant, role }: { instant: number; role: AttendanceViewer }) {
  const primary = viewerTimeZone(role);
  const secondary = primary === MANILA ? LOS_ANGELES : MANILA;

  return (
    <dl className="calendar-clocks" aria-label="Local date and time">
      {([primary, secondary] as const).map((zone) => (
        <div key={zone} data-primary={zone === primary || undefined}>
          <dt>{timeZoneLabels[zone]}</dt>
          <dd>
            <time dateTime={new Date(instant).toISOString()} data-local-date={dateInZone(instant, zone)}>
              {formatAttendanceTime(instant, zone, false)}
            </time>
          </dd>
        </div>
      ))}
    </dl>
  );
}
