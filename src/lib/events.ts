// In-process fan-out for instant cross-device updates. The app runs as a
// single Node process, so a module-level registry is enough; it survives HMR
// through globalThis in development.
type Listener = () => void;

const store = globalThis as typeof globalThis & {
  __tractListeners?: Map<string, Set<Listener>>;
};
const listeners = (store.__tractListeners ||= new Map<string, Set<Listener>>());

export function subscribe(workspace: string, listener: Listener) {
  let room = listeners.get(workspace);
  if (!room) listeners.set(workspace, (room = new Set()));
  room.add(listener);
  return () => {
    room.delete(listener);
    if (!room.size) listeners.delete(workspace);
  };
}

export function publish(workspace: string) {
  const room = listeners.get(workspace);
  if (!room) return;
  for (const listener of room) {
    try {
      listener();
    } catch {
      /* A broken stream must not break the write that triggered it. */
    }
  }
}
