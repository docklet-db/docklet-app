// Persists and restores open workspace tabs (SQL query, table, Redis key browser,
// MongoDB collection browser, and programmable object source) across launches in `docklet.db`.
import type { TableQuery } from "../sql/select";
import { vault } from "./native";
import {
  activeTabId,
  closeTab,
  connections,
  newQueryTab,
  openMongoCollection,
  openRedisDb,
  openRoutineOf,
  openTableOf,
  setTableQuery,
  tabs,
  tabSql,
  updateTab,
  type ProgrammableRef,
  type TablePane,
  type TableRef,
} from "./store";

const PREF_KEY = "workspace";
const MAX_TABS = 20;
const MAX_SQL_LEN = 512_000;

export interface SavedWorkspaceTab {
  kind?: "query" | "table" | "redis" | "mongo" | "object";
  title: string;
  connectionId: string | null;
  sql?: string;
  redisDb?: number;
  file?: { path: string; name: string } | null;
  dirty?: boolean;
  object?: TableRef | null;
  pane?: TablePane;
  dataQuery?: TableQuery;
  redis?: { db: number };
  mongo?: { db: string; collection: string; view?: boolean };
  routine?: ProgrammableRef;
}

export type SavedQueryTab = SavedWorkspaceTab;

export interface WorkspaceSnapshot {
  tabs: SavedWorkspaceTab[];
  activeIndex: number;
}

let restored = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** Collects the current open workspace tabs into a compact serializable snapshot. */
export function buildWorkspaceSnapshot(): WorkspaceSnapshot {
  const persistable = tabs()
    .filter((t) => {
      if (t.kind === "query") return true;
      if (t.kind === "table") return t.object != null;
      if (t.kind === "redis") return t.redis != null;
      if (t.kind === "mongo") return t.mongo != null;
      if (t.kind === "object") return t.routine != null;
      return false;
    })
    .slice(0, MAX_TABS);
  const activeId = activeTabId();
  const activeIndex = Math.max(0, persistable.findIndex((t) => t.id === activeId));
  return {
    tabs: persistable.map((t): SavedWorkspaceTab => {
      if (t.kind === "table" && t.object) {
        return {
          kind: "table",
          title: t.title,
          connectionId: t.connectionId,
          object: t.object,
          pane: t.pane,
          dataQuery: t.dataQuery,
        };
      }
      if (t.kind === "redis" && t.redis) {
        return {
          kind: "redis",
          title: t.title,
          connectionId: t.connectionId,
          redis: t.redis,
        };
      }
      if (t.kind === "mongo" && t.mongo) {
        return {
          kind: "mongo",
          title: t.title,
          connectionId: t.connectionId,
          mongo: t.mongo,
        };
      }
      if (t.kind === "object" && t.routine) {
        return {
          kind: "object",
          title: t.title,
          connectionId: t.connectionId,
          routine: t.routine,
        };
      }
      const sql = tabSql(t.id);
      return {
        kind: "query",
        title: t.title,
        connectionId: t.connectionId,
        sql: sql.length <= MAX_SQL_LEN ? sql : sql.slice(0, MAX_SQL_LEN),
        ...(t.redisDb !== undefined ? { redisDb: t.redisDb } : {}),
        ...(t.file ? { file: t.file, ...(t.savedSql != null && t.savedSql !== sql ? { dirty: true } : {}) } : {}),
      };
    }),
    activeIndex,
  };
}

function isValidSavedTab(raw: unknown): raw is SavedWorkspaceTab {
  if (!raw || typeof raw !== "object") return false;
  const t = raw as Partial<SavedWorkspaceTab>;
  if (typeof t.title !== "string") return false;
  const kind = t.kind ?? "query";
  if (kind === "query") return typeof t.sql === "string";
  if (kind === "table") return !!(t.object && typeof t.object.schema === "string" && typeof t.object.name === "string");
  if (kind === "redis") return !!(t.redis && typeof t.redis.db === "number");
  if (kind === "mongo") return !!(t.mongo && typeof t.mongo.db === "string" && typeof t.mongo.collection === "string");
  if (kind === "object") {
    return !!(t.routine && typeof t.routine.schema === "string" && typeof t.routine.name === "string" && typeof t.routine.kind === "string");
  }
  return false;
}

/** Debounced save of open workspace tabs to `docklet.db`. */
export function scheduleWorkspaceSave() {
  if (!restored) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void saveWorkspaceNow();
  }, 450);
}

/** Immediately writes the current workspace snapshot to `docklet.db`. */
export async function saveWorkspaceNow() {
  if (!restored) return;
  try {
    const snap = buildWorkspaceSnapshot();
    await vault.setPreference(PREF_KEY, JSON.stringify(snap));
  } catch {
    // Ignore when storage is unavailable (e.g. minimal test stubs).
  }
}

/** Restores previously open workspace tabs once after saved connections have loaded. */
export async function restoreWorkspace() {
  if (restored) return;
  try {
    const raw = await vault.getPreference(PREF_KEY);
    if (!raw) {
      restored = true;
      return;
    }
    const parsed = JSON.parse(raw) as Partial<WorkspaceSnapshot> | null;
    const candidates = Array.isArray(parsed?.tabs) ? parsed!.tabs.filter(isValidSavedTab) : [];
    if (!candidates.length) {
      restored = true;
      return;
    }
    // Only restore if the user has not already edited or opened tabs during startup.
    const current = tabs();
    if (current.length !== 1 || current[0].kind !== "query" || tabSql(current[0].id).trim() || current[0].run) {
      restored = true;
      return;
    }
    const knownConnIds = new Set(connections().map((c) => c.id));
    const fallbackConn = connections()[0]?.id ?? null;
    const resolveConn = (id: string | null | undefined) => (id && knownConnIds.has(id) ? id : fallbackConn);

    // Non-query tabs require their bound connection to still exist.
    const saved = candidates
      .filter((item) => (item.kind ?? "query") === "query" || (item.connectionId != null && knownConnIds.has(item.connectionId)))
      .slice(0, MAX_TABS);
    if (!saved.length) {
      restored = true;
      return;
    }

    const placeholderId = current[0].id;
    let placeholderReused = false;
    const createdIds: string[] = [];

    for (const item of saved) {
      const kind = item.kind ?? "query";
      if (kind === "query") {
        const sql = item.sql ?? "";
        const connId = resolveConn(item.connectionId);
        if (!placeholderReused) {
          placeholderReused = true;
          updateTab(placeholderId, {
            title: item.title || current[0].title,
            connectionId: connId,
            sql,
            ...(item.redisDb !== undefined ? { redisDb: item.redisDb } : {}),
            file: item.file ?? null,
            savedSql: item.file ? (item.dirty ? "" : sql) : null,
          });
          createdIds.push(placeholderId);
        } else {
          newQueryTab(sql, item.title || undefined, connId, item.redisDb);
          const latest = tabs().at(-1)!;
          if (item.file) updateTab(latest.id, { file: item.file, savedSql: item.dirty ? "" : sql });
          createdIds.push(latest.id);
        }
      } else if (kind === "table" && item.object && item.connectionId) {
        openTableOf(item.connectionId, item.object, item.pane ?? "data");
        const latest = tabs().at(-1)!;
        if (item.dataQuery) setTableQuery(latest.id, item.dataQuery);
        createdIds.push(latest.id);
      } else if (kind === "redis" && item.redis && item.connectionId) {
        openRedisDb(item.connectionId, item.redis.db);
        createdIds.push(tabs().at(-1)!.id);
      } else if (kind === "mongo" && item.mongo && item.connectionId) {
        openMongoCollection(item.connectionId, item.mongo.db, item.mongo.collection, Boolean(item.mongo.view));
        createdIds.push(tabs().at(-1)!.id);
      } else if (kind === "object" && item.routine && item.connectionId) {
        openRoutineOf(item.connectionId, item.routine);
        createdIds.push(tabs().at(-1)!.id);
      }
    }

    if (!placeholderReused && createdIds.length > 0) {
      closeTab(placeholderId);
    }

    if (createdIds.length > 0) {
      const rawIdx = parsed?.activeIndex;
      const idx = typeof rawIdx === "number" && Number.isInteger(rawIdx) ? Math.min(createdIds.length - 1, Math.max(0, rawIdx)) : 0;
      activeTabId.set(createdIds[idx]);
    }
  } catch {
    // Ignore corrupt snapshot.
  } finally {
    restored = true;
  }
}

/** Resets workspace restore state for isolated unit tests. */
export function resetWorkspaceRestoreForTest() {
  restored = false;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}
