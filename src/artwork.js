import { createCache } from "./cache.js";

// Public game artwork only, with no user identifiers or authentication keys.
export function createArtwork(fetcher = fetch) {
  const cache = createCache({ ttlMs: 86400000, maxEntries: 4 });
  const failureUntil = new Map();
  async function get(kind, name) {
    if (!name || (failureUntil.get(kind) || 0) > Date.now()) return null;
    try {
      const images = await cache.get(kind, async () => {
        const response = await fetcher(
          "https://valorant-api.com/v1/" +
            kind +
            (kind === "agents" ? "?isPlayableCharacter=true" : ""),
          {
            headers: { Accept: "application/json" },
            signal: AbortSignal.timeout(6000),
          },
        );
        if (!response.ok) throw new Error("Artwork unavailable");
        const { data } = await response.json();
        if (!Array.isArray(data)) throw new Error("Invalid artwork response");
        return new Map(
          data
            .filter((item) => typeof item.displayName === "string")
            .map((item) => {
              const icon = kind === "agents" ? item.displayIcon : item.splash;
              return [
                item.displayName.toLowerCase(),
                typeof icon === "string" &&
                /^https:\/\/media\.valorant-api\.com\//i.test(icon)
                  ? icon
                  : null,
              ];
            }),
        );
      });
      return images.get(name.toLowerCase()) || null;
    } catch {
      failureUntil.set(kind, Date.now() + 300000);
      return null;
    }
  }
  return {
    agent: (name) => get("agents", name),
    map: (name) => get("maps", name),
  };
}
