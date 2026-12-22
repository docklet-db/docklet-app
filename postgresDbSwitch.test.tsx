// End-to-end headless UI tests for PostgreSQL current database indicator
// in Sidebar / QueryBar / StatusBar and one-click database switching.
import { expect, open as openApp, test } from "nsh/test";
import { withDrivers } from "./testDrivers";
import { withPaging } from "./testPaging";
import type { DriverInfo } from "./src/types/database";

const PG_DRIVER: DriverInfo = {
  id: "postgres",
  kind: "postgres",
  name: "PostgreSQL",
  description: "PostgreSQL 10 至 17",
  version: "0.1.3",
  apiVersion: "0.1.6",
  executable: "docklet-driver-postgres",
  settings: [],
  dir: "/drivers/postgres",
  enabled: true,
  status: "ready",
  values: {},
};

function postgresStubs(initialDb = "postgres") {
  let saved: unknown[] = [
    {
      id: "pg-home",
      name: "Home PGSQL",
      schemas: ["custom_old_schema"],
      config: { kind: "postgres", host: "127.0.0.1", port: 5432, database: initialDb, user: "dev" },
    },
  ];
  let seq = 0;
  const sessionDb = new Map<string, string>();
  const connectedDbs: string[] = [];

  const tablesByDb: Record<string, string[]> = {
    postgres: [],
    devdb: ["bendan_auto_reply_events", "bendan_lc_messages"],
    analytics: ["daily_metrics"],
  };
  const schemasByDb: Record<string, string[]> = {
    postgres: ["public", "custom_old_schema"],
    devdb: ["public"],
    analytics: ["public", "reporting"],
  };

  const base = withPaging(
    withDrivers(
      {
        "Vault.listConnections": () => JSON.stringify(saved),
        "Vault.saveConnections": (json: string) => {
          saved = JSON.parse(json);
          return "null";
        },
        "Vault.hasPassword": () => "true",
        "Vault.setPassword": () => "null",
        "Vault.deletePassword": () => "null",
        "Vault.addHistory": () => "null",
        "Vault.listHistory": () => "[]",
        "Vault.listSnippets": () => "[]",
        "Vault.getPreference": () => "null",
        "Vault.setPreference": () => "null",
        "Database.connectSaved": (cfgJson: string) => {
          const cfg = JSON.parse(cfgJson) as { database: string };
          const id = `pg-session-${++seq}`;
          sessionDb.set(id, cfg.database);
          connectedDbs.push(cfg.database);
          return JSON.stringify({ id, kind: "postgres", serverVersion: "PostgreSQL 16.4" });
        },
        "Database.disconnect": (id: string) => {
          sessionDb.delete(id);
          return "null";
        },
        "Database.setAutoCommit": () => "null",
        "Database.commit": () => "null",
        "Database.rollback": () => "null",
        "Database.listSchemas": (id: string) => {
          const db = sessionDb.get(id) ?? "postgres";
          return JSON.stringify((schemasByDb[db] ?? ["public"]).map((name) => ({ name })));
        },
        "Database.listTables": (id: string, schema: string) => {
          const db = sessionDb.get(id) ?? "postgres";
          if (schema !== "public") return "[]";
          return JSON.stringify((tablesByDb[db] ?? []).map((name) => ({ schema, name, kind: "table" })));
        },
        "Database.listViews": () => "[]",
        "Database.listObjects": () => "[]",
        "Database.executeQuery": (id: string, reqJson: string) => {
          const req = JSON.parse(reqJson) as { queryId: string; sql: string };
          if (req.sql.includes("FROM pg_database")) {
            return JSON.stringify({
              queryId: req.queryId,
              columns: [{ name: "datname", dataType: "name" }],
              rows: [
                [{ type: "text", value: "analytics" }],
                [{ type: "text", value: "devdb" }],
                [{ type: "text", value: "postgres" }],
              ],
              rowsAffected: null,
              truncated: false,
              elapsedMs: 1,
            });
          }
          if (/^\s*delete\b/i.test(req.sql)) {
            return JSON.stringify({
              queryId: req.queryId,
              columns: [],
              rows: [],
              rowsAffected: 1,
              truncated: false,
              elapsedMs: 1,
              inTransaction: true,
            });
          }
          return JSON.stringify({
            queryId: req.queryId,
            columns: [{ name: "db", dataType: "text" }],
            rows: [[{ type: "text", value: sessionDb.get(id) ?? "" }]],
            rowsAffected: null,
            truncated: false,
            elapsedMs: 1,
          });
        },
        "Database.cancelQuery": () => "null",
        "Extensions.list": () => "[]",
        "Extensions.catalog": () => "[]",
        "Updater.check": () => JSON.stringify({ current: "0.4.5", latest: "0.4.5", hasUpdate: false }),
      },
      [PG_DRIVER],
    ),
  );

  return {
    stubs: base as Record<string, (...args: unknown[]) => unknown>,
    connectedDbs,
    getSaved: () => saved as { id: string; schemas?: string[]; config: { database: string } }[],
  };
}

test("PostgreSQL sidebar, QueryBar and StatusBar show current DB and switch in one click", async () => {
  const { stubs, connectedDbs, getSaved } = postgresStubs("postgres");
  const app = await openApp("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 820,
    modules: { "docklet-native": stubs },
  });

  // 1. Before connecting, connection row already displays the configured database badge.
  expect(app.texts()).toContain("postgres");

  // 2. Connect to `Home PGSQL`: expanded tree shows `当前库：postgres` switcher row.
  await app.press("Home PGSQL");
  expect(app.texts()).toContain("当前库：postgres");
  expect(app.texts()).toContain("切换");
  expect(app.texts()).toContain("库 postgres");
  expect(app.texts()).toContain("Home PGSQL · postgres · PostgreSQL · PostgreSQL 16.4");

  // 3. Click the `当前库：postgres` row -> opens PostgresDbPickerDialog with databases from pg_database.
  await app.press("当前库：postgres");
  expect(app.texts()).toContain("切换 PostgreSQL 数据库");
  expect(app.texts()).toContain("devdb");
  expect(app.texts()).toContain("analytics");

  // 4. One-click switch to `devdb`: reconnects, resets old schema filter, and reveals devdb's tables immediately.
  await app.press("切换到数据库 devdb");
  expect(connectedDbs).toEqual(["postgres", "devdb"]);
  expect(getSaved()[0].config.database).toBe("devdb");
  expect(getSaved()[0].schemas).toBeUndefined();
  expect(app.texts()).toContain("当前库：devdb");
  expect(app.texts()).toContain("库 devdb");
  expect(app.texts()).toContain("bendan_auto_reply_events");
  expect(app.texts()).toContain("bendan_lc_messages");
  expect(app.texts()).toContain("Home PGSQL · devdb · PostgreSQL · PostgreSQL 16.4");
  expect(app.texts()).toContain("已切换到数据库「devdb」");

  // 5. Switch via QueryBar button (`切换 PostgreSQL 数据库`) + uncommitted transaction guard.
  await app.type("SQL 编辑器", "delete from bendan_lc_messages where id = 1");
  await app.press("运行");
  expect(app.texts()).toContain("手动提交 · 未提交");

  app.onDialog(() => "取消");
  await app.press("切换 PostgreSQL 数据库");
  await app.press("切换到数据库 analytics");
  expect(app.dialogs().at(-1)?.title).toBe("「Home PGSQL」有未提交的改动");
  // Cancelling kept the current `devdb` connection untouched.
  expect(getSaved()[0].config.database).toBe("devdb");
  expect(connectedDbs).toEqual(["postgres", "devdb"]);

  // Confirming rollback switches cleanly to `analytics`.
  app.onDialog(() => "回滚");
  await app.press("切换到数据库 analytics");
  expect(getSaved()[0].config.database).toBe("analytics");
  expect(connectedDbs).toEqual(["postgres", "devdb", "analytics"]);
  expect(app.texts()).toContain("daily_metrics");
  expect(app.texts()).toContain("当前库：analytics");
});

test("SQL Server one-click database switching and dead-connection force disconnect recovery", async () => {
  const MSSQL_DRIVER: DriverInfo = {
    id: "mssql",
    kind: "mssql",
    name: "SQL Server",
    description: "SQL Server 2016+",
    version: "0.1.2",
    apiVersion: "0.1.8",
    executable: "docklet-driver-mssql",
    settings: [],
    dir: "/drivers/mssql",
    enabled: true,
    status: "ready",
    values: {},
  };

  let saved: { id: string; name: string; config: { kind: "mssql"; host: string; port: number; database: string; user: string } }[] = [
    { id: "ms-1", name: "BOUAT MSSQL", config: { kind: "mssql", host: "127.0.0.1", port: 1433, database: "master", user: "sa" } },
  ];
  let seq = 0;
  let tunnelBroken = false;
  const sessionDb = new Map<string, string>();
  const connectedDbs: string[] = [];

  const stubs = withPaging(
    withDrivers(
      {
        "Vault.listConnections": () => JSON.stringify(saved),
        "Vault.saveConnections": (json: string) => {
          saved = JSON.parse(json);
          return "null";
        },
        "Vault.hasPassword": () => "true",
        "Vault.setPassword": () => "null",
        "Vault.deletePassword": () => "null",
        "Vault.addHistory": () => "null",
        "Vault.listHistory": () => "[]",
        "Vault.listSnippets": () => "[]",
        "Vault.getPreference": () => "null",
        "Vault.setPreference": () => "null",
        "Database.connectSaved": (cfgJson: string) => {
          const cfg = JSON.parse(cfgJson) as { database: string };
          const id = `ms-session-${++seq}`;
          sessionDb.set(id, cfg.database);
          connectedDbs.push(cfg.database);
          return JSON.stringify({ id, kind: "mssql", serverVersion: "SQL Server 2022" });
        },
        "Database.disconnect": (id: string) => {
          sessionDb.delete(id);
          return "null";
        },
        "Database.setAutoCommit": () => "null",
        "Database.commit": () => "null",
        "Database.rollback": () => {
          if (tunnelBroken) throw new Error(JSON.stringify({ code: "query", message: "网络隧道已意外退出" }));
          return "null";
        },
        "Database.listSchemas": () => JSON.stringify([{ name: "dbo" }]),
        "Database.listTables": (id: string) => {
          const db = sessionDb.get(id) ?? "master";
          return JSON.stringify(db === "erp_prod" ? [{ schema: "dbo", name: "tb_invoices", kind: "table" }] : []);
        },
        "Database.listViews": () => "[]",
        "Database.listObjects": () => "[]",
        "Database.executeQuery": (_id: string, reqJson: string) => {
          const req = JSON.parse(reqJson) as { queryId: string; sql: string };
          if (req.sql.includes("FROM sys.databases")) {
            return JSON.stringify({
              queryId: req.queryId,
              columns: [{ name: "name", dataType: "nvarchar" }],
              rows: [[{ type: "text", value: "erp_prod" }], [{ type: "text", value: "master" }]],
              rowsAffected: null,
              truncated: false,
              elapsedMs: 1,
            });
          }
          return JSON.stringify({
            queryId: req.queryId,
            columns: [],
            rows: [],
            rowsAffected: 1,
            truncated: false,
            elapsedMs: 1,
            inTransaction: true,
          });
        },
        "Database.cancelQuery": () => "null",
        "Extensions.list": () => "[]",
        "Extensions.catalog": () => "[]",
        "Updater.check": () => JSON.stringify({ current: "0.4.7", latest: "0.4.7", hasUpdate: false }),
      },
      [MSSQL_DRIVER],
    ),
  ) as Record<string, (...args: unknown[]) => unknown>;

  const app = await openApp("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 820,
    modules: { "docklet-native": stubs },
  });

  // 1. Connect SQL Server and switch from `master` to `erp_prod`.
  await app.press("BOUAT MSSQL");
  expect(app.texts()).toContain("当前库：master");
  expect(app.texts()).toContain("库 master");
  await app.press("切换 SQL Server 数据库");
  expect(app.texts()).toContain("切换 SQL Server 数据库");
  await app.press("切换到数据库 erp_prod");
  expect(connectedDbs).toEqual(["master", "erp_prod"]);
  expect(saved[0].config.database).toBe("erp_prod");
  expect(app.texts()).toContain("当前库：erp_prod");
  expect(app.texts()).toContain("tb_invoices");

  // 2. Open an uncommitted transaction, then simulate a broken tunnel on rollback during disconnect.
  await app.type("SQL 编辑器", "UPDATE dbo.tb_invoices SET paid = 1 WHERE id = 10");
  await app.press("运行");
  expect(app.texts()).toContain("手动提交 · 未提交");

  tunnelBroken = true;
  app.onDialog((d) => (d.title?.includes("无法向服务器发送") ? "强制断开连接" : "回滚"));
  await app.rightClick("text:BOUAT MSSQL >> nth=0");
  await app.press("断开连接");
  expect(app.texts()).toContain("已断开连接");
  expect(sessionDb.size).toBe(0);
});
