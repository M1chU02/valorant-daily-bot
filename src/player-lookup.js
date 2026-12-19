import { normalizeRiotId } from "./stats.js";

export function parseRiotId(value) {
  if (typeof value !== "string")
    throw new Error("Enter a Riot ID in the format Name#Tag.");
  const parts = value.split("#");
  if (parts.length !== 2)
    throw new Error("Enter a Riot ID in the format Name#Tag.");
  return normalizeRiotId(parts[0], parts[1]);
}

// All lookups are confined to the current Discord server and configured source.
// Never query the remote API with an arbitrary Riot ID entered by a third party.
export function resolvePlayer({ store, requesterId, source, player }) {
  if (player === null || player === undefined) {
    const profile = store.get(requesterId, source);
    return profile ? { profile, other: false } : { reason: "unlinked" };
  }
  let riot;
  try {
    riot = parseRiotId(player);
  } catch {
    return { reason: "invalid" };
  }
  const profile = store.findByRiotId(riot, source);
  if (!profile) return { reason: "unavailable" };
  const other = profile.discord_id !== requesterId;
  if (other && !canShare(profile)) return { reason: "unavailable" };
  return { profile, other };
}

function canShare(profile) {
  return Boolean(
    profile && profile.consent_version >= 2 && profile.stats_share_opt_in === 1,
  );
}

// Recheck the exact association and consent before any retrieval or publication.
export function stillShared(store, profile, source) {
  const current = store.get(profile.discord_id, source);
  return Boolean(
    canShare(current) &&
    current.puuid === profile.puuid &&
    current.consent_at === profile.consent_at,
  );
}

export async function verifySharedPlayer({ store, profile, source, guild }) {
  if (!stillShared(store, profile, source)) return false;
  try {
    await guild.members.fetch({ user: profile.discord_id, force: true });
  } catch (error) {
    if (error.code === 10007) return false;
    throw error;
  }
  return stillShared(store, profile, source);
}
