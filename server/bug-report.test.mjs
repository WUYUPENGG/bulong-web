import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createAppServer } from "./server.mjs";

async function startServer(t) {
  const bugReportsDir = await mkdtemp(join(tmpdir(), "braumbro-feedback-"));
  const { server } = createAppServer({ bugReportsDir, quiet: true });
  t.after(async () => {
    server.close();
    await rm(bugReportsDir, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  return { bugReportsDir, base };
}

test("screenshots and tickets use the same migrated repository", async t => {
  const { bugReportsDir, base } = await startServer(t);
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
    assert.equal(record.diagnostics, null);
  }
});

test("optional diagnostic ZIP follows repository migration and survives ticket submission", async t => {
  const { bugReportsDir, base } = await startServer(t);
  const zip = Buffer.alloc(22);
  zip.writeUInt32LE(0x06054b50);
  const upload = (body, headers = {}) => fetch(base + "/uploads/diagnostic", {
    method: "POST",
    headers: { "Content-Type": "application/zip", ...headers },
    body,
  });
  for (const [body, headers, code] of [
    [zip, { "Content-Type": "text/plain" }, "invalid_mime"],
    [zip, { "X-Filename": "report.txt" }, "invalid_extension"],
    [Buffer.alloc(0), {}, "empty_file"],
    [Buffer.from("sample"), {}, "invalid_zip_signature"],
  ]) {
    const response = await upload(body, headers);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, code);
  }
  for (const repo of [undefined, "WUYUPENGG/aramhex"]) {
    const response = await upload(zip, repo ? { "X-Target-Repo": repo } : {});
    assert.equal(response.status, 201);
    const diagnostics = await response.json();
    assert.equal(diagnostics.target_repo, "WUYUPENGG/braum-bro");
    const dir = join(bugReportsDir, "WUYUPENGG__braum-bro");
    const file = diagnostics.repo_path.split("/").pop();
    assert.deepEqual(await readFile(join(dir, "diagnostics", file)), zip);
    const ticket = await fetch(base + "/bug-reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "test@example.com", upload_target: { repo }, diagnostics }),
    });
    assert.equal(ticket.status, 201);
    const { ticket_id } = await ticket.json();
    const record = JSON.parse(await readFile(join(dir, "tickets", ticket_id + ".json"), "utf8"));
    assert.deepEqual(record.diagnostics, diagnostics);
  }
});
