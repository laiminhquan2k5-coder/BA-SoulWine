const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const read = (file) => readFileSync(join(__dirname, file), "utf8");

function context() {
  const ctx = vm.createContext({
    structuredClone, console, crypto, Intl, setInterval() {}, setTimeout() {}, clearTimeout() {},
    localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { getElementById: () => null, querySelector: () => null }
  });
  for (const file of ["data.js", "ui.js", "workspace.js", "sample-loader.js", "server-sync.js"]) vm.runInContext(read(file), ctx, { filename: file });
  return (code) => vm.runInContext(code, ctx);
}

test("the pushed copy leaves credentials and device state behind", () => {
  const run = context();
  run(`state.credentials = [{ userId: "U-001", hash: "SECRET" }]; state.ui.draftQuote = { code: "BG-DRAFT" }; workspaceStatus.serialized = JSON.stringify(workspaceData());`);
  const pushed = run("JSON.stringify(sharedWorkspaceData())");
  assert.ok(!/SECRET|BG-DRAFT/.test(pushed));
  assert.ok(JSON.parse(pushed).users.length);
});

test("adopting shared data keeps what belongs to this device and still has its links", () => {
  const run = context();
  run(`state.credentials = [{ userId: "U-001", hash: "MINE" }, { userId: "U-GONE", hash: "OLD" }]; state.collapsed = true;
    state.ui.draftQuote = { customerId: "KH-1", lines: [{ sku: "VANG" }] }; state.ui.quoteWorkingCopies = { "BG-1": { customerId: "KH-GONE", lines: [] } };`);
  const adopted = JSON.parse(run(`JSON.stringify(withDeviceData({ users: [{ id: "U-001" }], customers: [{ id: "KH-1" }], products: [{ sku: "VANG" }], orders: [{ code: "SO-1" }] }))`));
  assert.deepEqual(adopted.credentials, [{ userId: "U-001", hash: "MINE" }]);
  assert.equal(adopted.collapsed, true);
  assert.equal(adopted.editor.customerId, "KH-1");
  assert.deepEqual(adopted.workingQuotes, {});
  assert.equal(adopted.orders[0].code, "SO-1");
});

test("a permission refusal is reported and keeps the session", async () => {
  const run = context();
  run(`Object.assign(serverSync, { enabled: true, baseUrl: "http://api", token: "T" }); workspaceStatus.serialized = JSON.stringify(workspaceData());
    renderStorageStatus = () => {}; syncFetch = async () => ({ ok: false, status: 403, data: { code: "workspace_forbidden", message: "Không được thay đổi." } });`);
  await run("serverSyncPushLocal()");
  assert.equal(run("serverSync.token"), "T");
  assert.match(run("serverSync.lastError"), /Không được thay đổi/);
});

test("a save made while a push is running is sent afterwards", async () => {
  const run = context();
  run(`Object.assign(serverSync, { enabled: true, baseUrl: "http://api", token: "T" }); workspaceStatus.serialized = JSON.stringify(workspaceData());
    renderStorageStatus = () => {}; var sent = [];
    syncFetch = async (path, options) => {
      sent.push(JSON.parse(options.body).data.settings.organization.name);
      if (sent.length === 1) { state.settings.organization.name = "Lần hai"; workspaceStatus.serialized = JSON.stringify(workspaceData()); }
      return { ok: true, status: 200, data: { revision: sent.length } };
    };`);
  await run("serverSyncPushLocal()");
  assert.equal(run("sent.join()"), "SoulWine,Lần hai");
});
