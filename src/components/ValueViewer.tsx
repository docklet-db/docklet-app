// A cell's whole value (double click, or Return on a selected cell): long
// text, JSON and multi-line values the grid cuts to one line. Detects JSON
// automatically for pretty-printing, minifying and syntax validation.
import { computed, keymap, signal, Text, untracked, View } from "nsh";
import { Editor, type EditorRef } from "nsh/base";
import { highlightJson } from "../sql/jsonHighlight";
import { bytesToHex } from "../sql/literals";
import { appearance, editorLineHeightPx } from "../state/appearance";
import { copyText } from "../state/commands";
import { cellText } from "../state/gridText";
import { errorText } from "../state/live";
import { files } from "../state/native";
import { status } from "../state/store";
import type { QueryColumn, Value } from "../types/database";
import type { Typed } from "../sql/edits";
import { Button } from "../ui/Button";
import { CheckField, Segmented } from "../ui/form";
import { Badge, Empty, Panel } from "../ui/surface";

export interface ViewedCell {
  column: QueryColumn;
  value: Value;
  /** The row, from 1, as the grid numbers it. */
  row: number;
}

/** Checks whether `text` looks like JSON and parses it when valid. */
export function inspectJson(text: string): { looksJson: boolean; valid: boolean; pretty?: string; compact?: string; error?: string } {
  const t = text.trim();
  if (!(t.startsWith("{") || t.startsWith("["))) return { looksJson: false, valid: false };
  try {
    const parsed = JSON.parse(t);
    return {
      looksJson: true,
      valid: true,
      pretty: JSON.stringify(parsed, null, 2),
      compact: JSON.stringify(parsed),
    };
  } catch (err) {
    return { looksJson: true, valid: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export interface BinaryFormatInfo {
  label: string;
  mime: string;
  ext: string;
  isImage: boolean;
}

/** Formats a byte count into human-readable units (`0 B`, `512 B`, `4.2 KB`, `1.8 MB`). */
export function formatByteLength(length: number): string {
  if (length < 1024) return `${length} B`;
  if (length < 1024 * 1024) return `${(length / 1024).toFixed(length < 10 * 1024 ? 1 : 0)} KB`;
  return `${(length / (1024 * 1024)).toFixed(2)} MB`;
}

/** Identifies common binary file signatures (PNG, JPEG, GIF, WebP, PDF, ZIP, GZIP, 16-byte RAW/UUID). */
export function detectBinaryFormat(bytes: readonly number[]): BinaryFormatInfo {
  const b0 = bytes[0], b1 = bytes[1], b2 = bytes[2], b3 = bytes[3];
  if (bytes.length >= 8 && b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47) {
    return { label: "PNG 图片", mime: "image/png", ext: "png", isImage: true };
  }
  if (bytes.length >= 3 && b0 === 0xff && b1 === 0xd8 && b2 === 0xff) {
    return { label: "JPEG 图片", mime: "image/jpeg", ext: "jpg", isImage: true };
  }
  if (bytes.length >= 6 && b0 === 0x47 && b1 === 0x49 && b2 === 0x46 && b3 === 0x38) {
    return { label: "GIF 图片", mime: "image/gif", ext: "gif", isImage: true };
  }
  if (
    bytes.length >= 12 &&
    b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return { label: "WebP 图片", mime: "image/webp", ext: "webp", isImage: true };
  }
  if (bytes.length >= 4 && b0 === 0x25 && b1 === 0x50 && b2 === 0x44 && b3 === 0x46) {
    return { label: "PDF 文档", mime: "application/pdf", ext: "pdf", isImage: false };
  }
  if (bytes.length >= 4 && b0 === 0x50 && b1 === 0x4b && b2 === 0x03 && b3 === 0x04) {
    return { label: "ZIP 压缩包", mime: "application/zip", ext: "zip", isImage: false };
  }
  if (bytes.length >= 2 && b0 === 0x1f && b1 === 0x8b) {
    return { label: "GZIP 数据", mime: "application/gzip", ext: "gz", isImage: false };
  }
  if (bytes.length === 16) {
    return { label: "16B RAW / UUID", mime: "application/octet-stream", ext: "bin", isImage: false };
  }
  return { label: "二进制数据", mime: "application/octet-stream", ext: "bin", isImage: false };
}

/** Encodes raw byte array into standard Base64 without stack overflow on large buffers. */
export function bytesToBase64(bytes: readonly number[]): string {
  if (!bytes.length) return "";
  return Buffer.from(Uint8Array.from(bytes)).toString("base64");
}

/** Renders a classic 16-byte-per-row Hex + ASCII dump (`00000000  89 50 ...  |.PNG...|`). */
export function formatHexDump(bytes: readonly number[], maxBytes = 4096): { text: string; truncated: boolean } {
  if (bytes.length === 0) return { text: "（空二进制数据，0 字节）", truncated: false };
  const limit = Math.min(bytes.length, maxBytes);
  const lines: string[] = [];
  for (let offset = 0; offset < limit; offset += 16) {
    const end = Math.min(offset + 16, limit);
    const leftHex: string[] = [];
    const rightHex: string[] = [];
    let ascii = "";
    for (let i = 0; i < 16; i++) {
      const idx = offset + i;
      if (idx < end) {
        const b = bytes[idx] & 0xff;
        const h = b.toString(16).toUpperCase().padStart(2, "0");
        if (i < 8) leftHex.push(h);
        else rightHex.push(h);
        ascii += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ".";
      } else {
        if (i < 8) leftHex.push("  ");
        else rightHex.push("  ");
        ascii += " ";
      }
    }
    const addr = offset.toString(16).toUpperCase().padStart(8, "0");
    lines.push(`${addr}  ${leftHex.join(" ")}  ${rightHex.join(" ")}  |${ascii}|`);
  }
  return { text: lines.join("\n"), truncated: bytes.length > maxBytes };
}

/** Decodes up to `maxBytes` of a binary payload as lossy UTF-8 text for quick inspection. */
export function decodeUtf8Preview(bytes: readonly number[], maxBytes = 8192): { text: string; truncated: boolean } {
  if (!bytes.length) return { text: "", truncated: false };
  const slice = Uint8Array.from(bytes.length > maxBytes ? bytes.slice(0, maxBytes) : bytes);
  return {
    text: new TextDecoder("utf-8", { fatal: false }).decode(slice),
    truncated: bytes.length > maxBytes,
  };
}

export function ValueViewer(props: {
  cell: ViewedCell;
  onClose: () => void;
  onFilter?: () => void;
  /** Editing: the value as staged so far, if it was changed. */
  staged?: Typed;
  onSave?: (text: Typed) => void;
  /** Why a typed value cannot be saved, or null. */
  validate?: (text: Typed) => string | null;
}) {
  const { column, value, row } = props.cell;
  const isNull = value.type === "null";
  const raw = isNull ? "" : cellText(value);
  const json = inspectJson(raw);
  const viewMode = signal<"pretty" | "raw">(json.valid ? "pretty" : "raw");
  const shown = () => (viewMode() === "pretty" && json.pretty ? json.pretty : raw);

  keymap.bind({ escape: props.onClose }, { when: "always" });

  if (props.onSave && value.type !== "bytes") return <ValueEditor {...props} onSave={props.onSave} />;
  if (value.type === "bytes") return <BinaryValueViewer cell={props.cell} bytes={value.value} onClose={props.onClose} />;

  return (
    <Panel
      label="查看值"
      title={column.name}
      subtitle={`${column.dataType} · 第 ${row} 行 · ${isNull ? "NULL" : `${raw.length} 个字符`}`}
      width="lg"
      height="h-[460px]"
      onClose={props.onClose}
      footerStart={
        <View class="flex-row items-center gap-2">
          {props.onFilter ? (
            <Button
              label={isNull ? "筛选为空" : "筛选此值"}
              icon="filter"
              variant="ghost"
              onPress={() => {
                props.onFilter!();
                props.onClose();
              }}
            />
          ) : null}
          {json.valid ? <Badge tone="signal" label="JSON" /> : null}
        </View>
      }
      footer={
        <>
          {json.valid ? (
            <Button
              label="复制格式化 JSON"
              icon="copy"
              variant="ghost"
              onPress={() => void copyText(json.pretty!, "格式化 JSON")}
            />
          ) : null}
          <Button label="复制" icon="copy" disabled={isNull} onPress={() => void copyText(raw, "值")} />
          <Button label="关闭" variant="primary" onPress={props.onClose} />
        </>
      }
    >
      <View class="flex-1">
        {json.valid ? (
          <View class="flex-row items-center justify-between px-4 h-9 border-t border-border bg-muted/40">
            <Text class="text-ui-xs text-muted-foreground">已自动识别 JSON 内容</Text>
            <Segmented<"pretty" | "raw">
              label="JSON 显示格式"
              size="sm"
              inline
              value={viewMode()}
              options={[
                { value: "pretty", label: "格式化" },
                { value: "raw", label: "原始文本" },
              ]}
              onChange={(m) => viewMode.set(m)}
            />
          </View>
        ) : null}
        {isNull ? (
          <Empty title="NULL" detail="这个单元格没有值" />
        ) : (
          <Editor
            class="flex-1 bg-background border-t border-border"
            accessibilityLabel="值"
            readOnly
            softWrap
            highlighting={false}
            fontFamily={appearance().editorFont}
            fontSize={appearance().editorFontSize}
            lineHeight={editorLineHeightPx()}
            classes={{ content: "px-4 pt-2 font-mono", selection: "bg-signal/25" }}
            value={shown()}
            decorations={json.looksJson ? highlightJson(shown()) : undefined}
          />
        )}
      </View>
    </Panel>
  );
}

function BinaryValueViewer(props: { cell: ViewedCell; bytes: number[]; onClose: () => void }) {
  const { column, row } = props.cell;
  const fmt = detectBinaryFormat(props.bytes);
  const mode = signal<"hex" | "utf8" | "base64">("hex");
  const savingFile = signal(false);

  const hexDump = computed(() => formatHexDump(props.bytes));
  const utf8View = computed(() => decodeUtf8Preview(props.bytes));
  const base64Preview = computed(() => {
    const cap = 6144;
    const truncated = props.bytes.length > cap;
    const raw = bytesToBase64(truncated ? props.bytes.slice(0, cap) : props.bytes);
    return { text: raw, truncated };
  });

  const shownText = computed(() => {
    const m = mode();
    if (m === "utf8") return utf8View().text;
    if (m === "base64") return base64Preview().text;
    return hexDump().text;
  });

  const isTruncated = computed(() => {
    const m = mode();
    if (m === "utf8") return utf8View().truncated;
    if (m === "base64") return base64Preview().truncated;
    return hexDump().truncated;
  });

  async function exportBinaryFile() {
    if (savingFile()) return;
    savingFile.set(true);
    try {
      const safeCol = column.name.replace(/[^a-zA-Z0-9_-]+/g, "_") || "binary";
      const saved = await files.saveBinaryBase64(
        `${safeCol}_row${row}.${fmt.ext}`,
        fmt.label,
        fmt.ext,
        bytesToBase64(props.bytes),
      );
      if (saved) status.set(`已保存二进制文件「${saved.name}」（${formatByteLength(props.bytes.length)}）`);
    } catch (err) {
      status.set(`保存二进制文件失败：${errorText(err)}`);
    } finally {
      savingFile.set(false);
    }
  }

  return (
    <Panel
      label="查看值"
      title={column.name}
      subtitle={`${column.dataType} · 第 ${row} 行 · ${fmt.label} · ${formatByteLength(props.bytes.length)}`}
      width="lg"
      height="h-[480px]"
      onClose={props.onClose}
      footerStart={
        <View class="flex-row items-center gap-2">
          <Badge tone="signal" label={fmt.label} />
          <Text class="text-ui-xs font-mono text-muted-foreground">{`${props.bytes.length} bytes`}</Text>
        </View>
      }
      footer={
        <>
          <Button
            label={savingFile() ? "保存中…" : "保存为文件…"}
            icon="download"
            variant="secondary"
            loading={savingFile()}
            disabled={props.bytes.length === 0}
            onPress={() => void exportBinaryFile()}
          />
          <Button
            label="复制 Hex"
            icon="copy"
            variant="ghost"
            disabled={props.bytes.length === 0}
            onPress={() => void copyText(bytesToHex(props.bytes), "十六进制数据")}
          />
          <Button label="关闭" variant="primary" onPress={props.onClose} />
        </>
      }
    >
      <View class="flex-1">
        <View class="flex-row items-center justify-between gap-2 px-4 h-9 border-t border-border bg-muted/40">
          <Text class="text-ui-xs text-muted-foreground line-clamp-1">
            {isTruncated() ? "当前仅预览头部片段，点击「保存为文件…」可导出完整原始字节" : "完整二进制字节只读检视"}
          </Text>
          <Segmented<"hex" | "utf8" | "base64">
            label="二进制显示格式"
            size="sm"
            inline
            value={mode()}
            options={[
              { value: "hex", label: "十六进制" },
              { value: "utf8", label: "UTF-8 文本" },
              { value: "base64", label: "Base64" },
            ]}
            onChange={(m) => mode.set(m)}
          />
        </View>
        <Editor
          class="flex-1 bg-background border-t border-border"
          accessibilityLabel="值"
          readOnly
          softWrap={mode() !== "hex"}
          highlighting={false}
          fontFamily={appearance().editorFont}
          fontSize={appearance().editorFontSize}
          lineHeight={editorLineHeightPx()}
          classes={{ content: "px-4 pt-2 font-mono", selection: "bg-signal/25" }}
          value={shownText()}
        />
      </View>
    </Panel>
  );
}

function ValueEditor(props: {
  cell: ViewedCell;
  staged?: Typed;
  onClose: () => void;
  onSave: (text: Typed) => void;
  validate?: (text: Typed) => string | null;
}) {
  const { column, value, row } = props.cell;
  const start: Typed = props.staged !== undefined ? props.staged : value.type === "null" ? null : cellText(value);
  const draft = signal(start ?? "");
  const isNull = signal(start === null);
  let valueEditor: EditorRef | undefined;
  const applyExternalDraft = (next: string) => {
    draft.set(next);
    valueEditor?.setValue(next);
  };
  const jsonInfo = computed(() => (isNull() ? { looksJson: false, valid: false } : inspectJson(draft())));
  const typed = (): Typed => (isNull() ? null : draft());
  const error = () => props.validate?.(typed()) ?? null;
  const save = () => {
    if (error()) return;
    props.onSave(typed());
    props.onClose();
  };
  keymap.bind({ "mod+enter": save }, { when: "always" });

  return (
    <Panel
      label="编辑值"
      title={column.name}
      subtitle={`${column.dataType} · 第 ${row} 行 · 确定后加入待写入修改，点底部「写入数据库」才会生效`}
      width="lg"
      height="h-[460px]"
      onClose={props.onClose}
      footerStart={
        <View class="flex-1 min-w-0 flex-row items-center gap-3">
          <CheckField label="设为 NULL" checked={isNull()} onChange={(on) => isNull.set(on)} />
          {error() ? <Text class="flex-1 min-w-0 text-ui-xs text-destructive line-clamp-1">{error()!}</Text> : null}
        </View>
      }
      footer={
        <>
          <Button label="复制" icon="copy" variant="ghost" disabled={isNull()} onPress={() => void copyText(draft(), column.name)} />
          <Button label="取消" onPress={props.onClose} />
          <Button label="确定" hint="加入待写入修改（尚未写入数据库）" variant="primary" keys="mod+enter" disabled={!!error()} onPress={save} />
        </>
      }
    >
      <View class="flex-1">
        {!isNull() && jsonInfo().looksJson ? (
          <View class="flex-row items-center gap-2 px-4 h-9 border-t border-border bg-muted/40 min-w-0">
            <Badge tone={jsonInfo().valid ? "success" : "danger"} label={jsonInfo().valid ? "JSON 有效" : "JSON 语法错误"} />
            {jsonInfo().error ? (
              <Text class="flex-1 min-w-0 text-ui-xs text-destructive line-clamp-1">{jsonInfo().error!}</Text>
            ) : (
              <View class="flex-1" />
            )}
            <Button
              label="格式化 JSON"
              variant="ghost"
              size="sm"
              disabled={!jsonInfo().valid}
              onPress={() => jsonInfo().pretty && applyExternalDraft(jsonInfo().pretty!)}
            />
            <Button
              label="压缩 JSON"
              variant="ghost"
              size="sm"
              disabled={!jsonInfo().valid}
              onPress={() => jsonInfo().compact && applyExternalDraft(jsonInfo().compact!)}
            />
          </View>
        ) : null}
        {isNull() ? (
          <Empty title="NULL" detail="取消勾选「设为 NULL」后可输入值" />
        ) : (
          <Editor
            ref={(ref) => (valueEditor = ref)}
            class="flex-1 bg-background border-t border-border"
            accessibilityLabel="值"
            softWrap
            autoFocus
            highlighting={false}
            fontFamily={appearance().editorFont}
            fontSize={appearance().editorFontSize}
            lineHeight={editorLineHeightPx()}
            classes={{ content: "px-4 pt-2 font-mono", selection: "bg-signal/25" }}
            defaultValue={untracked(draft)}
            decorations={!isNull() && jsonInfo().looksJson ? highlightJson(draft()) : undefined}
            onChange={({ value }) => draft.set(value)}
          />
        )}
      </View>
    </Panel>
  );
}
