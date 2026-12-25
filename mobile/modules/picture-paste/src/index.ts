/** The phone's clipboard, for a picture, on a press. Undefined in a build without the native module: the app then offers no paste. */
import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { createElement, type ComponentType, type ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

import { createPictureClipboard, type NativePicturePaste, type PictureSource } from './adapter.ts';

export interface PictureBoxProps {
  /** Whether the text field in it can be written in. */
  on: boolean;
  /** Somebody chose Paste in the text field, and the clipboard held a picture and no words. */
  onPicture: (from: PictureSource) => void;
  style?: StyleProp<ViewStyle>;
  /** One TextInput. */
  children: ReactNode;
}
type Native = Omit<PictureBoxProps, 'onPicture'> & { onPicture: (e: { nativeEvent: { id: number; mark?: number } }) => void };

function open(native: NativePicturePaste) {
  const { picture, pasted } = createPictureClipboard(native), NativeBox: ComponentType<Native> = requireNativeView<Native>('PicturePaste');
  const Box = ({ onPicture, ...p }: PictureBoxProps) => createElement(NativeBox, { ...p, onPicture: (e) => onPicture(pasted(e.nativeEvent.id, e.nativeEvent.mark)) });
  return { picture, Box };
}

const native = requireOptionalNativeModule<NativePicturePaste>('PicturePaste');
export const pictureClipboard = native ? open(native) : undefined;
