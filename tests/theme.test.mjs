import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import { themeBootstrap } from "../src/app/theme.ts";

test("bootstrap applies the current account's saved theme before rendering", () => {
  for (const theme of ["light", "dark"]) {
    const document = { documentElement: { dataset: {} } };
    const localStorage = { getItem: key => key === "attendags-theme:account-a" ? theme : "dark" };
    runInNewContext(themeBootstrap("account-a"), { document, localStorage });
    assert.equal(document.documentElement.dataset.theme, theme);
  }
});

test("bootstrap keeps the default light theme when no preference exists", () => {
  const document = { documentElement: { dataset: {} } };
  runInNewContext(themeBootstrap("account-b"), { document, localStorage: { getItem: () => null } });
  assert.equal(document.documentElement.dataset.theme, undefined);
});

test("bootstrap safely embeds account keys", () => {
  assert.ok(!themeBootstrap("</script>").includes("</script>"));
});
