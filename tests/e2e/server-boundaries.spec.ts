import { test, expect } from "@playwright/test";
import {
  checkServerButtonSerialization,
  checkProofPageSerialization,
} from "../ui/rsc-button-check";

test("shared submit Button serializes through Next Server Components", async () => {
  expect(await checkServerButtonSerialization()).toContain(
    "Next Flight server Button regression passed",
  );
});

test("actual proof page serializes version history and historical proof through Next RSC", async () => {
  expect(await checkProofPageSerialization()).toContain(
    "Actual proof page Flight serialization passed",
  );
});
