import type { HostComponent, ViewProps } from 'react-native';
import { codegenNativeComponent } from 'react-native';

export interface NativeProps extends ViewProps {
  /** Absolute path of the GIF file to play. */
  path: string;
}

/**
 * Plays a GIF file with the platform's streaming decoder (Android 9+). Unlike <Image> (Fresco),
 * it has no limit on width × height × frames, so long or full-resolution exports still preview.
 */
export default codegenNativeComponent<NativeProps>(
  'GifPreview',
) as HostComponent<NativeProps>;
