import { requireNativeModule } from 'expo';

import type { NativeNodeLink } from './adapter.ts';
import type { NativeTerminals } from './terminals.ts';

export default requireNativeModule<NativeNodeLink & Partial<NativeTerminals>>('NodeLink');
