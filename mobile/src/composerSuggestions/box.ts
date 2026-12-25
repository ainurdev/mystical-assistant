/* The field's ref and what it last said, for one composer. */
import { useLayoutEffect, useRef, useState, type ComponentRef, type RefObject } from "react";
import type { TextInput } from "react-native";
import { createBox, type FieldBox } from "../../../shared/composerSuggestions/index.ts";

export interface SuggestBox extends FieldBox { readonly field: RefObject<ComponentRef<typeof TextInput> | null> }

/** One for each composer. `text`: the draft as it is drawn. */
export function useSuggestBox(text: string): SuggestBox {
  const field = useRef<ComponentRef<typeof TextInput>>(null), [box] = useState<SuggestBox>(() => ({ ...createBox(), field }));
  useLayoutEffect(() => { box.drawn(text); }, [box, text]);
  return box;
}
