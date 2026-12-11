const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

function fixture() {
  const ctx = vm.createContext({ Intl, structuredClone, document: { getElementById: () => null, querySelector: () => null } });
  const run = (code) => vm.runInContext(code, ctx);
  for (const file of ["data.js", "ui.js", "workspace.js", "workflows.js", "management.js", "views.js"]) vm.runInContext(readFileSync(join(__dirname, file), "utf8"), ctx, { filename: file });
  run(`
    state.loggedIn = true; state.role = "accountant"; state.activeUserId = "U-002";
    let message = "", openForm = null;
    persistWorkspace = () => true;
    function render() {}
    function closeDialog() { openForm = null; }
    function toast(text) { message = text; }
    function formError(text) { message = text; return false; }
    function showForm(title, fields, submit) { openForm = { title, fields, submit }; }
    function formData(values) { return { get: key => values[key] ?? null, has: key => key in values, getAll: key => [].concat(values[key] ?? []) }; }
    state.suppliers = [{ id: "NCC-1", name: "Vinimport" }];
    state.purchaseOrders = [{ code: "PO-1", supplier: "NCC-1", amount: 10000000, status: "receiving", terms: "30 ngày", supplierPayments: [{ reference: "UNC-0", amount: 6000000 }] }];
  `);
  return run;
}

test("supplier payments cannot add up to more than the purchase order value", async () => {
  const run = fixture();
  run('showPurchaseFinanceForm("PO-1")');
  await run('openForm.submit(formData({ amount: "4000001", reference: "UNC-1", date: isoDate(todayText()), evidence: { name: "unc.pdf" }, verified: "on" }))');
  assert.match(run("message"), /không được vượt giá trị đơn đặt hàng/);
  assert.equal(run("state.purchaseOrders[0].supplierPayments.length"), 1);
});
