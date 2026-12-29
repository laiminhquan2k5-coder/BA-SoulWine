import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { createApp } from "../server.js";
import { config } from "../src/config.js";

export async function startApi(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "soulwine-fixture-"));
  const { server, store } = createApp(dataDir, { logging: false });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const api = async (method, route, token, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body && JSON.stringify(body)
    });
    return { status: response.status, data: await response.json() };
  };
  const tokens = {};
  for (const account of config.seedAccounts) {
    const login = await api("POST", "/api/auth/login", null, { email: account.email, password: config.initialPasswords[account.id] });
    tokens[account.roleIds[0]] = login.data.token;
  }
  return { api, store, tokens };
}
