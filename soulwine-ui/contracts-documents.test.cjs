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
    state.loggedIn = true; state.role = "sales_staff"; state.activeUserId = "U-004";
    let message = "", openForm = null;
    persistWorkspace = () => true;
    function render() {}
    function navigate() {}
    function closeDialog() { openForm = null; }
    function toast(text) { message = text; }
    function formError(text) { message = text; return false; }
    function showForm(title, fields, submit) { openForm = { title, fields, submit }; }
    function formData(values) { return { get: key => values[key] ?? null, getAll: key => [].concat(values[key] ?? []) }; }
    state.customers = [{ id: "KH-001", name: "Công ty Minh An", type: "Bán sỉ", phone: "0901000001", address: "1 Láng Hạ", ar: 0 }];
    state.products = [{ sku: "RV-01", name: "Rượu vang đỏ", unit: "Chai", retail: 500000, wholesale: 400000, physical: 50, held: 0, damaged: 0, min: 0, status: "product_active" }];
    const checklist = { customerConfirm: false, accountantCheck: false, directorSign: false, customerSign: false, scan: false };
    state.contracts = [{ code: "HĐ-1", customerId: "KH-001", quote: "BG-1", owner: "", value: 1000000, paid: 0, status: "checking", scheme: "100%", due: "31/12/2099", lines: [{ sku: "RV-01", qty: 10, price: 100000 }], checklist: { ...checklist }, shipments: [] }];
  `);
  return run;
}

test("sales revises a contract after the accountant asks for changes, and the request closes", () => {
  const run = fixture();
  run(`state.contracts[0].changeRequest = { note: "Sửa hạn thanh toán", by: "Kế toán", at: "01/12/2026 08:00" }; state.contracts[0].changeRequestResolved = false;`);
  assert.match(run('checklistHtml(state.contracts[0])'), /Cập nhật theo yêu cầu/);
  run('dispatchAction("revise-contract", { code: "HĐ-1" })');
  run('openForm.submit(formData({ scheme: "50/50", due: "2099-11-30", note: "" }))');
  assert.match(run("message"), /nội dung đã chỉnh sửa/);
  run('openForm.submit(formData({ scheme: "50/50", due: "2099-11-30", note: "Đổi sang 50/50, hạn 30/11" }))');
  const contract = JSON.parse(run("JSON.stringify(state.contracts[0])"));
  assert.equal(contract.scheme, "50/50");
  assert.equal(contract.due, "30/11/2099");
  assert.equal(contract.changeRequest, null);
  assert.equal(contract.revisions[0].revision, "Đổi sang 50/50, hạn 30/11");
  assert.equal(contract.status, "checking");
});

test("a contract is cancelled only with a reason and after its execution order is cancelled", () => {
  const run = fixture();
  run('state.role = "sales_manager"; state.contracts[0].status = "active"; state.orders = [{ code: "SO-1", contract: "HĐ-1", status: "pending_payment", lines: [] }]');
  run('dispatchAction("cancel-contract", { code: "HĐ-1" })');
  run('openForm.submit(formData({ reason: "" }))');
  assert.match(run("message"), /căn cứ/);
  run('openForm.submit(formData({ reason: "Hai bên thống nhất dừng" }))');
  assert.match(run("message"), /Hủy đơn thực hiện trước/);
  run('state.orders[0].status = "cancelled"; openForm.submit(formData({ reason: "Hai bên thống nhất dừng" }))');
  assert.equal(run("state.contracts[0].status"), "cancelled");
  assert.equal(run("state.contracts[0].cancelReason"), "Hai bên thống nhất dừng");
  run('state.role = "sales_staff"');
  assert.doesNotMatch(run('viewContractDetail("HĐ-1")'), /data-action="cancel-contract"/);
});

test("shipments show the remaining quantity and an overdue or due-soon label", () => {
  const run = fixture();
  run(`state.contracts[0].shipments = [
    { id: "Đợt 1", date: "01/01/2020", items: [{ sku: "RV-01", qty: 4 }], status: "planned" },
    { id: "Đợt 2", date: "01/01/2099", items: [{ sku: "RV-01", qty: 3 }], status: "planned" },
    { id: "Đợt 3", date: "01/01/2020", items: [{ sku: "RV-01", qty: 3 }], status: "delivered" }
  ]`);
  assert.equal(run("shipmentAlert(state.contracts[0].shipments[0])"), "overdue");
  assert.equal(run("shipmentAlert(state.contracts[0].shipments[1])"), "");
  assert.equal(run("shipmentAlert(state.contracts[0].shipments[2])"), "", "a delivered shipment is never overdue");
  run('state.settings.rules.shipmentReminderDays = 100000');
  assert.equal(run("shipmentAlert(state.contracts[0].shipments[1])"), "due");
  assert.match(run("contractShipmentsHtml(state.contracts[0])"), /Còn phải giao/);
});

test("a 50/50 contract that has collected its first half is listed as deposited", () => {
  const run = fixture();
  run('state.contracts[0].status = "active"; state.contracts[0].scheme = "50/50"; state.contracts[0].paid = 500000');
  const record = run('JSON.stringify(arRecords().find(item => item.id === "HĐ-1"))');
  assert.equal(run(`arStatusKey(${record})`), "deposit");
  run("state.contracts[0].paid = 300000");
  assert.equal(run('arStatusKey(arRecords().find(item => item.id === "HĐ-1"))'), "partial");
});

test("a confirmed payment becomes a receipt document that is searchable by customer", () => {
  const run = fixture();
  run('state.contracts[0].status = "active"; state.payments = []; state.documents = []');
  run('applyPayment({ id: "PAY-1", record: "HĐ-1", amount: 200000, status: "pending_confirm" })');
  const docs = JSON.parse(run("JSON.stringify(state.documents)"));
  assert.deepEqual(docs.map((doc) => [doc.code, doc.type, doc.record]), [["PAY-1", "Phiếu thu", "HĐ-1"]]);
  run('state.ui.docFilter = "all"; state.ui.docSearch = "minh an"');
  assert.equal(run("filteredDocuments().length"), 1);
  run('applyPayment({ id: "PAY-2", record: "HĐ-1", amount: 100000, status: "confirmed" })');
  assert.equal(run("state.documents.length"), 1, "an already confirmed payment adds no receipt");
});
