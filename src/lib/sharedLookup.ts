// A lookup can move from the lookahead window to active playback. Cancel the
// transport only when no caller still needs it, including after a React effect handoff.
export function sharedLookup<T>(load: (key: string, signal: AbortSignal) => Promise<T | null>) {
  function start(key: string) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const request = {
      controller,
      users: 0,
      result: load(key, controller.signal).catch(() => null).finally(() => {
        clearTimeout(timer);
        if (pending.get(key) === request) pending.delete(key);
      }),
    };
    return request;
  }

  const pending = new Map<string, ReturnType<typeof start>>();
  return (key: string, signal?: AbortSignal): Promise<T | null> => {
    if (signal?.aborted) return Promise.resolve(null);
    let entry = pending.get(key);
    if (!entry || entry.controller.signal.aborted) {
      entry = start(key);
      pending.set(key, entry);
    }
    const task = entry;
    task.users++;
    return new Promise((resolve) => {
      let done = false;
      function finish(value: T | null) {
        if (done) return;
        done = true;
        signal?.removeEventListener("abort", cancel);
        task.users--;
        if (!task.users) {
          queueMicrotask(() => {
            if (!task.users && pending.get(key) === task) task.controller.abort();
          });
        }
        resolve(value);
      }
      function cancel() { finish(null); }
      signal?.addEventListener("abort", cancel, { once: true });
      void task.result.then(finish);
    });
  };
}
