// Bounded, short-lived, per-player cache. In-flight requests for the same key are shared.
export function createCache({
  ttlMs = 90000,
  maxEntries = 500,
  clock = Date.now,
} = {}) {
  const values = new Map();
  function get(key, loader) {
    const current = values.get(key);
    if (current && (current.pending || current.expires > clock()))
      return current.promise;
    values.delete(key);
    for (const [k, item] of values)
      if (!item.pending && item.expires <= clock()) values.delete(k);
    if (values.size >= maxEntries) {
      const oldest = [...values].find(([, item]) => !item.pending)?.[0];
      if (oldest !== undefined) values.delete(oldest);
      else return Promise.resolve().then(loader);
    }
    const item = { pending: true, expires: 0 };
    item.promise = Promise.resolve()
      .then(loader)
      .then(
        (value) => {
          item.pending = false;
          item.expires = clock() + ttlMs;
          return value;
        },
        (error) => {
          if (values.get(key) === item) values.delete(key);
          throw error;
        },
      );
    values.set(key, item);
    return item.promise;
  }
  return {
    get,
    clear: (prefix) => {
      for (const key of values.keys())
        if (key.startsWith(prefix)) values.delete(key);
    },
  };
}
