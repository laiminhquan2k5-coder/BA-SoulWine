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
    let message = "", openForm = null, route = "";
    persistWorkspace = () => true;
    function render() {}
    function navigate(next) { route = next; }
    function closeDialog() { openForm = null; }
    function toast(text) { message = text; }
    function formError(text) { message = text; return false; }
    function showForm(title, fields, submit) { openForm = { title, fields, submit }; }
    function formData(values) { return { get: key => values[key] ?? null, getAll: key => [].concat(values[key] ?? []) }; }
    state.customers = [
      { id: "KH-002", name: "Trần Văn Hùng", type: "Bán lẻ", phone: "0901000003", address: "5 Kim Mã", ar: 0 },
      { id: "KH-003", name: "Lê Thị Lan", type: "Bán lẻ", phone: "0901000004", address: "", ar: 0 }
    ];
    state.products = [{ sku: "RV-01", name: "Rượu vang đỏ", unit: "Chai", retail: 500000, wholesale: 400000, physical: 10, held: 2, damaged: 0, min: 0, status: "product_active" }];
    const retail = { customer: "KH-002", channel: "Tại quầy", receive: "Nhận tại quầy", paid: "no", reference: "", cartSku: ["RV-01"], cartQty: ["2"] };
  `);
  return run;
}

test("a retail order line shows the available stock and the order keeps its delivery method", () => {
  const run = fixture();
  run("showRetailCart()");
  assert.match(run("openForm.fields"), /Khả dụng 8/);
  assert.match(run("openForm.fields"), /name="receive"/);
  run('openForm.submit(formData({ ...retail, receive: "Giao tận nơi" }))');
  const order = JSON.parse(run("JSON.stringify(state.orders[0])"));
  assert.equal(order.receive, "Giao tận nơi");
  assert.equal(order.address, "5 Kim Mã");
  assert.equal(order.status, "pending_payment");
});

test("home delivery needs a customer address", () => {
  const run = fixture();
  run('showRetailCart(); openForm.submit(formData({ ...retail, customer: "KH-003", receive: "Giao tận nơi" }))');
  assert.match(run("message"), /chưa có địa chỉ/);
  assert.equal(run("state.orders.length"), 0);
});

test("a likely duplicate order is flagged once and created only after the user insists", () => {
  const run = fixture();
  run("showRetailCart(); openForm.submit(formData(retail))");
  const first = run("state.orders[0].code");
  run("showRetailCart(); openForm.submit(formData(retail))");
  assert.match(run("message"), new RegExp(`trùng đơn ${first}`));
  assert.equal(run("state.orders.length"), 1);
  run("openForm.submit(formData(retail))");
  assert.equal(run("state.orders.length"), 2);
  run('showRetailCart(); openForm.submit(formData({ ...retail, cartQty: ["1"] }))');
  assert.equal(run("state.orders.length"), 3, "a different quantity is not a duplicate");
});

test("the quote page shows the director's decision and rejection reason", () => {
  const run = fixture();
  run(`
    state.quotes = [{ code: "BG-2026-0001", customerId: "KH-002", channel: "Bán sỉ", owner: "Phạm Thị Khánh Huyền", validUntil: "31/12/2099", status: "rejected", version: 1, createdAt: "01/12/2026", lines: [], note: "", confirmed: false, approvalId: "AP-001" }];
    state.approvals = [{ id: "AP-001", type: "discount", ref: "BG-2026-0001", status: "rejected", decidedBy: "Nguyễn Như Quỳnh", decidedAt: "02/12/2026 09:00", decisionNote: "Chiết khấu vượt chính sách", evidence: [], lines: [] }];
    state.routeParam = "BG-2026-0001";
  `);
  const html = run('viewQuoteBuilder("BG-2026-0001")');
  assert.match(html, /AP-001 · Từ chối/);
  assert.match(html, /Chiết khấu vượt chính sách/);
});

test("the order list can show completed and cancelled orders", () => {
  const run = fixture();
  run(`state.orders = [{ code: "SO-1", status: "cancelled", type: "Bán lẻ", customerId: "KH-002", owner: "", channel: "", created: "01/12/2026", lines: [] }, { code: "SO-2", status: "completed", type: "Bán lẻ", customerId: "KH-002", owner: "", channel: "", created: "01/12/2026", lines: [] }]`);
  run('state.ui.orderFilter = "cancelled"');
  assert.deepEqual(Array.from(run("filteredOrders().map(order => order.code)")), ["SO-1"]);
  assert.match(run("viewOrders()"), /Đã hủy/);
});
