import assert from "node:assert/strict";
import test from "node:test";
import { bookingDateError, bookingTimeError, boliviaNow } from "../src/utils/bookingTime.ts";

// Sábado 02/01/2027 a las 18:30 de Bolivia.
const now = { date: "2027-01-02", time: "18:30" };

test("el día y la hora salen de Bolivia aunque en UTC ya sea mañana", () => {
  assert.deepEqual(boliviaNow(new Date("2027-01-03T02:05:00Z")), { date: "2027-01-02", time: "22:05" });
  assert.deepEqual(boliviaNow(new Date("2027-01-03T04:00:00Z")), { date: "2027-01-03", time: "00:00" });
});

test("no se acepta una fecha pasada ni un lunes", () => {
  assert.equal(bookingDateError("2027-01-01", now), "Esa fecha ya pasó. Elige otro día.");
  assert.equal(bookingDateError("2027-01-04", now), "Cerramos los lunes. Elige otro día.");
  assert.equal(bookingDateError("2027-01-02", now), "");
  assert.equal(bookingDateError("", now), "");
});

test("para hoy no se acepta una hora que ya pasó; para otro día sí", () => {
  assert.equal(bookingTimeError("2027-01-02", "17:30", now), "Esa hora ya pasó. Elige otra.");
  assert.equal(bookingTimeError("2027-01-02", "18:30", now), "");
  assert.equal(bookingTimeError("2027-01-02", "19:00", now), "");
  assert.equal(bookingTimeError("2027-01-03", "17:30", now), "");
  assert.equal(bookingTimeError("2027-01-03", "23:30", now), "Elige una hora entre 16:00 y 23:00.");
});
