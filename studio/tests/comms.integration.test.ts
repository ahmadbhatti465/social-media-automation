import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

process.env.MOCK_MODE = "true";
process.env.QUEUE_DISABLED = "true";
const skip = process.env.GOAL_IT !== "1";

test("contact rules in the database: own numbers, lasting opt-outs, unsubscribe", { skip }, async (t) => {
  const { signUp } = await import("../lib/auth"), { pool, one } = await import("../lib/db"), { tMany, tOne, tSql } = await import("../lib/tenant");
  const { connectPhone, disconnectPhone, phoneAccount } = await import("../lib/comms/accounts");
  const { mayContact, recordConsent } = await import("../lib/comms/gate");
  const { emailContact, unsubscribeToken } = await import("../lib/comms/email");
  const { handleToolCalls, ingestLead, outreach, startCall } = await import("../lib/leads");
  const { getLead } = await import("../lib/queries");
  const { deleteWorkspace, exportWorkspace } = await import("../lib/privacy");
  const smsHook = (await import("../app/api/v1/sms/webhook/route")).POST;
  const stopLink = (await import("../app/api/unsubscribe/route")).POST;
  t.after(() => pool.end());

  const tag = Date.now().toString(36), digits = String(Date.now()).slice(-6);
  const join = async (n: string) => {
    const r: any = await signUp({ name: n, email: `${n}-${tag}@x.test`, password: "Passw0rdCOM", confirm: "Passw0rdCOM", company: `${n} ${tag}`, profile: { country: "US", industry: "general", timezone: "America/Chicago" } });
    assert.ok(r.ok);
    return { user: r.user.id as string, client: (await one<any>(`SELECT * FROM clients WHERE id=$1`, [r.user.client_id]))! };
  };
  const a = await join("coma"), b = await join("comb");
  const numberA = `+1312${2}${digits}`, numberB = `+1312${3}${digits}`, person = `+1512${4}${digits}`;
  const setup = (number: string) => ({ accountSid: "AC" + "0".repeat(32), authToken: `token-for-${number}`, number, handoff: "" });
  const lead = async (w: typeof a) => (await ingestLead(w.client, { contact_name: "Pat", phone: person, email: `pat-${tag}@x.test`, source: "import" })).lead;
  const open = new Date("2027-06-15T17:00:00Z");
  const WORDING = "I agree to receive automated calls and texts from this business.";

  await t.test("a number belongs to one workspace and its token is stored encrypted", async () => {
    await connectPhone(a.client, a.user, setup(numberA));
    await connectPhone(b.client, b.user, setup(numberB));
    await assert.rejects(connectPhone(b.client, b.user, setup(numberA)), /already connected/);
    assert.equal((await phoneAccount(a.client.id))!.authToken, `token-for-${numberA}`);
    const raw = (await tOne<{ auth_token_enc: string }>(a.client.id, `SELECT auth_token_enc FROM phone_accounts WHERE client_id=$1`, [a.client.id]))!;
    assert.ok(!raw.auth_token_enc.includes("token-for"));
    assert.equal(await tOne(b.client.id, `SELECT 1 FROM phone_accounts WHERE client_id=$1`, [a.client.id]), null, "invisible to the other workspace");
  });

  await t.test("a free-text note is not consent; a record is, and it cannot be edited", async () => {
    const l = await lead(a);
    await tSql(a.client.id, `UPDATE leads SET consent_basis='yes' WHERE id=$1`, [l.id]);
    await assert.rejects(startCall(a.client, l, open), /No written consent/);
    await assert.rejects(outreach(a.client, l, "sms"), /No written consent/);
    await assert.rejects(recordConsent(a.client.id, l.id, { channels: ["call"], wording: "ok" }, "t"), /words/);
    await assert.rejects(recordConsent(b.client.id, l.id, { channels: ["call"], wording: WORDING }, "t"), /not found/);
    await recordConsent(a.client.id, l.id, { channels: ["call", "sms"], ai_calls: true, wording: WORDING, source: "form" }, "t");
    assert.ok((await startCall(a.client, l, open)).callId);
    await assert.rejects(tSql(a.client.id, `UPDATE contact_consents SET wording='x' WHERE client_id=$1`, [a.client.id]), /permission denied/);
  });

  await t.test("STOP counts for the workspace whose number got it, and must be signed by its token", async () => {
    const [la, lb] = [await lead(a), await lead(b)];
    process.env.MOCK_MODE = "false"; // so the signature is checked
    const post = (to: string, token: string, body = "Stop") => {
      const p: Record<string, string> = { Body: body, From: person, To: to };
      const url = `${(process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "")}/api/v1/sms/webhook`;
      const sig = crypto.createHmac("sha1", token).update(url + Object.keys(p).sort().map((k) => k + p[k]).join("")).digest("base64");
      return smsHook(new Request("http://inside/api/v1/sms/webhook", { method: "POST", headers: { "x-twilio-signature": sig }, body: new URLSearchParams(p) }));
    };
    try {
      assert.equal((await post(numberA, "wrong token")).status, 403);
      assert.equal((await post(numberA, `token-for-${numberB}`)).status, 403, "another customer cannot forge it");
      assert.equal((await post("+13125550000", "x")).status, 403);
      assert.equal((await post(numberA, `token-for-${numberA}`, "thanks!")).status, 200);
      assert.equal((await getLead(la.id, a.client.id))!.dnc_at, null);
      assert.equal((await post(numberA, `token-for-${numberA}`)).status, 200);
    } finally { process.env.MOCK_MODE = "true"; }
    assert.ok((await getLead(la.id, a.client.id))!.dnc_at);
    assert.equal((await getLead(lb.id, b.client.id))!.dnc_at, null, "the other business is not affected");
  });

  await t.test("deleting and importing someone again does not undo their stop", async () => {
    await tSql(a.client.id, `DELETE FROM leads WHERE client_id=$1`, [a.client.id]);
    const again = await lead(a);
    await recordConsent(a.client.id, again.id, { channels: ["call", "sms"], ai_calls: true, wording: WORDING }, "t");
    assert.deepEqual(await mayContact(a.client, again, "call", { now: open }), { ok: false, reason: "This person asked not to be contacted." });
  });

  await t.test("the AI cannot text someone mid-call against the rules", async () => {
    const l = await lead(a); // opted out above
    const r: any = await handleToolCalls({ message: { type: "tool-calls", call: { metadata: { lead_id: l.id, client_id: a.client.id } }, toolCallList: [{ id: "1", function: { name: "send_sms_summary", arguments: { message: "hi" } } }] } });
    assert.match(r.results[0].result, /No text sent/);
  });

  await t.test("outreach email needs an address and stops after one-click unsubscribe", async () => {
    const l = await lead(b);
    await assert.rejects(outreach(b.client, l, "email"), /business address/);
    b.client.postal_address = "1 Main St\nAustin TX 78701";
    await outreach(b.client, l, "email");
    const url = `http://x.test/api/unsubscribe?t=${encodeURIComponent(unsubscribeToken(b.client.id, l.email))}`;
    assert.equal((await stopLink(new Request(url + "x", { method: "POST" }))).status, 400, "a changed link does nothing");
    assert.equal((await stopLink(new Request(url, { method: "POST" }))).status, 200);
    await assert.rejects(outreach(b.client, l, "email"), /asked not to be contacted/);
    await assert.rejects(emailContact(b.client, l.email.toUpperCase(), "Hi", "Hi"), /unsubscribed/);
  });

  await t.test("export holds the records and no token; delete and disconnect remove them", async () => {
    const x: any = await exportWorkspace(a.client.id);
    assert.ok(x.contact_consents.length && x.contact_opt_outs.length && x.phone_accounts.length);
    assert.ok(!JSON.stringify(x).includes("auth_token_enc"));
    await disconnectPhone(b.client.id, b.user);
    assert.equal(await phoneAccount(b.client.id), null);
    await deleteWorkspace(a.client.id, a.user, a.client.name);
    assert.equal((await tMany(a.client.id, `SELECT 1 FROM contact_consents`)).length, 0);
  });
});
