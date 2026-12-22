import { afterEach, expect, test } from "nsh/test";
import { defaultTableQuery } from "../sql/select";
import { vault } from "./native";
import { buildWorkspaceSnapshot, resetWorkspaceRestoreForTest, restoreWorkspace } from "./session";
import { activeTabId, connections, newQueryTab, openMongoCollection, openRedisDb, openRoutineOf, openTableOf, tabs } from "./store";

const origVault = { ...vault };
const origConnections = connections();

function resetTabsToDefault() {
  newQueryTab("", "查询 1", null);
  const fresh = tabs().at(-1)!;
  tabs.set([fresh]);
  activeTabId.set(fresh.id);
}

afterEach(() => {
  Object.assign(vault, origVault);
  connections.set(origConnections);
  resetTabsToDefault();
  resetWorkspaceRestoreForTest();
});

test("buildWorkspaceSnapshot and restoreWorkspace persist query, table, redis, mongo, and routine tabs", async () => {
  connections.set([
    { id: "c-pg", name: "PG", config: { kind: "postgres", host: "127.0.0.1", port: 5432, database: "devdb", user: "dev" } },
    { id: "c-redis", name: "Redis", config: { kind: "redis", host: "127.0.0.1", port: 6379, database: 0 } },
    { id: "c-mongo", name: "Mongo", config: { kind: "mongodb", host: "127.0.0.1", port: 27017, database: "shop" } },
  ]);
  resetTabsToDefault();

  // Populate all 5 persistable workspace tab kinds.
  newQueryTab("SELECT * FROM users", "用户查询", "c-pg");
  openTableOf("c-pg", { schema: "public", name: "users", view: false }, "columns");
  openRedisDb("c-redis", 2);
  openMongoCollection("c-mongo", "shop", "orders", false);
  openRoutineOf("c-pg", { schema: "public", kind: "FUNCTION", name: "calc_tax" });

  // Drop the initial blank tab so our 5 tabs are exact.
  tabs.set(tabs().slice(1));
  activeTabId.set(tabs()[2].id); // Redis db2 active

  const snap = buildWorkspaceSnapshot();
  expect(snap.tabs.map((t) => t.kind)).toEqual(["query", "table", "redis", "mongo", "object"]);
  expect(snap.activeIndex).toBe(2);
  expect(snap.tabs[1]).toMatchObject({
    kind: "table",
    connectionId: "c-pg",
    pane: "columns",
    object: { schema: "public", name: "users", view: false },
    dataQuery: defaultTableQuery(),
  });

  // Reset tabs to cold-start blank tab and restore from snapshot (also verifying orphaned non-query tabs are skipped).
  const withOrphan = {
    ...snap,
    tabs: [
      ...snap.tabs,
      { kind: "table", title: "orphan", connectionId: "c-deleted", object: { schema: "s", name: "t", view: false } },
    ],
  };
  resetTabsToDefault();
  resetWorkspaceRestoreForTest();
  vault.getPreference = async (k) => (k === "workspace" ? JSON.stringify(withOrphan) : null);

  await restoreWorkspace();
  expect(tabs().map((t) => t.kind)).toEqual(["query", "table", "redis", "mongo", "object"]);
  expect(tabs()[1].pane).toBe("columns");
  expect(tabs()[2].redis?.db).toBe(2);
  expect(tabs()[3].mongo).toEqual({ db: "shop", collection: "orders", view: false });
  expect(tabs()[4].routine?.name).toBe("calc_tax");
  expect(activeTabId()).toBe(tabs()[2].id);
});
