import assert from "node:assert/strict";
import { test } from "node:test";
import { calendarMonth, countAttendanceStatuses, formatCalendarDate, isCalendarMonth, shiftCalendarMonth } from "../src/lib/attendance-calendar.ts";
import { displayStatus } from "../src/lib/attendance.ts";

test("a month starts on the correct weekday and includes its last date", () => {
  assert.deepEqual(calendarMonth("2026-12"), {
    label: "December 2026", firstDate: "2026-12-01", lastDate: "2026-12-31", firstWeekday: 2, dayCount: 31,
  });
  assert.equal(calendarMonth("2026-08").firstWeekday, 6);
  assert.equal(calendarMonth("2028-02").lastDate, "2028-02-29");
  assert.equal(calendarMonth("2027-02").dayCount, 28);
  assert.equal(formatCalendarDate("2026-12-16"), "Wednesday, December 16, 2026");
});

test("month controls cross year boundaries and reject unsupported dates", () => {
  assert.equal(shiftCalendarMonth("2026-12", 1), "2027-01");
  assert.equal(shiftCalendarMonth("2027-01", -1), "2026-12");
  assert.equal(shiftCalendarMonth("0001-01", -1), null);
  assert.equal(shiftCalendarMonth("9999-12", 1), null);
  assert.equal(isCalendarMonth("2026-00"), false);
  assert.equal(isCalendarMonth("2026-13"), false);
  assert.equal(isCalendarMonth("2026-01-01"), false);
});

test("each recorded date contributes to one counter, including an absence awaiting review", () => {
  const dates = {
    "2026-12-01": displayStatus({ submittedStatus: "absent", reviewedStatus: "present" }),
    "2026-12-02": displayStatus({ submittedStatus: "present", reviewedStatus: "half_day" }),
    "2026-12-03": displayStatus({ submittedStatus: "absent", reviewedStatus: null }),
    "2026-12-04": displayStatus({ submittedStatus: "present", reviewedStatus: null }),
  };
  assert.deepEqual(countAttendanceStatuses(dates), { present: 1, half_day: 1, absent: 1, pending: 1 });
  dates["2026-12-04"] = "absent";
  assert.deepEqual(countAttendanceStatuses(dates), { present: 1, half_day: 1, absent: 2, pending: 0 });
});
