import assert from "node:assert/strict";
import { test } from "node:test";
import { dateInZone, formatAttendanceTime, isWorkDate, LOS_ANGELES, MANILA, viewerTimeZone } from "../src/lib/attendance-time.ts";

test("Manila work date and Los Angeles Today can differ at each local midnight", () => {
  const beforeManilaMidnight = Date.parse("2026-12-15T15:59:59Z");
  assert.equal(viewerTimeZone("employee"), MANILA);
  assert.equal(viewerTimeZone("boss"), LOS_ANGELES);
  assert.equal(dateInZone(beforeManilaMidnight, MANILA), "2026-12-15");
  assert.equal(dateInZone(beforeManilaMidnight + 1000, MANILA), "2026-12-16");
  assert.equal(dateInZone(beforeManilaMidnight + 1000, LOS_ANGELES), "2026-12-15");
  const beforeLAMidnight = Date.parse("2026-12-16T07:59:59Z");
  assert.equal(dateInZone(beforeLAMidnight, LOS_ANGELES), "2026-12-15");
  assert.equal(dateInZone(beforeLAMidnight + 1000, LOS_ANGELES), "2026-12-16");
  assert.equal(dateInZone(beforeLAMidnight + 1000, MANILA), "2026-12-16");
});

test("the same instant formats correctly across the spring DST change", () => {
  const instant = Date.parse("2026-03-08T09:59:59Z");
  assert.match(formatAttendanceTime(instant, LOS_ANGELES), /1:59:59 AM PST/);
  assert.match(formatAttendanceTime(instant + 1000, LOS_ANGELES), /3:00:00 AM PDT/);
  assert.match(formatAttendanceTime(instant + 1000, MANILA), /6:00:00 PM/);
});

test("fall DST labels distinguish the repeated Los Angeles hour", () => {
  const first = Date.parse("2026-11-01T08:30:00Z");
  const second = Date.parse("2026-11-01T09:30:00Z");
  assert.match(formatAttendanceTime(first, LOS_ANGELES), /1:30:00 AM PDT/);
  assert.match(formatAttendanceTime(second, LOS_ANGELES), /1:30:00 AM PST/);
  assert.equal(dateInZone(first, MANILA), "2026-11-01");
  assert.equal(dateInZone(second, MANILA), "2026-11-01");
});

test("work dates must be real ISO dates without a time or offset", () => {
  assert.equal(isWorkDate("2028-02-29"), true);
  assert.equal(isWorkDate("2027-02-29"), false);
  assert.equal(isWorkDate("2026-04-31"), false);
  assert.equal(isWorkDate("2026-2-01"), false);
  assert.equal(isWorkDate("2026-12-15T00:00:00Z"), false);
});
