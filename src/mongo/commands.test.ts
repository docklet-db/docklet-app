import { expect, test } from "nsh/test";
import {
  activeMongoDbAt,
  buildAggregateCmd,
  buildFindCmd,
  buildReplaceCmd,
  flattenMongoDocsForTable,
  formatMongoDocsExport,
  isMutatingMongoCommand,
  mongoCommandAt,
  mongoCompletions,
  parseJsonArrayInput,
  parseJsonObjectInput,
  parseMongoDocumentRows,
  parseMongoIndexes,
  splitMongoCommands,
  stripTopLevelId,
  summarizeDocument,
} from "./commands";

test("parseJsonObjectInput and parseJsonArrayInput validate user JSON cleanly", () => {
  expect(parseJsonObjectInput("", "筛选条件")).toEqual({ ok: true, value: {} });
  expect(parseJsonObjectInput('{"status":"paid","amount":{"$gt":10}}', "筛选条件").ok).toBe(true);
  expect(parseJsonObjectInput("[1,2]", "筛选条件").ok).toBe(false);
  expect(parseJsonObjectInput("{bad", "筛选条件").ok).toBe(false);

  expect(parseJsonArrayInput('[{"$match":{"ok":true}},{"$limit":5}]', "聚合管道").ok).toBe(true);
  expect(parseJsonArrayInput('{"$match":{}}', "聚合管道").ok).toBe(false);
  expect(parseJsonArrayInput('["not-an-object"]', "聚合管道").ok).toBe(false);
});

test("isMutatingMongoCommand classifies reads, writes, and $out/$merge aggregations", () => {
  expect(isMutatingMongoCommand("show dbs")).toBe(false);
  expect(isMutatingMongoCommand("show collections")).toBe(false);
  expect(isMutatingMongoCommand("use shop")).toBe(false);
  expect(isMutatingMongoCommand('db.users.find({"active":true})')).toBe(false);
  expect(isMutatingMongoCommand('db.users.aggregate([{"$match":{"active":true}}])')).toBe(false);
  expect(isMutatingMongoCommand('{"ping": 1}')).toBe(false);
  expect(isMutatingMongoCommand(buildFindCmd({ db: "shop", collection: "users", filter: {}, sort: {}, skip: 0, limit: 50 }))).toBe(false);
  expect(isMutatingMongoCommand(buildAggregateCmd("shop", "users", [{ $match: { active: true } }]))).toBe(false);

  expect(isMutatingMongoCommand('db.users.insertOne({"name":"Ada"})')).toBe(true);
  expect(isMutatingMongoCommand('db.users.deleteMany({"expired":true})')).toBe(true);
  expect(isMutatingMongoCommand('db.users.aggregate([{"$out":"archive"}])')).toBe(true);
  expect(isMutatingMongoCommand(buildAggregateCmd("shop", "users", [{ $merge: { into: "archive" } }]))).toBe(true);
  expect(isMutatingMongoCommand('{"dropDatabase": 1}')).toBe(true);
  expect(isMutatingMongoCommand(buildReplaceCmd("shop", "users", '{"_id":{"$oid":"507f1f77bcf86cd799439011"}}', { name: "Bob" }))).toBe(true);
});

test("parseMongoDocumentRows, summarizeDocument and parseMongoIndexes decode driver rows", () => {
  const docs = parseMongoDocumentRows({
    queryId: "q1",
    columns: [
      { name: "_id", dataType: "TEXT" },
      { name: "_idFilter", dataType: "JSON" },
      { name: "document", dataType: "JSON" },
      { name: "fields", dataType: "INT" },
    ],
    rows: [
      [
        { type: "text", value: "507f1f77bcf86cd799439011" },
        { type: "text", value: '{"_id":{"$oid":"507f1f77bcf86cd799439011"}}' },
        { type: "text", value: '{"_id":{"$oid":"507f1f77bcf86cd799439011"},"email":"ada@docklet.dev","roles":["admin"]}' },
        { type: "int", value: 3 },
      ],
    ],
    rowsAffected: null,
    truncated: false,
    elapsedMs: 2,
  });
  expect(docs.length).toBe(1);
  expect(docs[0].idPreview).toBe("507f1f77bcf86cd799439011");
  expect(docs[0].fields).toBe(3);
  expect(docs[0].summary).toContain('email: "ada@docklet.dev"');
  expect(docs[0].summary).toContain("roles: [1 项]");
  expect(summarizeDocument('{"_id":1,"created":{"$date":"2026-01-01T00:00:00Z"}}')).toContain("2026-01-01T00:00:00Z");

  const indexes = parseMongoIndexes({
    queryId: "q2",
    columns: [
      { name: "name", dataType: "TEXT" },
      { name: "keys", dataType: "JSON" },
      { name: "unique", dataType: "BOOL" },
      { name: "sparse", dataType: "BOOL" },
      { name: "ttlSeconds", dataType: "INT" },
    ],
    rows: [
      [
        { type: "text", value: "email_1" },
        { type: "text", value: '{"email":1}' },
        { type: "bool", value: true },
        { type: "bool", value: false },
        { type: "null" },
      ],
    ],
    rowsAffected: null,
    truncated: false,
    elapsedMs: 1,
  });
  expect(indexes).toEqual([{ name: "email_1", keys: '{"email":1}', unique: true, sparse: false, ttlSeconds: null }]);
});

test("flattenMongoDocsForTable, stripTopLevelId, and formatMongoDocsExport support table view, clone, and exports", () => {
  const docs = parseMongoDocumentRows({
    queryId: "q-table",
    columns: [],
    rows: [
      [
        { type: "text", value: "507f1f77bcf86cd799439011" },
        { type: "text", value: '{"_id":{"$oid":"507f1f77bcf86cd799439011"}}' },
        { type: "text", value: '{"name":"Ada","_id":{"$oid":"507f1f77bcf86cd799439011"},"amount":42,"tags":["vip"]}' },
        { type: "int", value: 4 },
      ],
      [
        { type: "text", value: "507f1f77bcf86cd799439012" },
        { type: "text", value: '{"_id":{"$oid":"507f1f77bcf86cd799439012"}}' },
        { type: "text", value: '{"_id":{"$oid":"507f1f77bcf86cd799439012"},"email":"bob@example.com"}' },
        { type: "int", value: 2 },
      ],
    ],
    rowsAffected: null,
    truncated: false,
    elapsedMs: 1,
  });

  const flat = flattenMongoDocsForTable(docs);
  expect(flat.columns).toEqual(["_id", "name", "amount", "tags", "email"]);
  expect(flat.rows[0]).toMatchObject({
    c_0: "507f1f77bcf86cd799439011",
    c_1: "Ada",
    c_2: "42",
    c_3: '["vip"]',
    c_4: "",
  });
  expect(flat.rows[1].c_4).toBe("bob@example.com");

  const stripped = JSON.parse(stripTopLevelId(docs[0].prettyJson)) as Record<string, unknown>;
  expect("_id" in stripped).toBe(false);
  expect(stripped.name).toBe("Ada");

  expect(formatMongoDocsExport(docs, "jsonl").trim().split("\n").length).toBe(2);
  expect(JSON.parse(formatMongoDocsExport(docs, "json")).length).toBe(2);
});

test("splitMongoCommands, mongoCommandAt, and mongoCompletions handle strings, // comments, nesting, and db.<coll>.<method>", () => {
  const script = [
    "// switch to shop",
    "use shop;",
    "db.orders.find({",
    '  // inline comment stripped, URL and ; preserved',
    '  "url": "https://example.com/a;b",',
    '  "status": "paid"',
    "})",
    "  .sort({ createdAt: -1 })",
    "show collections",
  ].join("\n");

  const cmds = splitMongoCommands(script);
  expect(cmds.length).toBe(3);
  expect(cmds[0].text).toBe("use shop");
  expect(cmds[1].text).toContain('"url": "https://example.com/a;b"');
  expect(cmds[1].text).toContain(".sort({ createdAt: -1 })");
  expect(cmds[1].text).not.toContain("inline comment");
  expect(cmds[2].text).toBe("show collections");
  expect(mongoCommandAt(script, script.indexOf('"status"'))?.text).toBe(cmds[1].text);

  const cat = {
    defaultSchema: "admin",
    schemas: ["admin", "shop"],
    tables: [
      { schema: "shop", name: "orders", view: false },
      { schema: "shop", name: "order_items", view: false },
    ],
  };
  expect(activeMongoDbAt("use shop;\ndb.", 13, "admin")).toBe("shop");
  expect(mongoCompletions("use s", 5, cat).map((c) => c.label)).toEqual(["shop"]);
  expect(mongoCompletions("use shop;\ndb.ord", 16, cat).map((c) => c.label)).toEqual(["orders", "order_items"]);
  expect(mongoCompletions("use shop;\ndb.orders.fi", 22, cat).map((c) => c.label)).toEqual(["find", "findOne"]);
});
