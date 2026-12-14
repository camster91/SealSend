import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("deleting an event uses the shared confirm dialog and shows server errors", () => {
  const button = read("src/components/dashboard/DeleteEventButton.tsx");
  assert.match(button, /useConfirm\(\)/);
  assert.doesNotMatch(button, /fixed inset-0/);
  assert.match(button, /Tip: send your guests an update first if they're expecting this event\./);
  assert.match(button, /if \(!res\.ok\) \{[\s\S]*?setError\([\s\S]*?setIsDeleting\(false\)/);
});
