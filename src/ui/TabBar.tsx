// Views of one thing (a table's data, structure, DDL): text tabs along the top
// edge of a pane, the current one underlined. Navigation, not a setting, so
// it is a tab list rather than a segmented control.
import { Text, View } from "nsh";
import { Tab, Tabs } from "nsh/base";

export function TabBar<T extends string>(props: {
  label: string;
  value: T;
  tabs: { value: T; label: string; count?: number | null; badge?: string | null }[];
  onChange: (value: T) => void;
}) {
  return (
    <Tabs class="flex-row self-stretch gap-1" accessibilityLabel={props.label} indicatorClass="bottom-0 h-[2px] rounded-full bg-signal">
      {props.tabs.map((tab) => (
        <Tab
          class="flex-row items-center gap-1 px-2.5 shrink-0 justify-center rounded-t-(--radius) transition-colors duration-100 hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/50"
          accessibilityLabel={tab.label}
          selected={tab.value === props.value}
          onPress={() => props.onChange(tab.value)}
        >
          <Text class={`line-clamp-1 ${tab.value === props.value ? "text-ui font-medium text-foreground" : "text-ui text-muted-foreground"}`}>{tab.label}</Text>
          {tab.count != null ? (
            <Text class="text-ui-xs font-mono text-muted-foreground">{String(tab.count)}</Text>
          ) : tab.badge ? (
            <View class="px-1 h-4 justify-center rounded bg-signal/15">
              <Text class="text-ui-xs font-medium text-signal line-clamp-1">{tab.badge}</Text>
            </View>
          ) : null}
        </Tab>
      ))}
    </Tabs>
  );
}
