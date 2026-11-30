import { createMMKV } from 'react-native-mmkv';

/** App key-value store (drafts index, draft blobs, exports list). Synchronous reads. */
export const storage = createMMKV({ id: 'gifmagic' });

export function getJSON<T>(key: string, fallback: T): T {
  const raw = storage.getString(key);
  if (raw == null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function setJSON(key: string, value: unknown): void {
  storage.set(key, JSON.stringify(value));
}
