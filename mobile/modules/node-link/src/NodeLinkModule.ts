import { requireNativeModule } from 'expo';

import type { NativeNodeLink } from './adapter.ts';

export default requireNativeModule<NativeNodeLink>('NodeLink');
