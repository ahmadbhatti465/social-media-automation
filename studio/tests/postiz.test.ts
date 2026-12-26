import assert from "node:assert/strict";
import test from "node:test";

import { fakePostiz } from "./fake-postiz";

delete process.env.REDIS_URL;
process.env.MOCK_MODE = "false";
process.env.POSTIZ_API_KEY = "pk-test";
process.env.PLATFORM_LIMITS_JSON = JSON.stringify({ postiz: { capacity: 1000, refillPerSec: 1000 } });

test("Postiz: requests follow its documentation, and a post is never sent twice", async (t) => {
  const fake = await fakePostiz([
    { id: "c-x", identifier: "x", name: "Acme X", profile: "acme" }, { id: "c-li", identifier: "linkedin-page", name: "Acme", profile: "acme-page" },
    { id: "c-ig", identifier: "instagram", name: "Acme IG", profile: "acme.ig", reconnectSuggested: true }, { id: "c-tt", identifier: "tiktok", name: "Acme TT", profile: "acmett" },
  ]);
  t.after(() => fake.close());
  process.env.POSTIZ_API_URL = fake.url;
  const { createPost, listChannels, accountPlatform, platformOf, readAnalytics, postNumbers } = await import("../lib/postiz");
  const { resetBuckets } = await import("../lib/platforms/bucket");
  const { RateLimitedError } = await import("../lib/agents/retry");
  const x = { integrationId: "c-x", provider: "x", platform: "x", content: "Hello", mediaUrls: [] as string[] };
  const pic = "https://app.example.com/api/media/a.png";

  await t.test("text, and pictures that are uploaded once", async () => {
    assert.deepEqual(await createPost([x], new Date()), { ids: ["pz-1"], mode: "live" });
    assert.equal(fake.posts[0].type, "now");
    const r = await createPost([
      { ...x, mediaUrls: [pic] }, { integrationId: "c-li", provider: "linkedin-page", platform: "linkedin", content: "Hi", mediaUrls: [pic] },
      { integrationId: "c-ig", provider: "instagram", platform: "instagram", content: "Hi", mediaUrls: [pic] },
    ], new Date(Date.now() + 36e5));
    assert.deepEqual(r.ids, ["pz-2", "pz-3", "pz-4"]);
    assert.equal(fake.uploads.length, 1);
    assert.equal(fake.posts[1].type, "schedule");
    assert.equal(fake.posts[3].image[0].id, "m1");
  });

  await t.test("refused before anything is sent: no picture for Instagram, kinds we do not support", async () => {
    const n = fake.log.length;
    await assert.rejects(createPost([{ integrationId: "c-ig", provider: "instagram", platform: "instagram", content: "Hi", mediaUrls: [] }], new Date()), /need an image/);
    await assert.rejects(createPost([{ integrationId: "c-tt", provider: "tiktok", platform: "tiktok", content: "Hi", mediaUrls: [] }], new Date()), /not supported yet/);
    assert.equal(fake.log.length, n);
  });

  await t.test("connection lost: found when it landed, may be tried again when it surely did not", async () => {
    const before = fake.posts.length;
    fake.dropAfterPost = true;
    // Its own channel, because the look-up goes by channel and minute.
    const li = { integrationId: "c-li", provider: "linkedin-page", platform: "linkedin", content: "Lost answer", mediaUrls: [] };
    assert.deepEqual((await createPost([li], new Date())).ids, [`pz-${before + 1}`]);
    assert.equal(fake.posts.length, before + 1);
    for (const p of fake.posts) p.date = "2020-01-01T00:00:00.000Z";
    fake.dropBeforePost = true;
    await assert.rejects(createPost([li], new Date()), (e: any) => e.retryable === true);
    assert.equal(fake.posts.length, before + 1);
  });

  await t.test("the hourly limit asks to wait, and a wrong key is explained", async () => {
    fake.limited = 1;
    await assert.rejects(createPost([x], new Date()), (e: any) => e instanceof RateLimitedError && e.retryAfterMs === 2000);
    resetBuckets();
    process.env.POSTIZ_API_KEY = "wrong";
    await assert.rejects(listChannels(), /refused the API key/);
    process.env.POSTIZ_API_KEY = "pk-test";
  });

  await t.test("channels are named the way campaigns and settings name them", async () => {
    const c = await listChannels();
    assert.deepEqual(c.map((k) => k.platform), ["x", "linkedin", "instagram", null]);
    assert.match(c[2].problem, /connected again/);
    assert.equal(accountPlatform("meta"), "facebook");
    assert.equal(platformOf("facebook"), "facebook");
  });

  await t.test("numbers: likes and comments add up, views and impressions do not", async () => {
    const day = (...n: (number | string)[]) => n.map((total) => ({ total, date: "2026-12-01" }));
    assert.deepEqual(readAnalytics([
      { label: "Impressions", data: day(10, "120") }, { label: "Views", data: day(90) }, { label: "Likes", data: day(3, 7) }, { label: "Comments", data: day(2) },
      { label: "Reach", data: day(80) }, { label: "Clicks", data: day(1, 2), aggregation: "sum" }, { label: "Something new", data: day(999) },
    ]), { impressions: 120, reach: 80, clicks: 3, engagements: 9 });
    assert.equal(await postNumbers("pz-1"), null, "no numbers yet is not zero");
  });
});
