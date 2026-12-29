import { policyAllows, ROLES } from "../config.js";
import { badRequest, forbidden } from "../http/http.js";
import { COLLECTIONS, deepEqual } from "./store.js";

const ANY = "*";
const CREATE = "+";
const SALES = ["sales_manager", "sales_staff"];
const KEEPER = ["warehouse_manager"];
const WAREHOUSE = ["warehouse_manager", "warehouse_staff"];
const ACCOUNTANT = ["accountant"];

const RECORD_KEYS = { ...Object.fromEntries(Object.entries(COLLECTIONS).map(([name, { key }]) => [name, key])), audit: "id" };
const DEVICE_KEYS = ["credentials", "notifications", "editor", "workingQuotes", "tableViews", "collapsed"];
const PERSONAL_SETTINGS = ["notifications", "display"];
const IDENTITY_FIELDS = ["id", "code", "sku", "customerId"];
// Records that follow the visibility of the business record they point to.
const REFERENCE_FIELDS = { approvals: "ref", documents: "record", audit: "object" };
// The UI recomputes these on every render, from whatever orders the role can see.
const DERIVED_FIELDS = { customers: "ar" };

const ISSUE_FIELDS = ["issueReadiness", "issueRequest", "issueRequests"];
const PAYMENT_EFFECTS = { orders: ["paid", "status", "eligibleAt", ...ISSUE_FIELDS], contracts: ["paid"], customers: ["ar"], documents: [CREATE] };
const STOCK_READS = { orders: ["type", "status", "paid", "total", "contract", "lines"], contracts: ["status", "scheme", "value", "paid", "lines", "shipments"] };

const COMMON_READS = {
  users: ["name", "email", "dept", "role", "roleIds", "status"],
  suppliers: ["name", "status"],
  stocktakes: ["status", "locked", "scope", "scopeType", "category", "lines"],
  issues: ANY
};

// What each UI action writes. `matrix` is the key the director can reassign in settings.actionRoles.
const ACTIONS = [
  { roles: Object.keys(ROLES), writes: { audit: [CREATE] } },
  { roles: ["sales_manager"], matrix: "new-product", writes: { products: [CREATE, "name", "category", "unit", "origin", "volume", "abv", "supplier", "description", "retail", "wholesale", "min", "conversion", "status"] } },
  { roles: SALES, matrix: "new-quote", writes: { quotes: ANY, approvals: [CREATE] } },
  { roles: SALES, matrix: "new-order", writes: { ...PAYMENT_EFFECTS, orders: [CREATE, "lines", "total", "address", "status", "cancelReason", "paymentAdjustment", ...ISSUE_FIELDS], products: ["held"], reservations: [CREATE, "status", "qty"], movements: [CREATE], payments: [CREATE] } },
  { roles: ["accountant", "sales_staff"], matrix: "open-payment", writes: { ...PAYMENT_EFFECTS, payments: [CREATE], approvals: [CREATE] } },
  { roles: KEEPER, matrix: "open-reserve", reads: STOCK_READS, writes: { products: ["held"], orders: ["lines", "status", ...ISSUE_FIELDS], reservations: [CREATE, "status"], movements: [CREATE] } },
  { roles: SALES, matrix: "request-issue", writes: { orders: ISSUE_FIELDS } },
  { roles: KEEPER, matrix: "issue-order", reads: STOCK_READS, writes: { products: ["physical", "held"], orders: ["lines", "status", ...ISSUE_FIELDS], issues: [CREATE], reservations: ["status"], movements: [CREATE], documents: [CREATE], deliveries: [CREATE], contracts: ["shipments"] } },
  { roles: KEEPER, matrix: "confirm-receipt", writes: { products: ["physical", "damaged"], movements: [CREATE], receipts: ["status", "threshold", "decidedAt", "decidedBy", "varianceNote"], suppliers: ["lastDelivery"], purchaseOrders: ["status"] } },
  { roles: KEEPER, matrix: "new-purchase-request", writes: { purchaseRequests: [CREATE], approvals: [CREATE] } },
  { roles: KEEPER, matrix: "complete-stocktake", writes: { stocktakes: ANY, products: ["physical"], movements: [CREATE] } },

  { roles: SALES, writes: { customers: ANY, quotes: ["confirmed"], returns: [CREATE] } },
  { roles: SALES, writes: { contracts: [CREATE, "checklist", "status", "signedAt", "scheme", "due", "revisions", "changeRequest", "shipments"], orders: ISSUE_FIELDS } },
  { roles: ["sales_manager"], writes: { contracts: ["scanName", "scanId", "cancelReason", "cancelledAt", "cancelledBy"], documents: [CREATE, "file", "fileId"], customers: ["ar"] } },
  { roles: [...SALES, ...KEEPER], writes: { deliveries: ANY, orders: ["status", ...ISSUE_FIELDS], contracts: ["shipments"], documents: [CREATE] } },

  { roles: ACCOUNTANT, writes: { ...PAYMENT_EFFECTS, approvals: ["status", "decidedAt", "decidedBy", "decisionNote", "decidedById", "decidedRole"], payments: ["status", "confirmedBy", "confirmedById", "confirmedAt"], purchaseRequests: ["approvals", "status"] } },
  { roles: ACCOUNTANT, writes: { contracts: ["checklist", "status", "signedAt", "scanName", "scanId", "changeRequest", "changeRequestResolved"], documents: [CREATE, "file", "fileId"] } },
  { roles: ACCOUNTANT, writes: { suppliers: ["catalog"], purchaseOrders: ["supplierPayments"], receipts: ["costAdjustment"], returns: ["status", "resolutionEvidence", "financialResolution"] } },

  { roles: WAREHOUSE, reads: { purchaseOrders: ["supplier", "request", "receiveDate", "lines"] }, writes: { receipts: [CREATE, "lines", "evidence", "varianceNote"], purchaseOrders: ["receipt", "status"], stocktakes: ["lines"] } },
  { roles: WAREHOUSE, reads: { orders: ["type", "status", "contract", "lines"], deliveries: ["order", "issue", "status", "items", "acceptedItems", "returned", "retryClosedAt", "contract", "shipmentId"] }, writes: { returns: ANY } },
  { roles: KEEPER, writes: { suppliers: ANY, purchaseOrders: [CREATE], products: ["min", "physical", "damaged"], orders: ["lines", "status", ...ISSUE_FIELDS], movements: [CREATE] } }
];

const DECISION_RULES = {
  quotes: ({ previous, next }) => previous && !["draft", "rejected"].includes(previous.status)
    ? deepEqual({ ...previous, confirmed: next.confirmed }, next)
    : ["draft", "pending", "rejected"].includes(next.status),
  payments: ({ role, previous, next }) => next.status === previous?.status || next.status === "pending_confirm" || role === "accountant" || (next.status === "confirmed" && next.method === "Tiền mặt"),
  approvals: ({ role, previous, next }) => previous
    ? next.status === previous.status || previous.assignee === role || (role === "accountant" && previous.type === "purchase" && next.status === "cancelled")
    : next.status === "pending",
  purchaseRequests: ({ role, previous, next }) => {
    const approved = (record, step) => !!record?.approvals?.[step];
    return approved(next, "director") === approved(previous, "director")
      && (role === "accountant" || approved(next, "accountant") === approved(previous, "accountant"))
      && (next.status !== "approved" || (approved(next, "accountant") && approved(next, "director")));
  },
  contracts: ({ role, previous, next }) => Object.entries(next.checklist ?? {}).every(([step, done]) => !done || previous?.checklist?.[step] || policyAllows(role, `contracts.checklist.${step}`))
    && (!!previous || (next.status === "checking" && !next.paid)),
  products: ({ previous, next }) => !!previous || !next.physical,
  audit: ({ userId, previous, next }) => !!previous || next.actorId === userId
};

function deny(role, name) {
  forbidden("workspace_forbidden", `Vai trò ${ROLES[role]} không được thay đổi mục ${name} của dữ liệu dùng chung.`);
}

function createAccess(role, data) {
  const granted = ACTIONS.filter(({ roles, matrix }) => (data.settings?.actionRoles?.[matrix] ?? roles).includes(role));
  const combine = (lists) => (lists.includes(ANY) ? ANY : lists.flat());
  const writes = (name) => combine(granted.map((action) => action.writes[name] ?? []));
  const reads = (name) => policyAllows(role, `${name}.read`) || writes(name) === ANY
    ? ANY
    : combine([COMMON_READS[name] ?? [], ...granted.map((action) => action.reads?.[name] ?? []), writes(name)]);
  return { reads, writes };
}

const mayWrite = (fields, field) => fields === ANY || fields.includes(field);

function blank(value) {
  if (Array.isArray(value)) return [];
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, blank(item)]));
  return { string: "", number: 0, boolean: false }[typeof value] ?? null;
}

function viewRecord(record, fields) {
  if (fields === ANY) return record;
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, IDENTITY_FIELDS.includes(key) || fields.includes(key) ? value : blank(value)]));
}

function withoutDeviceKeys(data) {
  return Object.fromEntries(Object.entries(data).filter(([key]) => !DEVICE_KEYS.includes(key)));
}

function requireValidShape(data) {
  const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
  for (const [name, value] of Object.entries(data)) {
    const valid = RECORD_KEYS[name] && name !== "settings" ? Array.isArray(value) && value.every(isObject) : !["settings", "attachments"].includes(name) || isObject(value);
    if (!valid) badRequest("invalid_input", `Danh mục ${name} không hợp lệ.`);
  }
}

export function viewWorkspace({ role, userId }, data) {
  const shared = withoutDeviceKeys(data);
  if (role === "director") return shared;
  const { reads } = createAccess(role, data);
  const visibleKeys = new Set(Object.entries(RECORD_KEYS).flatMap(([name, key]) => (Array.isArray(shared[name]) && reads(name) === ANY ? shared[name].map((record) => record[key]) : [])));
  const view = {};
  for (const [name, value] of Object.entries(shared)) {
    if (name === "attachments") view[name] = Object.fromEntries(Object.entries(value).filter(([, file]) => visibleKeys.has(file.reference)));
    else if (!Array.isArray(value)) view[name] = value;
    else view[name] = value.map((record) => {
      const isRelated = visibleKeys.has(record[REFERENCE_FIELDS[name]]) || (name === "audit" && record.actorId === userId);
      return viewRecord(record, isRelated ? ANY : reads(name));
    });
  }
  return view;
}

function mergeRecords(name, stored, visible, incoming, { role, userId, fields }) {
  const key = RECORD_KEYS[name];
  const storedByKey = new Map(stored.map((record) => [record[key], record]));
  const visibleByKey = new Map(visible.map((record) => [record[key], record]));
  const seen = new Set();
  const merged = incoming.map((record) => {
    const previous = storedByKey.get(record[key]);
    const shown = visibleByKey.get(record[key]);
    if (seen.has(record[key])) deny(role, name);
    seen.add(record[key]);
    if (deepEqual(record, shown) || deepEqual(record, previous)) return previous;
    if (!previous && !mayWrite(fields, CREATE)) deny(role, name);
    const next = { ...previous };
    for (const field of new Set([...Object.keys(record), ...Object.keys(shown ?? {})])) {
      if (deepEqual(record[field], shown?.[field])) continue;
      if (previous && !mayWrite(fields, field)) {
        if (DERIVED_FIELDS[name] === field) continue;
        deny(role, name);
      }
      if (record[field] === undefined) delete next[field];
      else next[field] = record[field];
    }
    if (DECISION_RULES[name]?.({ role, userId, previous, next }) === false) deny(role, name);
    return next;
  });
  if (stored.some((record) => !seen.has(record[key]))) deny(role, name);
  return merged;
}

// A file is saved before the record it belongs to, so its uploader may not see it on the next read.
function mergeAttachments(stored, incoming, role) {
  if (Object.entries(incoming).some(([id, file]) => stored[id] && !deepEqual(file, stored[id]))) deny(role, "attachments");
  return { ...stored, ...incoming };
}

function mergeSettings(stored, incoming, role) {
  for (const key of new Set([...Object.keys(stored), ...Object.keys(incoming)])) {
    if (!PERSONAL_SETTINGS.includes(key) && !deepEqual(stored[key], incoming[key])) deny(role, "settings");
  }
  return incoming;
}

export function mergeWorkspace({ role, userId }, stored, data) {
  const incoming = withoutDeviceKeys(data);
  requireValidShape(incoming);
  if (role === "director") return incoming;
  if (!stored) forbidden("workspace_forbidden", "Giám đốc cần khởi tạo dữ liệu dùng chung trước.");
  const visible = viewWorkspace({ role, userId }, stored);
  const { writes } = createAccess(role, stored);
  const merged = withoutDeviceKeys(stored);
  for (const name of new Set([...Object.keys(incoming), ...Object.keys(visible)])) {
    if (deepEqual(incoming[name], visible[name])) continue;
    if (name === "settings") merged[name] = mergeSettings(stored[name] ?? {}, incoming[name] ?? {}, role);
    else if (name === "attachments") merged[name] = mergeAttachments(stored[name] ?? {}, incoming[name] ?? {}, role);
    else if (RECORD_KEYS[name]) merged[name] = mergeRecords(name, stored[name] ?? [], visible[name] ?? [], incoming[name] ?? [], { role, userId, fields: writes(name) });
    else deny(role, name);
  }
  return merged;
}
