// Fast single-pass JSON & MongoDB Extended JSON syntax highlighter for NSH <Editor>.
// Distinguishes object property keys, `$oid` / `$date` / `$match` operator keys,
// string values, numbers, booleans/null, and structural punctuation.
import type { EditorDecoration } from "nsh/base";

export type JsonTokenKind = "key" | "operatorKey" | "string" | "number" | "keyword" | "punctuation" | "comment";

const CLASSES: Record<JsonTokenKind, string> = {
  key: "text-code-column",
  operatorKey: "text-code-type font-medium",
  string: "text-code-string",
  number: "text-code-number",
  keyword: "text-code-keyword font-medium",
  punctuation: "text-muted-foreground",
  comment: "text-code-comment italic",
};

const MAX_HIGHLIGHT_CHARS = 250_000;

const isDigit = (c: number) => c >= 48 && c <= 57;
const isAlpha = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;

function pushSpan(
  out: EditorDecoration[],
  text: string,
  startOffset: number,
  endOffset: number,
  startLine: number,
  startLineOffset: number,
  cls: string,
): { line: number; lineOffset: number } {
  let line = startLine;
  let lineStart = startLineOffset;
  let from = startOffset;
  while (from < endOffset) {
    const nl = text.indexOf("\n", from);
    const to = nl === -1 || nl >= endOffset ? endOffset : nl;
    if (to > from) {
      out.push({
        range: {
          start: { line, column: from - lineStart },
          end: { line, column: to - lineStart },
        },
        class: cls,
      });
    }
    if (nl !== -1 && nl < endOffset) {
      line++;
      lineStart = nl + 1;
      from = nl + 1;
    } else {
      break;
    }
  }
  return { line, lineOffset: lineStart };
}

let cache: { text: string; decs: EditorDecoration[] } = { text: "", decs: [] };

/** Computes line-bounded NSH `<Editor>` syntax decorations for JSON / Extended JSON text. */
export function highlightJson(text: string): EditorDecoration[] {
  if (!text || text.length > MAX_HIGHLIGHT_CHARS) return [];
  if (text === cache.text) return cache.decs;

  const decs: EditorDecoration[] = [];
  const len = text.length;
  let i = 0;
  let line = 0;
  let lineStart = 0;

  while (i < len) {
    const code = text.charCodeAt(i);

    if (code === 10) {
      line++;
      i++;
      lineStart = i;
      continue;
    }
    if (code === 32 || code === 9 || code === 13) {
      i++;
      continue;
    }

    // Optional `//` single-line comments (useful in MongoDB pipeline / JSON drafts)
    if (code === 47 && text.charCodeAt(i + 1) === 47) {
      const start = i;
      const nl = text.indexOf("\n", i + 2);
      i = nl === -1 ? len : nl;
      decs.push({
        range: {
          start: { line, column: start - lineStart },
          end: { line, column: i - lineStart },
        },
        class: CLASSES.comment,
      });
      continue;
    }

    // Quoted string (property key or string value)
    if (code === 34) {
      const start = i;
      const startLine = line;
      const startLineOff = lineStart;
      i++;
      while (i < len) {
        const ch = text.charCodeAt(i);
        if (ch === 92 && i + 1 < len) {
          if (text.charCodeAt(i + 1) === 10) {
            line++;
            lineStart = i + 2;
          }
          i += 2;
        } else if (ch === 34) {
          i++;
          break;
        } else {
          if (ch === 10) {
            line++;
            lineStart = i + 1;
          }
          i++;
        }
      }
      // Look ahead past whitespace to see whether `:` follows (making this an object key).
      let look = i;
      while (look < len) {
        const ws = text.charCodeAt(look);
        if (ws === 32 || ws === 9 || ws === 10 || ws === 13) look++;
        else break;
      }
      const isKey = look < len && text.charCodeAt(look) === 58;
      const isOpKey = isKey && i - start >= 3 && text.charCodeAt(start + 1) === 36;
      const kind: JsonTokenKind = isOpKey ? "operatorKey" : isKey ? "key" : "string";
      pushSpan(decs, text, start, i, startLine, startLineOff, CLASSES[kind]);
      continue;
    }

    // JSON numbers: `-?digits(.digits)?([eE][+-]?digits)?`
    if (isDigit(code) || (code === 45 && isDigit(text.charCodeAt(i + 1)))) {
      const start = i;
      if (code === 45) i++;
      while (i < len && isDigit(text.charCodeAt(i))) i++;
      if (text.charCodeAt(i) === 46) {
        i++;
        while (i < len && isDigit(text.charCodeAt(i))) i++;
      }
      const exp = text.charCodeAt(i);
      if (exp === 101 || exp === 69) {
        i++;
        const sign = text.charCodeAt(i);
        if (sign === 43 || sign === 45) i++;
        while (i < len && isDigit(text.charCodeAt(i))) i++;
      }
      decs.push({
        range: {
          start: { line, column: start - lineStart },
          end: { line, column: i - lineStart },
        },
        class: CLASSES.number,
      });
      continue;
    }

    // Keywords (`true`, `false`, `null`, plus MongoDB shell verbs `use`, `show`, `db`)
    if (isAlpha(code)) {
      const start = i;
      while (i < len && isAlpha(text.charCodeAt(i))) i++;
      const word = text.slice(start, i);
      if (word === "true" || word === "false" || word === "null" || word === "use" || word === "show" || word === "db") {
        decs.push({
          range: {
            start: { line, column: start - lineStart },
            end: { line, column: i - lineStart },
          },
          class: CLASSES.keyword,
        });
      }
      continue;
    }

    // Structural punctuation: `{ } [ ] : ,`
    if (code === 123 || code === 125 || code === 91 || code === 93 || code === 58 || code === 44) {
      decs.push({
        range: {
          start: { line, column: i - lineStart },
          end: { line, column: i + 1 - lineStart },
        },
        class: CLASSES.punctuation,
      });
      i++;
      continue;
    }

    i++;
  }

  cache = { text, decs };
  return decs;
}
