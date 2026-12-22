// One-click database switcher for PostgreSQL, SQL Server, and MySQL connections:
// reads connectable databases from the server, supports instant search or manual
// entry, and reconnects the session cleanly after checking uncommitted changes.
import { computed, keymap, Scroll, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { switchDatabase } from "../state/commands";
import { loadServerDatabases, openNativeId, pgDatabases } from "../state/live";
import { activeDatabaseOf, connections, pgDbPicker } from "../state/store";
import { KIND_LABELS } from "../types/app";
import { Button } from "../ui/Button";
import { SearchField, TextField } from "../ui/form";
import { Icon } from "../ui/Icon";
import { Badge, Notice, Panel } from "../ui/surface";

export function PostgresDbPickerDialog(props: { connectionId: string }) {
  const connection = computed(() => connections().find((c) => c.id === props.connectionId) ?? null);
  const kind = computed(() => connection()?.config.kind ?? "postgres");
  const engineLabel = computed(() => KIND_LABELS[kind()]);
  const currentDb = computed(() => activeDatabaseOf(connection()?.config));
  const isConnected = computed(() => Boolean(openNativeId(props.connectionId)));

  const query = signal("");
  const manualDb = signal("");
  const switching = signal<string | null>(null);
  const switchError = signal<string | null>(null);

  if (isConnected()) {
    void loadServerDatabases(props.connectionId, kind());
  }

  const loaded = computed(() => pgDatabases()[props.connectionId]);
  const loadError = computed(() => {
    const s = loaded();
    return s?.state === "error" ? s.message : null;
  });
  const allDatabases = computed(() => {
    const state = loaded();
    const list = state?.state === "ready" ? state.value : [];
    const cur = currentDb();
    const unique = cur && !list.includes(cur) ? [cur, ...list] : [...list];
    return unique.sort((a, b) => (a === cur ? -1 : b === cur ? 1 : a.localeCompare(b)));
  });
  const shown = computed(() => {
    const q = query().trim().toLowerCase();
    return allDatabases().filter((db) => !q || db.toLowerCase().includes(q));
  });

  const close = () => {
    if (!switching()) pgDbPicker.set(null);
  };

  async function pick(targetDb: string) {
    const next = targetDb.trim();
    if (!next || switching()) return;
    if (next === currentDb()) {
      pgDbPicker.set(null);
      return;
    }
    switching.set(next);
    switchError.set(null);
    try {
      const ok = await switchDatabase(props.connectionId, next);
      if (ok) {
        pgDbPicker.set(null);
      } else if (!openNativeId(props.connectionId)) {
        switchError.set(`未能连接到数据库「${next}」，请检查库名或权限后重试`);
      }
    } finally {
      switching.set(null);
    }
  }

  keymap.bind({ escape: close }, { when: "always" });

  return (
    <Panel
      label={`切换 ${engineLabel()} 数据库`}
      icon="database"
      title={`切换 ${engineLabel()} 数据库`}
      subtitle={`${connection()?.name ?? ""} · 当前库：${currentDb() || "未指定默认库"} · 切换后将重新连接会话`}
      onClose={close}
      footer={
        <>
          {isConnected() ? (
            <Button
              label="刷新列表"
              icon="refresh"
              variant="ghost"
              disabled={Boolean(switching()) || loaded()?.state === "loading"}
              onPress={() => void loadServerDatabases(props.connectionId, kind(), true)}
            />
          ) : null}
          <View class="flex-1" />
          <Button label="关闭" disabled={Boolean(switching())} onPress={close} />
        </>
      }
    >
      <View class="px-5 pb-2 gap-2">
        {switchError() ? <Notice tone="danger" text={switchError()!} /> : null}
        {switching() ? <Notice tone="neutral" text={`正在切换到「${switching()}」并重新连接…`} /> : null}
        {isConnected() ? (
          <SearchField
            label="查找数据库"
            placeholder="输入数据库名筛选…"
            clearLabel="清除查找"
            autoFocus
            value={query()}
            onChange={(v) => query.set(v)}
          />
        ) : (
          <Notice tone="neutral" text="当前未连接：可直接输入目标数据库名并立即连接，或先连接后再读取服务器数据库列表。" />
        )}
      </View>

      {isConnected() ? (
        <Scroll class="max-h-64 mx-3 mb-2">
          {loaded()?.state === "loading" ? (
            <Text class="px-2 py-4 text-ui-sm text-muted-foreground">正在读取服务器上的数据库列表…</Text>
          ) : loadError() ? (
            <View class="px-2 py-2">
              <Notice tone="danger" text={`读取数据库列表失败：${loadError()!}（可在下方手动输入库名切换）`} />
            </View>
          ) : shown().length === 0 ? (
            <Text class="px-2 py-4 text-ui-sm text-muted-foreground">没有匹配的数据库</Text>
          ) : (
            <View class="gap-0.5 py-0.5">
              {shown().map((db) => {
                const isCurrent = db === currentDb();
                return (
                  <BaseButton
                    accessibilityLabel={isCurrent ? `当前数据库 ${db}` : `切换到数据库 ${db}`}
                    disabled={Boolean(switching())}
                    class={`flex-row items-center gap-2 px-2.5 h-8 rounded-(--radius) transition-colors duration-100 ${
                      isCurrent ? "bg-signal/10" : "hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/40"
                    }`}
                    onPress={() => void pick(db)}
                  >
                    <Icon name="database" size={14} tone={isCurrent ? "signal" : "muted-foreground"} />
                    <Text class={`flex-1 min-w-0 font-mono text-ui line-clamp-1 ${isCurrent ? "font-semibold text-foreground" : "text-foreground"}`}>
                      {db}
                    </Text>
                    {isCurrent ? (
                      <Badge tone="signal" label="当前库" />
                    ) : (
                      <Text class="text-ui-xs text-signal shrink-0">点击切换</Text>
                    )}
                  </BaseButton>
                );
              })}
            </View>
          )}
        </Scroll>
      ) : null}

      <View class="px-5 pt-2 pb-3 border-t border-border/70 gap-1.5">
        <Text class="text-ui-xs text-muted-foreground">手动输入数据库名（适用于受限代理或直接跳转）</Text>
        <View class="flex-row items-center gap-2">
          <View class="flex-1">
            <TextField
              label="目标数据库名"
              mono
              value={manualDb()}
              placeholder="如 devdb"
              onChange={(v) => manualDb.set(v)}
              onSubmit={() => void pick(manualDb())}
            />
          </View>
          <Button
            label="切换并重连"
            variant="secondary"
            size="sm"
            disabled={!manualDb().trim() || Boolean(switching())}
            onPress={() => void pick(manualDb())}
          />
        </View>
      </View>
    </Panel>
  );
}
