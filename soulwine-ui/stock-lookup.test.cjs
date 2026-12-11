const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

function fixture() {
  const ctx = vm.createContext({ Intl, structuredClone, document: { getElementById: () => null } });
  const run = (code) => vm.runInContext(code, ctx);
  for (const file of ["data.js", "ui.js", "workspace.js", "workflows.js", "management.js", "views.js"]) vm.runInContext(readFileSync(join(__dirname, file), "utf8"), ctx, { filename: file });
  run(`
    state.customers = [{ id: "KH-001", name: "Công ty Minh An" }, { id: "KH-002", name: "Trần Văn Hùng" }];
    state.products = [{ sku: "RV-01", name: "Rượu vang đỏ", unit: "Chai" }, { sku: "RV-02", name: "Rượu vang trắng", unit: "Chai" }];
    state.reservations = [
      { id: "GR-1", order: "SO-1", customerId: "KH-001", sku: "RV-01", qty: 2, since: "01/12/2026", expiry: "", status: "holding" },
      { id: "GR-2", order: "SO-2", customerId: "KH-002", sku: "RV-02", qty: 3, since: "01/12/2026", expiry: "", status: "holding" }
    ];
    state.movements = [
      { id: "MV-1", time: "28/11/2026 09:00", sku: "RV-01", type: "Nhập kho", qty: 5, ref: "PN-1", user: "" },
      { id: "MV-2", time: "02/12/2026 10:00", sku: "RV-01", type: "Giữ hàng", qty: 2, ref: "SO-1", user: "" }
    ];
  `);
  return run;
}

test("reservations can be searched by customer, order or product", () => {
  const run = fixture();
  run('state.ui.reservationSearch = "minh an"');
  assert.deepEqual(Array.from(run("filteredReservations().map(item => item.id)")), ["GR-1"]);
  run('state.ui.reservationSearch = "so-2"');
  assert.deepEqual(Array.from(run("filteredReservations().map(item => item.id)")), ["GR-2"]);
  assert.match(run("viewReservations()"), /data-list-search="reservations"/);
});

test("the stock card filters by day range", () => {
  const run = fixture();
  run('state.ui.movementDateFrom = "2026-12-01"; state.ui.movementDateTo = "2026-12-31"');
  assert.deepEqual(Array.from(run("filteredMovements().map(item => item.id)")), ["MV-2"]);
  run('state.ui.movementDateFrom = ""; state.ui.movementDateTo = "2026-11-30"');
  assert.deepEqual(Array.from(run("filteredMovements().map(item => item.id)")), ["MV-1"]);
  assert.match(run("viewMovements()"), /data-movements-date="from"/);
});
