import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createAppServer } from "./server.mjs";

test("screenshots and tickets use the same migrated repository", async t => {
  const bugReportsDir = await mkdtemp(join(tmpdir(), "braumbro-feedback-"));
  const { server } = createAppServer({ bugReportsDir, quiet: true });
  t.after(async () => {
    server.close();
    await rm(bugReportsDir, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const png = await readFile(new URL("../site/public/assets/brand-icon.png", import.meta.url));

  for (const [repo, expected] of [
    [undefined, "WUYUPENGG/braum-bro"],
    ["WUYUPENGG/aramhex", "WUYUPENGG/braum-bro"],
    ["WUYUPENGG/aramhex-web", "WUYUPENGG/bulong-web"],
    ["wuyupeng/aramhex", "wuyupeng/aramhex"],
    ["owner/project", "owner/project"],
  ]) {
    const headers = { "Content-Type": "image/png" };
    if (repo) headers["X-Target-Repo"] = repo;
    const upload = await fetch(base + "/uploads/screenshot", { method: "POST", headers, body: png });
    assert.equal(upload.status, 201);
    const screenshot = await upload.json();
    assert.equal(screenshot.target_repo, expected);
    const ticket = await fetch(base + "/bug-reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "test@example.com", upload_target: { repo }, screenshot }),
    });
    assert.equal(ticket.status, 201);
    const { ticket_id } = await ticket.json();
    const file = join(bugReportsDir, expected.replace("/", "__"), "tickets", ticket_id + ".json");
    const record = JSON.parse(await readFile(file, "utf8"));
    assert.equal(record.upload_target.repo, expected);
    assert.equal(record.screenshot.asset_id, screenshot.asset_id);
  }
});
