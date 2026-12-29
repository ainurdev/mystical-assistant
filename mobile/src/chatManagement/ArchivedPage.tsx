/* The chats that are out of the lists, one desktop at a time: two desktops can hold chats of one name. */
import { useState } from "react";
import { FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { chatLine, namesHeld, type ManagedChat } from "../../../shared/chatManagement/index.ts";
import { Note } from "../projects/parts";
import { Group, Label, PickRow } from "../sidebar";
import { ChatSteps, type ChatHooks } from "./ChatSteps";
import type { Management } from "./manage";
import { Go, Page, Trouble, useAsked, useAway } from "./parts";

export interface ArchivedPageProps extends ChatHooks {
  open: boolean; manage: Management;
  /** The paired desktops that answer, by the sidebar's names. `level`: this phone's access there. With another one nothing stays that was read or begun. */
  desktops: readonly { id: string; name: string; level?: string | null }[];
  /** Where to begin; else the first. */
  start?: string | null;
  onClose: () => void;
}

export function ArchivedPage({ desktops, start = null, ...rest }: ArchivedPageProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const at = desktops.find((d) => d.id === (picked ?? start)) ?? desktops[0];
  if (!at) return <Page open={rest.open} title="Archived chats" on="No desktop answers" onClose={rest.onClose}><Note>Connect to a desktop to see the chats archived there.</Note></Page>;
  return <Archived key={`${at.id}/${at.level ?? ""}`} {...rest} at={at} desktops={desktops} onPick={setPicked} />;
}

function Archived({ open, manage, desktops, at, onPick, onClose, onChanged, onArchived, onOpen }: Omit<ArchivedPageProps, "start"> & { at: { id: string; name: string }; onPick: (id: string) => void }) {
  const inset = useSafeAreaInsets();
  // The manager of this drawing: a press kept from it asks no later one.
  const own = manage.at(at.id), list = useAsked(at.id, () => own.hidden()), [chat, setChat] = useState<string | null>(null);
  useAway(manage, () => {}, list.again);
  const chats = (list.value?.chats ?? []).map(own.named);
  if (chat) {
    return <ChatSteps key={chat} open={open} manage={manage} nodeId={at.id} chatId={chat} desktop={at.name} onChanged={(x) => { list.again(); onChanged(x); }} onArchived={onArchived} onOpen={onOpen}
      onBack={() => setChat(null)} onClose={onClose} />;
  }
  const row = ({ item, index }: { item: ManagedChat; index: number }) => <Go first={!index} label={item.name} sub={chatLine(item, chats)} onPress={() => setChat(item.chatId)} />;
  return (
    <Page open={open} title="Archived chats" on={at.name} scroll={false} onClose={onClose}>
      <FlatList data={chats} keyExtractor={(x) => x.chatId} renderItem={row} style={{ flex: 1 }} refreshing={list.loading && !!list.value} onRefresh={list.again}
        contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingBottom: inset.bottom + 24 }}
        ListHeaderComponent={
          <View style={{ paddingBottom: 12 }}>
            {desktops.length > 1 && (
              <>
                <Label>Desktop</Label>
                <Group radio label="Desktop">{desktops.map((d, i) => <PickRow key={d.id} first={!i} label={d.name} on={d.id === at.id} onPress={() => onPick(d.id)} />)}</Group>
              </>
            )}
            {list.problem && <Trouble problem={list.problem} desktop={at.name} onAgain={list.again} />}
            {list.loading && !list.value && <Note say>{`Asking ${at.name}…`}</Note>}
            {chats.some((c) => c.unsure) && <Note>{namesHeld(at.name)}</Note>}
            {list.value && <Note>{chats.length ? "Newest first. Open one to reopen or rename it." : `Nothing is archived on ${at.name}.`}</Note>}
          </View>
        } />
    </Page>
  );
}
