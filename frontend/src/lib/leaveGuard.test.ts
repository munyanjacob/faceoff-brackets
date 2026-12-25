import assert from "node:assert/strict";
import { test } from "node:test";
import { addLeaveGuard, mayLeave } from "./leaveGuard.ts";

test("leaving is allowed unless a guard on the page refuses", () => {
  assert.equal(mayLeave(), true);

  let asked = 0;
  let answer = false;
  const remove = addLeaveGuard(() => {
    asked += 1;
    return answer;
  });
  assert.equal(mayLeave(), false);
  answer = true;
  assert.equal(mayLeave(), true);
  assert.equal(asked, 2);

  answer = false;
  remove();
  assert.equal(mayLeave(), true);
  assert.equal(asked, 2);
});
