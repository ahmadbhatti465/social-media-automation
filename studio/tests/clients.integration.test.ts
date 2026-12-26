/** One person, many workspaces. Needs GOAL_IT=1 + Postgres as the `app` role. */
import assert from "node:assert/strict";
import test from "node:test";

import { byNeed, problemsOf, type ClientFacts, type ClientRow } from "../lib/clients";
import { localPath, workspaceLink } from "../lib/team";

const RUN = process.env.GOAL_IT === "1";
delete process.env.REDIS_URL;
process.env.MOCK_MODE = "true";
process.env.QUEUE_DISABLED = "true";
process.env.APP_URL = "https://app.example.com";

const quiet: ClientFacts = { timezone: "UTC", country: "US", currency: "USD", content_language: "en", cap: 25, to_send: 0, with_client: 0, changes: 0, sent_at: null, next_post: "2027-01-05T10:00:00Z", failed: 0, broken: [], channels: 1, working: 0, leads: 0, cost: 1, halted: false, open_goal: null };

test("problems: only real ones, worst first", () => {
  const p = (f: Partial<ClientFacts>, days = 0, status = "active") => problemsOf({ status }, { ...quiet, ...f }, days).map((x) => x.text);
  assert.deepEqual(p({}), []);
  assert.deepEqual(p({ with_client: 3 }, 3), []);
  assert.deepEqual(p({ with_client: 3 }, 4), ["No answer for 4 days"]);
  assert.deepEqual(p({ failed: 1, to_send: 2, broken: ["x"] }), ["1 post failed", "Reconnect x", "2 posts to check and send"]);
  assert.deepEqual(p({ next_post: null }), ["Nothing planned"]);
  assert.deepEqual(p({ next_post: null, working: 1 }), []);
  assert.equal(p({ cost: 25 }).length, 1);
  assert.match(p({ cost: 20 })[0], /Close to the AI limit/);
  assert.deepEqual(p({ cap: 0, cost: 90 }), []);
  assert.deepEqual(p({}, 0, "paused"), ["Workspace is suspended"]);
  const row = (name: string, f: Partial<ClientFacts>) => ({ name, problems: problemsOf({ status: "active" }, { ...quiet, ...f }, 0) }) as ClientRow;
  assert.deepEqual([row("b", {}), row("c", { to_send: 1, channels: 0 }), row("a", {}), row("d", { failed: 1 })].sort(byNeed).map((r) => r.name), ["d", "c", "a", "b"]);
});

test("links stay inside the app", () => {
  for (const bad of ["https://evil.test", "//evil.test", "/\\evil.test", "/\t/evil.test", "javascript:alert(1)", "", "evil"]) assert.equal(localPath(bad), "/", bad);
  assert.equal(localPath("/leads/1?a=b#c"), "/leads/1?a=b#c");
  assert.equal(workspaceLink("abc", "/results?month=2027-01"), "https://app.example.com/api/workspace?to=abc&next=%2Fresults%3Fmonth%3D2027-01");
});

test("one person, many workspaces (DB)", { skip: !RUN }, async (t) => {
  const { pool, one } = await import("../lib/db");
  const { tMany, tOne, tSql } = await import("../lib/tenant");
  const { inWorkspace, isWorkspaceVerified, signUp, workspaceValue } = await import("../lib/auth");
  const M = await import("../lib/members");
  const { addClient, roleIn, workspacesOf } = await import("../lib/workspaces");
  const { clientsOverview } = await import("../lib/clients");
  const { reportRecipients } = await import("../lib/reports");
  const { teamEmails } = await import("../lib/team");
  const { getBillingState } = await import("../lib/billing/entitlements");
  const { deleteWorkspace } = await import("../lib/privacy");
  const { advanceGoal } = await import("../lib/goals/orchestrator");
  const tag = Date.now().toString(36), US = { country: "US", industry: "general" };
  const mail = (n: string) => `${n}-${tag}@client.test`;
  const made: string[] = [];
  t.after(() => pool.query(`DELETE FROM clients WHERE id = ANY($1)`, [made]));
  const make = async (n: string) => {
    const r = await signUp({ name: `${n} Person`, email: mail(n), password: "Passw0rdAAA", confirm: "Passw0rdAAA", company: `${n} ${tag}`, profile: US });
    assert.ok(r.ok);
    made.push(r.user.client_id!);
    return r.user;
  };
  const agency = await make("agency"), other = await make("other");
  const op = { id: agency.id, email: agency.email, level: "admin" as const };
  const add = async (name: string, email = "") => { const r = await addClient(op, { name: `${name} ${tag}`, email, capUsd: 25, profile: US }); made.push(r.id); return r; };
  const token = (link: string) => link.split("/").at(-1)!;

  const cafe = await add("Cafe", mail("cafe"));
  await t.test("a new client: the team works in it, the client owns it, no credit limit", async () => {
    assert.equal(await roleIn(agency.id, cafe.id), "admin");
    assert.equal((await getBillingState(cafe.id)).plan.code, "managed");
    assert.equal((await getBillingState(cafe.id)).access.canRun, true);
    assert.deepEqual(await reportRecipients(cafe.id), [mail("agency")], "nobody else yet, so the team");
    const r = await M.acceptInvite(token(cafe.link), "Cafe Owner", "Passw0rdBBB");
    assert.ok(r.ok);
    assert.equal(await roleIn(r.userId, cafe.id), "owner");
    assert.deepEqual(await reportRecipients(cafe.id), [mail("cafe")], "reports are the client's");
    assert.deepEqual(await teamEmails(cafe.id), [mail("agency")], "work is the team's");
    await assert.rejects(M.createInvite({ clientId: cafe.id, actorId: agency.id, actorRole: "admin", email: mail("x"), role: "owner", appUrl: "", clientName: "" }), /already has an owner/);
    await assert.rejects(M.createInvite({ clientId: other.client_id!, actorId: other.id, actorRole: "owner", email: mail("x"), role: "owner", appUrl: "", clientName: "" }), /already has an owner/);
    assert.equal(await isWorkspaceVerified(cafe.id), true);
  });

  await t.test("pressing Add twice makes one", async () => {
    const two = await Promise.allSettled([add("Twice"), add("Twice")]);
    assert.equal(two.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal((await workspacesOf(agency.id)).filter((w) => w.name === `Twice ${tag}`).length, 1);
    await assert.rejects(add("Self", mail("agency")), /your own address/);
  });

  await t.test("the choice is checked every time; an edited one gives nothing", async () => {
    const good = workspaceValue(agency.id, cafe.id);
    const seen = await inWorkspace(agency, good);
    assert.deepEqual([seen.client_id, seen.role], [cafe.id, "admin"]);
    const same = async (c: string | undefined, why: string) => assert.equal((await inWorkspace(agency, c)).client_id, agency.client_id, why);
    await same(undefined, "none");
    await same("", "empty");
    await same("nonsense", "nonsense");
    await same(good.replace(cafe.id, other.client_id!), "another workspace with an old signature");
    await same(workspaceValue(agency.id, other.client_id!), "correctly signed, but not a member");
    await same(workspaceValue(other.id, cafe.id), "somebody else's");
    assert.equal((await inWorkspace(other, good)).client_id, other.client_id);
  });

  await t.test("joining with a login that exists", async () => {
    const { link } = await M.createInvite({ clientId: cafe.id, actorId: agency.id, actorRole: "admin", email: mail("OTHER").toUpperCase(), role: "editor", appUrl: "https://app.example.com", clientName: "Cafe" });
    assert.equal((await M.previewInvite(token(link)))?.hasLogin, true);
    assert.equal((await M.acceptInvite(token(link), "Imposter", "Passw0rdCCC")).ok, false, "cannot make a second login or reset the password");
    assert.equal((await M.joinWithInvite(token(link), agency.id)).ok, false, "only the person invited");
    assert.equal((await M.joinWithInvite(token(link), other.id)).ok, true);
    assert.equal((await M.joinWithInvite(token(link), other.id)).ok, false, "once");
    assert.equal(await roleIn(other.id, cafe.id), "editor");
    assert.equal(await roleIn(other.id, other.client_id!), "owner", "their own is untouched");
    assert.equal((await workspacesOf(other.id)).length, 2);
  });

  await t.test("the Clients page shows only their own, with true numbers", async () => {
    await tSql(cafe.id, `INSERT INTO leads (client_id) VALUES ($1)`, [cafe.id]);
    const g = (await tOne<{ id: string }>(cafe.id, `INSERT INTO campaign_goals (client_id, objective, platforms, status, ends_at) VALUES ($1,'x','{x}','AWAITING_APPROVAL', now()+interval '7 days') RETURNING id`, [cafe.id]))!.id;
    const post = (key: string, extra = "") => tSql(cafe.id, `INSERT INTO campaign_posts (client_id, goal_id, platform, body, scheduled_at, idempotency_key) VALUES ($1,$2,'x','hello', now()+interval '1 day', $3) ${extra}`, [cafe.id, g, `${tag}-${key}`]);
    await post("1"); await post("2");
    let r = (await clientsOverview(agency.id)).find((x) => x.id === cafe.id)!;
    assert.deepEqual([r.facts.to_send, r.facts.with_client, r.facts.leads], [2, 0, 1]);
    assert.equal(r.problems.find((p) => /to check/.test(p.text))!.href, `/command-center/${g}`);
    await tSql(cafe.id, `INSERT INTO approval_links (client_id, goal_id, sent_at, expires_at) VALUES ($1,$2, now()-interval '5 days', now()+interval '9 days')`, [cafe.id, g]);
    r = (await clientsOverview(agency.id)).find((x) => x.id === cafe.id)!;
    assert.deepEqual([r.facts.to_send, r.facts.with_client, r.waitingDays], [0, 2, 5]);
    assert.ok(r.problems.some((p) => p.text === "No answer for 5 days"));
    const names = (await clientsOverview(other.id)).map((x) => x.name).sort();
    assert.deepEqual(names, [`Cafe ${tag}`, `other ${tag}`]);
  });

  await t.test("the monthly AI limit pauses writing, and says so once", async () => {
    await tSql(cafe.id, `INSERT INTO cost_ledger (client_id, pipeline, cost_usd) VALUES ($1,'test',30)`, [cafe.id]);
    const g = (await tOne<{ id: string }>(cafe.id, `INSERT INTO campaign_goals (client_id, objective, platforms, ends_at) VALUES ($1,'y','{x}', now()+interval '7 days') RETURNING id`, [cafe.id]))!.id;
    assert.equal((await advanceGoal(cafe.id, g)).kind, "monitor");
    await advanceGoal(cafe.id, g);
    assert.equal((await tMany(cafe.id, `SELECT 1 FROM agent_steps WHERE goal_id=$1 AND message LIKE 'Paused: this month%'`, [g])).length, 1);
    assert.equal((await tOne<{ status: string }>(cafe.id, `SELECT status FROM campaign_goals WHERE id=$1`, [g]))!.status, "QUEUED");
  });

  await t.test("removing somebody from one client keeps their login and their others", async () => {
    await M.removeMember(cafe.id, { id: agency.id, role: "admin" }, other.id);
    assert.equal((await inWorkspace(other, workspaceValue(other.id, cafe.id))).client_id, other.client_id, "out on the next click");
    assert.equal(await roleIn(other.id, other.client_id!), "owner");
    // Now somebody whose login lives in the workspace they are removed from.
    const { link } = await M.createInvite({ clientId: cafe.id, actorId: agency.id, actorRole: "admin", email: mail("helper"), role: "editor", appUrl: "https://app.example.com", clientName: "Cafe" });
    const h = await M.acceptInvite(token(link), "Helper Person", "Passw0rdDDD");
    assert.ok(h.ok);
    const second = await add("Second");
    const l2 = await M.createInvite({ clientId: second.id, actorId: agency.id, actorRole: "admin", email: mail("helper"), role: "viewer", appUrl: "https://app.example.com", clientName: "Second" });
    assert.ok((await M.joinWithInvite(token(l2.link), h.userId)).ok);
    await M.removeMember(cafe.id, { id: agency.id, role: "admin" }, h.userId);
    assert.deepEqual(await one(`SELECT client_id, role FROM users WHERE id=$1`, [h.userId]), { client_id: second.id, role: "viewer" });
    await M.removeMember(second.id, { id: agency.id, role: "admin" }, h.userId);
    assert.equal(await one(`SELECT 1 FROM users WHERE id=$1`, [h.userId]), null, "with no workspace left the login goes, as before");
  });

  await t.test("deleting a workspace does not delete people who also work elsewhere", async () => {
    await deleteWorkspace(agency.client_id!, agency.id, `agency ${tag}`);
    const u = await one<{ client_id: string; role: string }>(`SELECT client_id, role FROM users WHERE id=$1`, [agency.id]);
    assert.equal(u?.client_id, cafe.id);
    assert.equal(u?.role, "admin");
    assert.equal(await roleIn(agency.id, cafe.id), "admin");
  });
});
