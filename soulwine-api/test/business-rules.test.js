import { test } from "node:test";
import assert from "node:assert/strict";
import { startApi } from "../test-support/start-api.js";

async function shop(t) {
  const context = await startApi(t);
  context.store.transact({ action: "test.fixture" }, (tx) => {
    tx.list("products").push({ sku: "VANG", name: "Vang", unit: "Chai", retail: 150, wholesale: 100, min: 0, physical: 50, held: 0, damaged: 0, status: "product_active" });
    tx.list("customers").push({ id: "KH-1", name: "Khách", phone: "0900000000" });
    tx.list("suppliers").push({ id: "NCC-1", name: "Nhà cung cấp" });
  });
  const approvalFor = (ref, assignee) => context.store.list("approvals").find((item) => item.ref === ref && item.assignee === assignee);
  const decide = (ref, role, approve) => context.api("POST", `/api/approvals/${approvalFor(ref, role).id}/decide`, context.tokens[role], { approve, reason: "Lý do" });
  return { ...context, decide };
}

test("a quote keeps its line discount through approval and contract", async (t) => {
  const { api, store, tokens, decide } = await shop(t);
  const quote = await api("POST", "/api/quotes", tokens.sales_staff, { customerId: "KH-1", lines: [{ sku: "VANG", qty: 20, price: 100, discount: 10 }] });
  assert.equal(quote.data.lines[0].discount, 10);
  await api("POST", `/api/quotes/${quote.data.code}/submit`, tokens.sales_staff, { confirmed: "Email khách" });
  assert.equal(store.list("approvals").at(-1).amount, 1800);
  await decide(quote.data.code, "director", true);
  const contract = await api("POST", "/api/contracts", tokens.sales_staff, { fromQuote: quote.data.code, scheme: "50/50", due: "2027-01-31" });
  assert.equal(contract.data.value, 1800);
});

test("a quote rejects a discount outside 0 to 100 percent", async (t) => {
  const { api, tokens } = await shop(t);
  for (const discount of [-1, 100.5, "abc"]) {
    const quote = await api("POST", "/api/quotes", tokens.sales_staff, { customerId: "KH-1", lines: [{ sku: "VANG", qty: 1, discount }] });
    assert.equal(quote.status, 400, `discount ${discount}`);
  }
});

test("a retail order always uses the retail price", async (t) => {
  const { api, tokens } = await shop(t);
  const order = (line) => api("POST", "/api/orders", tokens.sales_staff, { customerId: "KH-1", lines: [{ sku: "VANG", qty: 2, ...line }] });
  assert.equal((await order({})).data.total, 300);
  assert.equal((await order({ price: 150 })).data.total, 300);
  assert.equal((await order({ price: 1 })).data.code, "invalid_price");
});

test("a rejected payment is closed and can be recorded again", async (t) => {
  const { api, store, tokens, decide } = await shop(t);
  const order = (await api("POST", "/api/orders", tokens.sales_staff, { customerId: "KH-1", lines: [{ sku: "VANG", qty: 2 }] })).data;
  const record = (reference) => api("POST", "/api/payments", tokens.sales_staff, { record: order.code, amount: order.total, reference, fileName: "ck.pdf" });
  const rejected = (await record("CK1")).data;
  await decide(rejected.id, "accountant", false);
  assert.equal(store.find("payments", rejected.id).status, "rejected");
  assert.equal((await api("POST", `/api/payments/${rejected.id}/confirm`, tokens.accountant, {})).status, 409);
  const retry = await record("CK2");
  assert.equal(retry.status, 200);
  await decide(retry.data.id, "accountant", true);
  assert.equal(store.find("orders", order.code).paid, order.total);
});

test("a rejected purchase request stays rejected", async (t) => {
  const { api, store, tokens, decide } = await shop(t);
  for (const [first, second] of [["director", "accountant"], ["accountant", "director"]]) {
    const { code } = (await api("POST", "/api/purchase-requests", tokens.warehouse_manager, { supplier: "NCC-1", note: "Bổ sung", lines: [{ sku: "VANG", qty: 5 }] })).data;
    await decide(code, first, false);
    assert.equal((await decide(code, second, true)).status, 409);
    assert.equal(store.find("purchaseRequests", code).status, "rejected");
    assert.equal((await api("POST", "/api/purchase-orders", tokens.warehouse_manager, { request: code, terms: "30 ngày", receiveDate: "2027-01-10" })).status, 409);
  }
});

test("a returned lot can be received again and links to the previous receipt", async (t) => {
  const { api, store, tokens, decide } = await shop(t);
  await api("PUT", "/api/settings", tokens.director, { rules: { receiptTolerance: 5 } });
  const keeper = tokens.warehouse_manager;
  const request = (await api("POST", "/api/purchase-requests", keeper, { supplier: "NCC-1", note: "Bổ sung", lines: [{ sku: "VANG", qty: 10 }] })).data;
  await decide(request.code, "accountant", true);
  await decide(request.code, "director", true);
  const po = (await api("POST", "/api/purchase-orders", keeper, { request: request.code, terms: "30 ngày", receiveDate: "2027-01-10" })).data.code;
  const receive = async (good) => {
    const receipt = await api("POST", "/api/receipts", keeper, { po });
    await api("POST", `/api/receipts/${receipt.data.code}/evidence`, keeper, { fileName: "bb.pdf" });
    await api("PUT", `/api/receipts/${receipt.data.code}/counts`, keeper, { lines: { VANG: { received: good, good, damaged: 0 } } });
    return receipt.data;
  };
  const refused = await receive(5);
  assert.equal((await api("POST", "/api/receipts", keeper, { po })).status, 409);
  await api("POST", `/api/receipts/${refused.code}/return`, keeper, {});
  const redelivery = await receive(10);
  assert.equal(redelivery.previousReceipt, refused.code);
  assert.equal((await api("POST", `/api/receipts/${redelivery.code}/confirm`, keeper, {})).status, 200);
  assert.equal(store.find("purchaseOrders", po).status, "completed");
  assert.equal(store.find("products", "VANG").physical, 60);
  assert.equal((await api("POST", "/api/receipts", keeper, { po })).status, 409);
});

test("confirming a payment directly closes its pending approval", async (t) => {
  const { api, store, tokens } = await shop(t);
  const order = (await api("POST", "/api/orders", tokens.sales_staff, { customerId: "KH-1", lines: [{ sku: "VANG", qty: 1 }] })).data;
  const payment = (await api("POST", "/api/payments", tokens.sales_staff, { record: order.code, amount: order.total, reference: "CK1", fileName: "ck.pdf" })).data;
  assert.equal((await api("POST", `/api/payments/${payment.id}/confirm`, tokens.accountant, {})).status, 200);
  assert.equal(store.list("approvals").find((item) => item.ref === payment.id).status, "approved");
});
