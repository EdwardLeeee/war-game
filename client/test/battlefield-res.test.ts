import assert from "node:assert/strict";
import { test } from "node:test";
import { battlefieldRes, parseRes, resFor } from "../src/battlefield-res.ts";

test("戰場像素比: 2 on a phone of 3, the device's when asked for it (a test page) or when the device has 2 or less", () => {
  assert.equal(battlefieldRes(true, 3), 2);
  assert.equal(battlefieldRes(false, 3), 3);
  assert.equal(battlefieldRes(true, 2), 2);
  assert.equal(battlefieldRes(true, 1), 1);
  assert.equal(battlefieldRes(false, 1), 1);
});

test("?res= on a test page: device, a number from 0.1 to 4, else 2; the players' pages always 2 (ceo 2026-12-01)", () => {
  assert.equal(parseRes(null, true), 2);
  assert.equal(parseRes("device", true), "device");
  assert.equal(parseRes("1", true), 1);
  assert.equal(parseRes("0.5", true), 0.5);
  assert.equal(parseRes("0", true), 2);
  assert.equal(parseRes("9", true), 2);
  assert.equal(parseRes("abc", true), 2);
  assert.equal(parseRes("0.5", false), 2);
  assert.equal(parseRes("device", false), 2);
  assert.equal(resFor(2, 3), 2);
  assert.equal(resFor(2, 1), 1);
  assert.equal(resFor("device", 3), 3);
  assert.equal(resFor(0.5, 3), 0.5);
  assert.equal(resFor(1, 3), 1);
});
