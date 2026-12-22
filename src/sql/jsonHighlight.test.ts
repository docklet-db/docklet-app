import { expect, test } from "nsh/test";
import { highlightJson } from "./jsonHighlight";

test("highlightJson distinguishes standard keys, Extended JSON $operator keys, strings, numbers, and keywords", () => {
  const src = [
    "{",
    '  "_id": { "$oid": "65f0c1a2b3d4e5f60718293a" },',
    '  "count": -42.5e+2,',
    '  "active": true,',
    '  "deletedAt": null',
    "}",
  ].join("\n");

  const decs = highlightJson(src);
  const sliceOf = (d: (typeof decs)[number]) => {
    const lines = src.split("\n");
    return lines[d.range.start.line].slice(d.range.start.column, d.range.end.column);
  };

  const byText = new Map(decs.map((d) => [sliceOf(d), d.class]));
  expect(byText.get('"_id"')).toBe("text-code-column");
  expect(byText.get('"$oid"')).toBe("text-code-type font-medium");
  expect(byText.get('"65f0c1a2b3d4e5f60718293a"')).toBe("text-code-string");
  expect(byText.get("-42.5e+2")).toBe("text-code-number");
  expect(byText.get("true")).toBe("text-code-keyword font-medium");
  expect(byText.get("null")).toBe("text-code-keyword font-medium");
});

test("highlightJson handles escaped quotes inside strings and never produces cross-line ranges", () => {
  const src = '{\n  "note": "hello \\"world\\": ok",\n  "unclosed": "line1\nline2"\n}';
  const decs = highlightJson(src);
  for (const d of decs) {
    expect(d.range.start.line).toBe(d.range.end.line);
    expect(d.range.end.column).toBeGreaterThan(d.range.start.column);
  }
  const lines = src.split("\n");
  const noteVal = decs.find((d) => d.range.start.line === 1 && d.class === "text-code-string");
  expect(noteVal).toBeDefined();
  expect(lines[1].slice(noteVal!.range.start.column, noteVal!.range.end.column)).toBe('"hello \\"world\\": ok"');
});
