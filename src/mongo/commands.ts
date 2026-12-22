// Pure helpers for MongoDB driver commands (`@FIND`, `@COUNT`, `@INSERT`, `@REPLACE`,
// `@DELETE`, `@AGGREGATE`, `@INDEXES`, `@CREATE_INDEX`, `@DROP_INDEX`, `@SERVER_INFO`),
// Extended JSON formatting/validation, and document preview extraction.
import type { QueryResult, Value } from "../types/database";

export interface MongoDocumentRow {
  /** Human-readable `_id` text (e.g. 24-char ObjectId hex or string/number). */
  idPreview: string;
  /** Canonical Extended JSON `{"_id": ...}` filter for lossless `@REPLACE` / `@DELETE`. */
  idFilter: string;
  /** Relaxed Extended JSON document string. */
  rawJson: string;
  /** Pretty-printed JSON string for inspector/editor. */
  prettyJson: string;
  /** Number of top-level keys in the document. */
  fields: number;
  /** Compact summary of top-level non-`_id` fields for scannable list rows. */
  summary: string;
}

export interface MongoIndexRow {
  name: string;
  keys: string;
  unique: boolean;
  sparse: boolean;
  ttlSeconds: number | null;
}

export interface MongoServerInfoRow {
  section: string;
  key: string;
  value: string;
}

function cellText(v: Value | undefined): string {
  if (!v || v.type === "null") return "";
  if (v.type === "text") return v.value;
  if (v.type === "int" || v.type === "float" || v.type === "bool") return String(v.value);
  return "";
}

function cellInt(v: Value | undefined): number | null {
  if (!v || v.type === "null") return null;
  if (v.type === "int" || v.type === "float") return Number(v.value);
  if (v.type === "text") {
    const n = Number(v.value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function cellBool(v: Value | undefined): boolean {
  if (!v) return false;
  if (v.type === "bool") return v.value;
  if (v.type === "int") return v.value !== 0;
  if (v.type === "text") return v.value === "true" || v.value === "1";
  return false;
}

/** Validates JSON object text (`{ ... }`), allowing blank text to mean `{}`. */
export function parseJsonObjectInput(raw: string, label: string): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: {} };
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: `${label}必须是 JSON 对象（以 { ... } 包裹）` };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch (err) {
    return { ok: false, error: `${label} JSON 格式有误：${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Validates an aggregation pipeline JSON array (`[ ... ]`). */
export function parseJsonArrayInput(raw: string, label: string): { ok: true; value: unknown[] } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: [] };
  try {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) {
      return { ok: false, error: `${label}必须是 JSON 数组（以 [ ... ] 包裹）` };
    }
    for (let i = 0; i < parsed.length; i++) {
      const stage = parsed[i];
      if (!stage || typeof stage !== "object" || Array.isArray(stage)) {
        return { ok: false, error: `第 ${i + 1} 个阶段必须是 JSON 对象` };
      }
    }
    return { ok: true, value: parsed };
  } catch (err) {
    return { ok: false, error: `${label} JSON 格式有误：${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Pretty-prints valid JSON with 2-space indentation; returns original text if unparseable. */
export function formatJsonText(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

/** Builds a compact single-line summary of top-level fields (skipping `_id`). */
export function summarizeDocument(rawJson: string): string {
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return rawJson.slice(0, 140);
    const parts: string[] = [];
    for (const [k, v] of Object.entries(parsed)) {
      if (k === "_id") continue;
      parts.push(`${k}: ${compactPreviewValue(v)}`);
      if (parts.length >= 6) break;
    }
    if (!parts.length) return "{}";
    const joined = parts.join(" · ");
    return joined.length > 180 ? `${joined.slice(0, 177)}…` : joined;
  } catch {
    return rawJson.slice(0, 140);
  }
}

function compactPreviewValue(v: unknown): string {
  if (v === null) return "null";
  if (typeof v === "string") return v.length > 32 ? `"${v.slice(0, 29)}…"` : `"${v}"`;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return `[${v.length} 项]`;
  if (typeof v === "object") {
    const obj = v as Record<string, unknown>;
    if (typeof obj.$oid === "string") return `ObjectId(${obj.$oid.slice(0, 8)}…)`;
    if (typeof obj.$date === "string") return obj.$date;
    if (typeof obj.$numberDecimal === "string") return obj.$numberDecimal;
    if (typeof obj.$numberLong === "string") return obj.$numberLong;
    return `{${Object.keys(obj).length} 字段}`;
  }
  return String(v);
}

/** Detects whether a MongoDB console command or aggregation pipeline mutates data. */
export function isMutatingMongoCommand(raw: string): boolean {
  let trimmed = raw.trim();
  while (trimmed.startsWith("//")) {
    const nl = trimmed.indexOf("\n");
    if (nl === -1) return false;
    trimmed = trimmed.slice(nl + 1).trim();
  }
  trimmed = trimmed.replace(/;+\s*$/, "").trim();
  if (!trimmed) return false;

  if (trimmed.startsWith("@")) {
    const verb = trimmed.split(/\s+/, 1)[0].toUpperCase();
    if (verb === "@FIND" || verb === "@COUNT" || verb === "@INDEXES" || verb === "@SERVER_INFO") return false;
    if (verb === "@AGGREGATE") {
      return /"\$(?:out|merge)"\s*:/.test(trimmed);
    }
    return true;
  }

  const lower = trimmed.toLowerCase();
  if (lower === "show dbs" || lower === "show databases" || lower === "show collections" || lower === "show tables" || lower.startsWith("use ")) {
    return false;
  }
  if (trimmed.startsWith("db.")) {
    const m = trimmed.match(/\.([a-zA-Z0-9_]+)\s*\(/);
    const method = m?.[1] ?? "";
    if (method === "find" || method === "findOne" || method === "countDocuments" || method === "count" || method === "getIndexes") {
      return false;
    }
    if (method === "aggregate") {
      return /"\$(?:out|merge)"\s*:/.test(trimmed);
    }
    return true;
  }
  if (trimmed.startsWith("{")) {
    const firstKey = trimmed.match(/^\{\s*"([^"]+)"\s*:/)?.[1]?.toLowerCase() ?? "";
    const readCmds = new Set([
      "ping", "hello", "ismaster", "buildinfo", "serverstatus", "listdatabases",
      "listcollections", "listindexes", "collstats", "dbstats", "count", "find",
      "distinct", "explain", "connectionstatus", "currentop", "hostinfo", "whatsmyuri",
    ]);
    return !readCmds.has(firstKey);
  }
  return true;
}

export function buildFindCmd(opts: {
  db: string;
  collection: string;
  filter: Record<string, unknown>;
  sort: Record<string, unknown>;
  projection?: Record<string, unknown>;
  skip: number;
  limit: number;
}): string {
  const payload: Record<string, unknown> = {
    db: opts.db,
    collection: opts.collection,
    filter: opts.filter,
    sort: opts.sort,
    skip: opts.skip,
    limit: opts.limit,
  };
  if (opts.projection && Object.keys(opts.projection).length > 0) {
    payload.projection = opts.projection;
  }
  return `@FIND ${JSON.stringify(payload)}`;
}

export function buildCountCmd(db: string, collection: string, filter: Record<string, unknown>): string {
  return `@COUNT ${JSON.stringify({ db, collection, filter })}`;
}

export function buildInsertCmd(db: string, collection: string, document: Record<string, unknown>): string {
  return `@INSERT ${JSON.stringify({ db, collection, document })}`;
}

export function buildReplaceCmd(
  db: string,
  collection: string,
  idFilterJson: string,
  document: Record<string, unknown>,
): string {
  const idFilter = JSON.parse(idFilterJson) as Record<string, unknown>;
  return `@REPLACE ${JSON.stringify({ db, collection, idFilter, document })}`;
}

export function buildDeleteOneCmd(db: string, collection: string, idFilterJson: string): string {
  const idFilter = JSON.parse(idFilterJson) as Record<string, unknown>;
  return `@DELETE ${JSON.stringify({ db, collection, idFilter, many: false })}`;
}

export function buildDeleteManyCmd(db: string, collection: string, filter: Record<string, unknown>): string {
  return `@DELETE ${JSON.stringify({ db, collection, filter, many: true })}`;
}

export function buildAggregateCmd(db: string, collection: string, pipeline: unknown[], limit = 200): string {
  return `@AGGREGATE ${JSON.stringify({ db, collection, pipeline, limit })}`;
}

export function buildIndexesCmd(db: string, collection: string): string {
  return `@INDEXES ${JSON.stringify({ db, collection })}`;
}

export function buildCreateIndexCmd(
  db: string,
  collection: string,
  keys: Record<string, unknown>,
  name: string,
  unique: boolean,
): string {
  return `@CREATE_INDEX ${JSON.stringify({ db, collection, keys, name, unique })}`;
}

export function buildDropIndexCmd(db: string, collection: string, name: string): string {
  return `@DROP_INDEX ${JSON.stringify({ db, collection, name })}`;
}

export function parseMongoDocumentRows(result: QueryResult): MongoDocumentRow[] {
  return result.rows.map((row) => {
    const idPreview = cellText(row[0]);
    const idFilter = cellText(row[1]);
    const rawJson = cellText(row[2]);
    const fields = cellInt(row[3]) ?? 0;
    return {
      idPreview: idPreview || "(无 _id)",
      idFilter,
      rawJson,
      prettyJson: formatJsonText(rawJson),
      fields,
      summary: summarizeDocument(rawJson),
    };
  });
}

export function parseMongoCount(result: QueryResult): number {
  return cellInt(result.rows[0]?.[0]) ?? 0;
}

export function parseMongoIndexes(result: QueryResult): MongoIndexRow[] {
  return result.rows.map((row) => ({
    name: cellText(row[0]),
    keys: cellText(row[1]),
    unique: cellBool(row[2]),
    sparse: cellBool(row[3]),
    ttlSeconds: cellInt(row[4]),
  }));
}

export function parseMongoServerInfo(result: QueryResult): MongoServerInfoRow[] {
  return result.rows.map((row) => ({
    section: cellText(row[0]),
    key: cellText(row[1]),
    value: cellText(row[2]),
  }));
}

/** Formats a single top-level BSON/Extended-JSON value for tabular grid cells and CSV/Excel exports. */
function flattenCellText(v: unknown): string {
  if (v === undefined) return "";
  if (v === null) return "null";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return JSON.stringify(v);
  if (typeof v === "object") {
    const obj = v as Record<string, unknown>;
    const keys = Object.keys(obj);
    if (keys.length === 1) {
      if (typeof obj.$oid === "string") return obj.$oid;
      if (typeof obj.$date === "string") return obj.$date;
      if (typeof obj.$numberDecimal === "string") return obj.$numberDecimal;
      if (typeof obj.$numberLong === "string") return obj.$numberLong;
      if (typeof obj.$numberInt === "string") return obj.$numberInt;
      if (typeof obj.$numberDouble === "string") return obj.$numberDouble;
    }
    return JSON.stringify(v);
  }
  return String(v);
}

/** Flattens a page of MongoDB documents into top-level columns (`_id` first) for DataTable & CSV/XLSX export. */
export function flattenMongoDocsForTable(
  docs: readonly MongoDocumentRow[],
  maxColumns = 60,
): { columns: string[]; rows: Record<string, string>[]; matrix: (string | number | null)[][] } {
  const seen = new Set<string>();
  const parsedDocs: (Record<string, unknown> | null)[] = [];
  for (const doc of docs) {
    try {
      const p = JSON.parse(doc.rawJson);
      if (p && typeof p === "object" && !Array.isArray(p)) {
        const rec = p as Record<string, unknown>;
        parsedDocs.push(rec);
        if ("_id" in rec) seen.add("_id");
        for (const k of Object.keys(rec)) {
          if (seen.size < maxColumns) seen.add(k);
        }
      } else {
        parsedDocs.push(null);
      }
    } catch {
      parsedDocs.push(null);
    }
  }
  const columns = seen.has("_id")
    ? ["_id", ...Array.from(seen).filter((k) => k !== "_id")]
    : Array.from(seen);
  if (columns.length === 0 && docs.length > 0) columns.push("_id");

  const rows: Record<string, string>[] = [];
  const matrix: (string | number | null)[][] = [];
  for (let i = 0; i < docs.length; i++) {
    const rec = parsedDocs[i];
    const gridRow: Record<string, string> = { __idx: String(i + 1) };
    const exportRow: (string | number | null)[] = [];
    for (let c = 0; c < columns.length; c++) {
      const key = columns[c];
      const rawVal = rec ? rec[key] : key === "_id" ? docs[i].idPreview : undefined;
      const text = key === "_id" && rawVal === undefined ? docs[i].idPreview : flattenCellText(rawVal);
      gridRow[`c_${c}`] = text;
      exportRow.push(rawVal === undefined || rawVal === null ? null : typeof rawVal === "number" ? rawVal : text);
    }
    rows.push(gridRow);
    matrix.push(exportRow);
  }
  return { columns, rows, matrix };
}

/** Strips top-level `_id` from a JSON document string so it can be cloned as a fresh insert draft. */
export function stripTopLevelId(rawOrPrettyJson: string): string {
  try {
    const parsed = JSON.parse(rawOrPrettyJson);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const copy = { ...(parsed as Record<string, unknown>) };
      delete copy._id;
      return JSON.stringify(copy, null, 2);
    }
  } catch {
    // Fall back to original draft if currently mid-edit / invalid JSON.
  }
  return rawOrPrettyJson;
}

/** Formats MongoDB documents as either JSON Lines (`.jsonl`) or a pretty JSON array (`.json`). */
export function formatMongoDocsExport(docs: readonly MongoDocumentRow[], format: "jsonl" | "json"): string {
  if (format === "jsonl") {
    return docs.map((d) => d.rawJson.trim()).join("\n") + (docs.length ? "\n" : "");
  }
  return `[\n${docs.map((d) => d.prettyJson).join(",\n")}\n]\n`;
}

export interface MongoCommandSlice {
  /** Cleaned command text (outside-string `//` and `/* *\/` comments stripped). */
  text: string;
  /** Start UTF-16 offset in the raw editor buffer. */
  start: number;
  /** End UTF-16 offset in the raw editor buffer. */
  end: number;
}

function nextMongoCodeChar(input: string, from: number): string {
  let i = from;
  while (i < input.length) {
    const ch = input[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i++;
      continue;
    }
    if (ch === "/" && input[i + 1] === "/") {
      const nl = input.indexOf("\n", i + 2);
      if (nl === -1) return "";
      i = nl + 1;
      continue;
    }
    if (ch === "/" && input[i + 1] === "*") {
      const end = input.indexOf("*/", i + 2);
      if (end === -1) return "";
      i = end + 2;
      continue;
    }
    return ch;
  }
  return "";
}

/**
 * Splits a MongoDB command console buffer into individual commands while respecting:
 * - `"..."` and `'...'` string literals (with `\` escapes, so `;` or `//` inside strings never splits)
 * - `// ...` single-line comments and `/* ... *\/` block comments
 * - `{ ... }`, `[ ... ]`, and `( ... )` multi-line nesting
 * - Method chains continuing on the next line (`.sort(...)`, `.limit(...)`)
 */
export function splitMongoCommands(input: string): MongoCommandSlice[] {
  const out: MongoCommandSlice[] = [];
  let quote: '"' | "'" | null = null;
  let depth = 0;
  let codeStart = -1;
  let codeEnd = -1;
  let codeBuf = "";

  const flush = () => {
    if (codeStart !== -1) {
      const trimmed = codeBuf.trim();
      if (trimmed) out.push({ text: trimmed, start: codeStart, end: codeEnd });
    }
    codeStart = -1;
    codeEnd = -1;
    codeBuf = "";
    depth = 0;
  };

  let i = 0;
  while (i < input.length) {
    const ch = input[i];

    if (quote) {
      codeBuf += ch;
      if (ch === "\\" && i + 1 < input.length) {
        codeBuf += input[i + 1];
        i += 2;
        codeEnd = i;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      codeEnd = i;
      continue;
    }

    // `// ...` single-line comment outside strings
    if (ch === "/" && input[i + 1] === "/") {
      const nl = input.indexOf("\n", i + 2);
      if (nl === -1) break;
      i = nl;
      continue;
    }

    // `/* ... */` block comment outside strings
    if (ch === "/" && input[i + 1] === "*") {
      const close = input.indexOf("*/", i + 2);
      if (close === -1) break;
      if (codeStart !== -1) codeBuf += " ";
      i = close + 2;
      continue;
    }

    if (ch === '"' || ch === "'") {
      if (codeStart === -1) codeStart = i;
      quote = ch;
      codeBuf += ch;
      i++;
      codeEnd = i;
      continue;
    }

    if (ch === "{" || ch === "[" || ch === "(") {
      if (codeStart === -1) codeStart = i;
      depth++;
      codeBuf += ch;
      i++;
      codeEnd = i;
      continue;
    }

    if (ch === "}" || ch === "]" || ch === ")") {
      if (codeStart === -1) codeStart = i;
      if (depth > 0) depth--;
      codeBuf += ch;
      i++;
      codeEnd = i;
      continue;
    }

    if (ch === ";" && depth === 0) {
      flush();
      i++;
      continue;
    }

    if (ch === "\n") {
      if (depth === 0 && codeStart !== -1) {
        const nextCh = nextMongoCodeChar(input, i + 1);
        if (nextCh !== "." && nextCh !== "(" && nextCh !== "{" && nextCh !== "[") {
          flush();
          i++;
          continue;
        }
      }
      if (codeStart !== -1) codeBuf += "\n";
      i++;
      continue;
    }

    if (ch === " " || ch === "\t" || ch === "\r") {
      if (codeStart !== -1) codeBuf += ch;
      i++;
      continue;
    }

    if (codeStart === -1) codeStart = i;
    codeBuf += ch;
    i++;
    codeEnd = i;
  }

  flush();
  return out;
}

/** Finds the MongoDB command slice containing (or nearest to) `offset`. */
export function mongoCommandAt(input: string, offset: number): MongoCommandSlice | null {
  const list = splitMongoCommands(input);
  if (!list.length) return null;
  return list.find((c) => offset >= c.start && offset <= c.end) ?? list.findLast((c) => c.start <= offset) ?? list[0];
}

export const MONGO_SHELL_METHODS: readonly { label: string; detail: string; insertText: string }[] = [
  { label: "find", detail: "查询文档", insertText: "find({})" },
  { label: "findOne", detail: "查询单条文档", insertText: "findOne({})" },
  { label: "countDocuments", detail: "统计文档数量", insertText: "countDocuments({})" },
  { label: "aggregate", detail: "运行聚合管道", insertText: 'aggregate([\n  { "$match": {} }\n])' },
  { label: "getIndexes", detail: "查看集合索引", insertText: "getIndexes()" },
  { label: "insertOne", detail: "插入单条文档", insertText: "insertOne({\n  \n})" },
  { label: "insertMany", detail: "批量插入文档", insertText: "insertMany([\n  {}\n])" },
  { label: "updateOne", detail: "更新单条文档", insertText: 'updateOne({ "_id": "" }, { "$set": {} })' },
  { label: "updateMany", detail: "批量更新文档", insertText: 'updateMany({}, { "$set": {} })' },
  { label: "replaceOne", detail: "替换单条文档", insertText: 'replaceOne({ "_id": "" }, {})' },
  { label: "deleteOne", detail: "删除单条文档", insertText: 'deleteOne({ "_id": "" })' },
  { label: "deleteMany", detail: "按条件批量删除", insertText: "deleteMany({})" },
  { label: "createIndex", detail: "创建索引", insertText: 'createIndex({ "field": 1 })' },
  { label: "dropIndex", detail: "删除索引", insertText: 'dropIndex("index_name")' },
];

export interface MongoCompletionItem {
  label: string;
  kind: "keyword" | "function" | "class" | "module" | "method" | "snippet";
  detail?: string;
  insertText?: string;
  replaceStart: number;
  replaceEnd: number;
}

/** Resolves the active database name at `offset` in a MongoDB console buffer (`use <db>` or connection default). */
export function activeMongoDbAt(input: string, offset: number, defaultDb: string | null): string | null {
  const before = input.slice(0, Math.max(0, Math.min(input.length, offset)));
  let found = defaultDb;
  const re = /(?:^|[;\n])\s*use\s+([A-Za-z0-9_$-]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(before)) !== null) {
    found = m[1];
  }
  return found;
}

/** Context-aware MongoDB console completions (`use <db>`, `db.<collection>`, `db.<coll>.<method>`, shell commands). */
export function mongoCompletions(
  input: string,
  offset: number,
  catalog: { defaultSchema: string | null; schemas: string[]; tables: { schema: string; name: string; view: boolean }[] },
): MongoCompletionItem[] {
  const clamped = Math.max(0, Math.min(input.length, offset));
  const before = input.slice(0, clamped);
  const lineBefore = before.slice(before.lastIndexOf("\n") + 1);

  // 1. `use <dbPrefix>`
  const useMatch = /(?:^|;)\s*use\s+([A-Za-z0-9_$-]*)$/i.exec(lineBefore);
  if (useMatch) {
    const prefix = useMatch[1];
    const lower = prefix.toLowerCase();
    const start = clamped - prefix.length;
    return catalog.schemas
      .filter((s) => !lower || s.toLowerCase().startsWith(lower))
      .map((s) => ({
        label: s,
        kind: "module" as const,
        detail: "MongoDB 数据库",
        insertText: s,
        replaceStart: start,
        replaceEnd: clamped,
      }));
  }

  // 2. `db.<coll>.<methodPrefix>`
  const methodMatch = /\bdb\.(?:[A-Za-z0-9_$-]+|getCollection\(\s*["'][^"']+["']\s*\))\.([A-Za-z0-9_]*)$/.exec(lineBefore);
  if (methodMatch) {
    const prefix = methodMatch[1];
    const lower = prefix.toLowerCase();
    const start = clamped - prefix.length;
    return MONGO_SHELL_METHODS.filter((m) => !lower || m.label.toLowerCase().startsWith(lower)).map((m) => ({
      label: m.label,
      kind: "method" as const,
      detail: m.detail,
      insertText: m.insertText,
      replaceStart: start,
      replaceEnd: clamped,
    }));
  }

  // 3. `db.<collectionPrefix>`
  const collMatch = /\bdb\.([A-Za-z0-9_$-]*)$/.exec(lineBefore);
  if (collMatch) {
    const prefix = collMatch[1];
    const lower = prefix.toLowerCase();
    const start = clamped - prefix.length;
    const activeDb = activeMongoDbAt(input, clamped, catalog.defaultSchema);
    const inActive = activeDb ? catalog.tables.filter((t) => t.schema === activeDb) : [];
    const source = inActive.length > 0 ? inActive : catalog.tables;
    const seen = new Set<string>();
    const items: MongoCompletionItem[] = [];
    for (const t of source) {
      if (seen.has(t.name) || (lower && !t.name.toLowerCase().startsWith(lower))) continue;
      seen.add(t.name);
      items.push({
        label: t.name,
        kind: "class",
        detail: `${t.schema} · ${t.view ? "视图" : "集合"}`,
        insertText: t.name,
        replaceStart: start,
        replaceEnd: clamped,
      });
    }
    const dbHelpers = [
      { label: "getCollectionNames", detail: "列出当前库所有集合", insertText: "getCollectionNames()" },
      { label: "stats", detail: "查看当前库统计信息", insertText: "stats()" },
      { label: "runCommand", detail: "执行数据库管理命令", insertText: 'runCommand({ "ping": 1 })' },
    ];
    for (const h of dbHelpers) {
      if (!lower || h.label.toLowerCase().startsWith(lower)) {
        items.push({
          label: h.label,
          kind: "method",
          detail: h.detail,
          insertText: h.insertText,
          replaceStart: start,
          replaceEnd: clamped,
        });
      }
    }
    return items;
  }

  // 4. Top-level MongoDB shell commands
  const word = lineBefore.match(/[A-Za-z0-9_${"-]*$/)?.[0] ?? "";
  const lower = word.toLowerCase();
  const start = clamped - word.length;
  const topCommands: { label: string; kind: MongoCompletionItem["kind"]; detail: string; insertText: string }[] = [
    { label: "show dbs", kind: "keyword", detail: "列出所有数据库", insertText: "show dbs" },
    { label: "show collections", kind: "keyword", detail: "列出当前库所有集合", insertText: "show collections" },
    { label: "use", kind: "keyword", detail: "切换当前数据库", insertText: "use " },
    { label: "db.", kind: "module", detail: "访问当前库集合与方法", insertText: "db." },
    { label: '{"ping": 1}', kind: "snippet", detail: "测试服务器连通性", insertText: '{"ping": 1}' },
    { label: '{"serverStatus": 1}', kind: "snippet", detail: "查看实例运行状态", insertText: '{"serverStatus": 1}' },
    { label: '{"currentOp": true}', kind: "snippet", detail: "查看正在运行的操作", insertText: '{"currentOp": true}' },
  ];
  return topCommands
    .filter((c) => !lower || c.label.toLowerCase().startsWith(lower))
    .map((c) => ({ ...c, replaceStart: start, replaceEnd: clamped }));
}
