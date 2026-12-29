/* The bell in the sidebar's cap. Its dot is the news this phone has read of, never a count of what
   waits on you: that is the Attention tab's. It asks nothing by itself, so before the first look it
   has no dot and says nothing about news. */
import { useSyncExternalStore } from "react";
import { View } from "react-native";
import type { NoticesBook } from "../../../shared/notices/index.ts";
import { Icon, Tap, useLook } from "../sidebar";

/** `of`: the desktops the sidebar shows now. Leave out those that may not show this phone their bell. */
export function NoticesBell({ book, of, onPress }: { book: NoticesBook; of: readonly string[]; onPress: () => void }) {
  const { c, theme } = useLook();
  useSyncExternalStore(book.subscribe, book.version);
  const { unread, fresh, known } = book.count(of);
  const say = !known ? "" : `, ${unread === 0 ? "none" : unread} new${fresh ? "" : " when last read"}`;
  return (
    <Tap label={`Notifications${say}`} onPress={onPress} style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.m }}>
      <Icon name="bell" size={22} />
      {/* Filled: as it is now. A ring: from a copy read before. */}
      {unread > 0 && <View style={{ position: "absolute", top: 11, right: 11, width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: fresh ? c.canvas : c.acc, backgroundColor: fresh ? c.acc : c.canvas }} />}
    </Tap>
  );
}
