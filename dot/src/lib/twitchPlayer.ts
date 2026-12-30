/** Twitch's picture-only pop-out player. */
const PLAYER_HOST = "player.twitch.tv";

const SITE_HOSTS = new Set(["twitch.tv", "www.twitch.tv", "m.twitch.tv"]);

/** Twitch's own pages at the top level, which aren't channels. */
const PAGES = new Set([
  "activate",
  "bits",
  "broadcast",
  "dashboard",
  "directory",
  "downloads",
  "drops",
  "following",
  "friends",
  "inventory",
  "jobs",
  "login",
  "logout",
  "messages",
  "moderator",
  "p",
  "payments",
  "popout",
  "prime",
  "products",
  "redeem",
  "search",
  "settings",
  "signup",
  "store",
  "subscriptions",
  "team",
  "turbo",
  "u",
  "user",
  "videos",
  "wallet",
]);

/** The start of the player's app window class. */
export const TWITCH_PLAYER_CLASS = `chrome-${PLAYER_HOST}__`;

/** The channel a Twitch link names, in lower case. */
export const twitchChannel = (address: string): string | undefined => {
  if (!URL.canParse(address)) return undefined;

  const url = new URL(address);

  const name =
    url.hostname === PLAYER_HOST
      ? url.searchParams.get("channel")
      : SITE_HOSTS.has(url.hostname)
        ? /^\/([^/]+)\/?$/.exec(url.pathname)?.[1]
        : undefined;

  const channel = name?.toLowerCase();

  return channel && /^\w{1,25}$/.test(channel) && !PAGES.has(channel)
    ? channel
    : undefined;
};

/**
 * The pop-out player for a link to a channel or video, or nothing for any
 * other page. `muted` starts it silent, which a copy is, and a link you open
 * starts with sound even when the player was last left muted.
 */
export const twitchPlayerUrl = (
  url: URL,
  muted: boolean,
): string | undefined => {
  // A link to the player is left as given, unless a copy needs it silent
  if (url.hostname === PLAYER_HOST) {
    if (!muted) return undefined;

    const player = new URL(url);
    player.protocol = "https:";
    player.searchParams.set("muted", "true");

    return player.href;
  }

  if (!SITE_HOSTS.has(url.hostname)) return undefined;

  const video = /^\/videos\/(\d+)\/?$/.exec(url.pathname)?.[1];
  const channel = twitchChannel(url.href);

  if (!video && !channel) return undefined;

  const player = new URL(`https://${PLAYER_HOST}/`);
  player.searchParams.set(video ? "video" : "channel", video ?? channel ?? "");

  const time = video ? url.searchParams.get("t") : null;

  if (time) player.searchParams.set("time", time);

  player.searchParams.set("parent", "twitch.tv");
  player.searchParams.set("player", "popout");
  player.searchParams.set("muted", String(muted));

  return player.href;
};
