import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { calendarMonth, shiftCalendarMonth } from "../../lib/attendance-calendar";

export function CalendarMonthNav({ month, onChange, disabled = false }: {
  month: string;
  onChange?: (month: string) => void;
  disabled?: boolean;
}) {
  const { label } = calendarMonth(month);

  function arrow(direction: "Previous" | "Next") {
    const target = shiftCalendarMonth(month, direction === "Previous" ? -1 : 1);
    const Icon = direction === "Previous" ? ChevronLeft : ChevronRight;
    const glyph = <Icon aria-hidden="true" size={20} />;
    const name = `${direction} month`;
    if (target && !onChange) {
      return <Link href={`/workspace?month=${target}`} prefetch={false} className="icon-button" aria-label={name}>{glyph}</Link>;
    }
    return (
      <button type="button" className="icon-button" aria-label={name} disabled={disabled || !target}
        onClick={() => { if (target) onChange?.(target); }}>
        {glyph}
      </button>
    );
  }

  return (
    <div className="calendar-month-nav">
      {arrow("Previous")}
      {onChange ? <span className="payment-month-label" aria-live="polite">{label}</span> : <h1>{label}</h1>}
      {arrow("Next")}
    </div>
  );
}
