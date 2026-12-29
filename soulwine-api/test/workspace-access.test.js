import { test } from "node:test";
import assert from "node:assert/strict";
import { startApi } from "../test-support/start-api.js";

const user = (id, role) => ({ id, name: id, email: `${id.toLowerCase()}@soulwine.vn`, phone: "0900000000", roleIds: [role], status: "user_active" });
const sharedData = () => ({
  users: [user("U-001", "director"), user("U-004", "sales_staff"), user("U-005", "warehouse_staff")],
  credentials: [{ userId: "U-001", email: "u-001@soulwine.vn", salt: "SALT", hash: "SECRET-HASH" }],
  settings: { organization: { name: "SoulWine" }, rules: { receiptTolerance: 5 }, notifications: { stock: true }, display: { density: "compact" } },
  products: [{ sku: "VANG", name: "Vang", retail: 150, wholesale: 100, physical: 10, held: 0, damaged: 0, status: "product_active" }],
  customers: [{ id: "KH-1", name: "Khách", ar: 150 }],
  quotes: [{ code: "BG-1", customerId: "KH-1", status: "pending", confirmed: false, lines: [{ sku: "VANG", qty: 1, price: 100 }] }],
  contracts: [{ code: "HD-1", customerId: "KH-1", status: "pending_sign", value: 100, paid: 0, lines: [], shipments: [], checklist: { accountantCheck: true, directorSign: false } }],
  orders: [{ code: "SO-1", customerId: "KH-1", status: "pending_payment", total: 150, paid: 0, lines: [{ sku: "VANG", qty: 1, held: 0, shipped: 0 }] }],
  payments: [{ id: "PAY-1", record: "SO-1", method: "Chuyển khoản", amount: 150, status: "pending_confirm" }],
  approvals: [
    { id: "AP-1", type: "payment", ref: "PAY-1", assignee: "accountant", status: "pending", amount: 150 },
    { id: "AP-2", type: "purchase", ref: "YCM-1", assignee: "director", status: "pending", amount: 999 }
  ],
  purchaseRequests: [{ code: "YCM-1", status: "pending", amount: 999, lines: [], approvals: { accountant: false, director: false } }],
  stocktakes: [{ code: "KK-1", status: "counting", locked: true, lines: [{ sku: "VANG", system: 10, count: null }] }],
  audit: [{ id: "A-1", actorId: "U-001", object: "PAY-1", detail: "150 đồng" }],
  attachments: { F1: { id: "F1", type: "application/pdf", reference: "PAY-1", content: "AAAA" } }
});

async function workspace(t) {
  const { api, tokens } = await startApi(t);
  const read = async (role) => (await api("GET", "/api/workspace", tokens[role])).data;
  const write = (role, { revision, data }) => api("PUT", "/api/workspace", tokens[role], { version: 1, baseRevision: revision, data });
  const change = async (role, edit) => {
    const current = await read(role);
    edit(current.data);
    return write(role, current);
  };
  const denied = async (role, edit) => {
    const before = await read("director");
    const result = await change(role, edit);
    assert.equal(result.status, 403, JSON.stringify(result.data));
    assert.equal(result.data.code, "workspace_forbidden");
    assert.deepEqual(await read("director"), before);
  };
  return { read, write, change, denied, start: () => write("director", { revision: 0, data: sharedData() }) };
}

test("only the director can create the first shared copy", async (t) => {
  const { write, start } = await workspace(t);
  assert.equal((await write("sales_staff", { revision: 0, data: sharedData() })).status, 403);
  assert.equal((await start()).status, 200);
});

test("password hashes never enter or leave the shared copy", async (t) => {
  const { read, start } = await workspace(t);
  await start();
  for (const role of ["director", "accountant", "sales_manager", "sales_staff", "warehouse_manager", "warehouse_staff"]) {
    assert.ok(!JSON.stringify(await read(role)).includes("SECRET-HASH"), role);
  }
});

test("a role receives only the data its permissions cover", async (t) => {
  const { read, start } = await workspace(t);
  await start();
  const { data } = await read("warehouse_staff");
  assert.equal(data.products[0].physical, 10);
  assert.deepEqual(data.payments, [{ id: "PAY-1", record: "", method: "", amount: 0, status: "" }]);
  assert.equal(data.contracts[0].value, 0);
  assert.equal(data.orders[0].total, 0);
  assert.equal(data.approvals[0].amount, 0);
  assert.equal(data.audit[0].detail, "");
  assert.equal(data.users[0].phone, "");
  assert.deepEqual(data.attachments, {});
  const sales = (await read("sales_staff")).data;
  assert.equal(sales.payments[0].amount, 150);
  assert.equal(sales.attachments.F1.content, "AAAA");
  assert.equal(sales.approvals[1].amount, 0);
  assert.deepEqual((await read("director")).data.payments, sharedData().payments);
});

test("a role saves its own work without losing the data hidden from it", async (t) => {
  const { read, change, start } = await workspace(t);
  await start();
  const counted = await change("warehouse_staff", (data) => {
    data.stocktakes[0].lines[0].count = 9;
    data.audit.unshift({ id: "A-2", actorId: "U-005", object: "KK-1", detail: "Đếm" });
  });
  assert.equal(counted.status, 200, JSON.stringify(counted.data));
  const { data } = await read("director");
  assert.equal(data.stocktakes[0].lines[0].count, 9);
  assert.deepEqual(data.audit.map((entry) => entry.id), ["A-2", "A-1"]);
  for (const name of ["payments", "contracts", "orders", "users", "attachments"]) assert.deepEqual(data[name], sharedData()[name], name);
});

test("a file uploaded before its record can be saved again but not replaced", async (t) => {
  const { read, write, denied, start } = await workspace(t);
  await start();
  const current = await read("sales_staff");
  current.data.attachments.F2 = { id: "F2", type: "application/pdf", reference: "PAY-2", content: "BBBB" };
  assert.equal((await write("sales_staff", current)).status, 200);
  current.data.payments.push({ id: "PAY-2", record: "SO-1", method: "Chuyển khoản", amount: 1, status: "pending_confirm" });
  assert.equal((await write("sales_staff", { ...current, revision: 2 })).status, 200);
  await denied("sales_staff", (data) => { data.attachments.F2.content = "CCCC"; });
});

test("a balance recomputed from hidden orders is ignored", async (t) => {
  const { read, change, start } = await workspace(t);
  await start();
  assert.equal((await change("warehouse_staff", (data) => { data.customers[0].ar = 0; })).status, 200);
  assert.equal((await read("director")).data.customers[0].ar, 150);
});

test("a role cannot change data outside its permissions", async (t) => {
  const { denied, start } = await workspace(t);
  await start();
  await denied("warehouse_staff", (data) => { data.users[2].roleIds = ["director"]; });
  await denied("warehouse_staff", (data) => { data.orders = []; });
  await denied("warehouse_staff", (data) => { data.payments[0].status = "confirmed"; });
  await denied("sales_staff", (data) => { data.products[0].retail = 1; });
  await denied("sales_staff", (data) => { data.settings.rules.receiptTolerance = 100; });
  await denied("sales_staff", (data) => { data.settings.actionRoles = { "new-product": ["sales_staff"] }; });
  await denied("accountant", (data) => { data.audit.pop(); });
  await denied("accountant", (data) => { data.audit.unshift({ id: "A-9", actorId: "U-001", object: "", detail: "Mạo danh" }); });
  await denied("sales_staff", (data) => { data.extra = true; });
});

test("a decision needs the role that owns it", async (t) => {
  const { denied, start } = await workspace(t);
  await start();
  await denied("sales_staff", (data) => { data.quotes[0].status = "approved"; });
  await denied("sales_staff", (data) => { data.quotes[0].lines[0].price = 1; });
  await denied("sales_staff", (data) => { data.payments.push({ id: "PAY-2", record: "SO-1", method: "Chuyển khoản", amount: 1, status: "confirmed" }); });
  await denied("sales_staff", (data) => { data.contracts[0].checklist.directorSign = true; });
  await denied("sales_staff", (data) => { data.approvals.push({ id: "AP-3", ref: "BG-1", assignee: "director", status: "approved" }); });
  await denied("accountant", (data) => { data.approvals[1].status = "approved"; });
  await denied("accountant", (data) => { data.purchaseRequests[0].approvals.director = true; });
});

test("the accountant confirms a payment with every linked record", async (t) => {
  const { read, change, start } = await workspace(t);
  await start();
  const result = await change("accountant", (data) => {
    data.approvals[0].status = "approved";
    data.payments[0].status = "confirmed";
    Object.assign(data.orders[0], { paid: 150, status: "eligible" });
    data.customers[0].ar = 0;
    data.documents = [{ code: "PAY-1", type: "Phiếu thu", record: "SO-1" }];
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal((await read("director")).data.orders[0].paid, 150);
});

test("the permission matrix set by the director applies on the server", async (t) => {
  const { change, denied, start } = await workspace(t);
  await start();
  const rename = (data) => { data.products[0].name = "Vang đỏ"; };
  await denied("warehouse_manager", rename);
  await change("director", (data) => { data.settings.actionRoles = { "new-product": ["warehouse_manager"] }; });
  assert.equal((await change("warehouse_manager", rename)).status, 200);
  await denied("sales_manager", (data) => { data.products[0].name = "Khác"; });
});
