/** The phone's microphone. Undefined in a build without the native module: the app then has no voice input. */
import { requireOptionalNativeModule } from 'expo';

import { createPhoneMic, type NativeVoiceMic } from './adapter.ts';

export type { PhoneMic } from './adapter.ts';

const native = requireOptionalNativeModule<NativeVoiceMic>('VoiceMic');
export const phoneMic = native ? createPhoneMic(native) : undefined;
