import { describe, expect, test } from "bun:test";
import { twitchChannel, twitchPlayerUrl } from "../src/lib/twitchPlayer.js";

const player = (address: string, muted = false) =>
  twitchPlayerUrl(new URL(address), muted);

const popout = (what: string, muted = false) =>
  `https://player.twitch.tv/?${what}&parent=twitch.tv&player=popout&muted=${muted}`;

describe("twitchPlayerUrl", () => {
  test("opens a channel's player however the link is written", () => {
    for (const address of [
      "https://twitch.tv/somechannel",
      "https://www.twitch.tv/SomeChannel",
      "https://m.twitch.tv/somechannel/",
      "HTTPS://WWW.TWITCH.TV/somechannel?referrer=raid#top",
    ])
      expect(player(address)).toBe(popout("channel=somechannel"));
  });

  test("opens a video's player, from its time", () => {
    expect(player("https://www.twitch.tv/videos/123456789")).toBe(
      popout("video=123456789"),
    );
    expect(player("https://www.twitch.tv/videos/123456789?t=1h2m3s")).toBe(
      popout("video=123456789&time=1h2m3s"),
    );
  });

  test("leaves pages that aren't a channel or video as they are", () => {
    for (const address of [
      "https://www.twitch.tv/",
      "https://www.twitch.tv/directory",
      "https://www.twitch.tv/Directory/following/live",
      "https://www.twitch.tv/settings",
      "https://www.twitch.tv/videos",
      "https://www.twitch.tv/somechannel/videos",
      "https://www.twitch.tv/somechannel/clip/SomeSlug-abc",
      "https://www.twitch.tv/popout/somechannel/chat",
      "https://clips.twitch.tv/SomeSlug-abc",
      "https://dev.twitch.tv/docs",
      "https://example.com/somechannel",
    ])
      expect(player(address)).toBeUndefined();
  });

  test("starts a copy silent", () => {
    expect(player("https://www.twitch.tv/somechannel", true)).toBe(
      popout("channel=somechannel", true),
    );
    expect(player(popout("channel=somechannel"), true)).toBe(
      popout("channel=somechannel", true),
    );
    expect(player(popout("channel=somechannel"))).toBeUndefined();
  });
});

describe("twitchChannel", () => {
  test("names the channel of a site or player link", () => {
    expect(twitchChannel("https://www.twitch.tv/SomeChannel")).toBe(
      "somechannel",
    );
    expect(twitchChannel(popout("channel=somechannel"))).toBe("somechannel");
    expect(
      twitchChannel("https://www.twitch.tv/videos/123456789"),
    ).toBeUndefined();
    expect(twitchChannel("/home/t/somechannel")).toBeUndefined();
  });
});
