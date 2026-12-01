# Compliance

This is the operating policy for the automation stack. It is **not legal
advice**. Fair Housing, advertising, telemarketing, and recording rules vary by
state and by brokerage; the responsible broker and counsel must approve the final
copy and workflow before go-live.

The system is built around one principle: **the model proposes, the gate
disposes.** Every asset passes a deterministic rule engine before an LLM review,
and nothing reaches a platform without a human approval.

---

## 1. Where the rules live

| Control | Code | Enforced at |
|---|---|---|
| Fair Housing blocklist | `studio/lib/compliance.ts` (`RULES`) | produce, edit, approve, API gate |
| Disclosures (brokerage, license, Equal Housing) | `checkDisclosures`, `ensureDisclosures` | produce, edit, listing kit |
| LLM review | `reviewCompliance` in `studio/lib/ai.ts` | produce, listing kit, workflow 28 |
| Approval + audit | `studio/lib/content.ts` (`approve`, `reject`, `updateContent`) | UI + API |
| Quiet hours | `quietHoursOk` in `studio/lib/twilio.ts` | SMS outreach, call queue |
| DNC | `dnc_at` checks in `studio/lib/leads.ts` | outreach, calls, queue |
| Call guardrails | `studio/prompts/call-agent.md`, `studio/lib/vapi.ts` | every AI call |
| Call retry cap | `callQueue` (`< 2` calls per lead) | workflow 10 |
| Cost cap | `studio/lib/costs.ts` | reporting; provider dashboards are the hard limit |

Two gates run on purpose:

1. **Rules first** — exact, testable, no model variance.
2. **LLM second** — only when the rules are clean; catches paraphrase and context
   the blocklist misses.

A flag from either gate blocks approval. There is no “approve anyway” button.

---

## 2. Fair Housing

### Protected classes (federal)

Race, color, religion, sex (including sexual orientation and gender identity per
HUD’s 2021 guidance), disability, familial status, and national origin. Many
states and cities add source of income, age, marital status, veteran status,
immigration status, or arrest record. The rule file is the place to add local
classes.

### What the blocklist catches

The engine flags steering and coded language, including:

- “safe / dangerous neighborhood”, “up-and-coming”, “transitional”, “inner-city”
- “family-friendly”, “great for young couples”, “adults only”, “no kids”
- “walk to church / synagogue / mosque”, “Christian community”
- “exclusive / restricted / integrated neighborhood”
- “good schools” (unverified school claims)
- “no Section 8 / vouchers”
- “master bedroom” (use “primary”)
- “English-speaking”, “no immigrants”
- “handicap accessible” (prefer “step-free access”)
- “gated community” (allowed only as a factual HOA feature)

Each flag returns the exact term, why it is risky, and a rewrite. The UI shows all
three so the agent learns the rule instead of just hitting approve.

### What to write instead

Describe the **property and amenities**, not the people:

| Avoid | Prefer |
|---|---|
| “perfect for a growing family” | “three bedrooms, fenced yard, two blocks from the park” |
| “safe neighborhood” | “tree-lined streets; police/fire station four blocks away” |
| “good schools” | “verify assignments with the district: <link>” |
| “walk to church” | “half a mile to the farmers market and library” |
| “master suite” | “primary suite” |

### Neighborhood content

Neighborhood posts may describe parks, transit, businesses, events, and commute
times. They may not characterize the people who live there, imply who “belongs”,
or rank areas by demographic change. When in doubt, cut the sentence.

### Images and video

- Show the property and public amenities, not people, unless you have a release.
- Do not use imagery that signals race, religion, family status, or disability.
- The Equal Housing mark/notice belongs on every ad and end card.
- AI-generated imagery must not invent a different property, view, or feature.
  Label concept imagery when it is not the actual home.

### Review cadence

The broker should review the blocklist quarterly and after any complaint. New
patterns get a rule **and** a regression test in `studio/tests/compliance.test.ts`.

---

## 3. Advertising disclosures

Every published asset must carry:

1. **Brokerage name** exactly as licensed.
2. **License number** in the form the state requires.
3. **Equal Housing Opportunity** notice (or the approved logo/statement).
4. Team/agent name only as the brokerage permits.
5. No unverified statistics, rankings, awards, or client names.

`ensureDisclosures()` appends missing items at generation time;
`checkDisclosures()` re-checks them at edit and approval time. The listing kit
adds them to the caption, email, flyer, and video end card. If the brokerage
requires a specific logo file or wording, replace the text notice in
`studio/lib/compliance.ts` and `studio/lib/reports.ts`.

### MLS and listing data

- Use only data you are licensed to display. Do not scrape portals or republish
  another broker’s listing without permission.
- Follow MLS rules on “coming soon”, sold data, and IDX attribution.
- Do not state or imply a property is available when it is pending or withdrawn.
- Price changes and open houses must match the MLS record.

### Testimonials and reviews

Use real, permissioned reviews with the reviewer’s name/initials as allowed.
Never invent a review or a “sold above asking” claim. Keep the closing statement
on file.

---

## 4. TCPA, DNC, and texting

### Consent

Every lead row has a `consent_basis`. Acceptable examples:

- inbound form with express written consent to be contacted;
- inbound call or text initiated by the consumer;
- a referral introduction where the consumer asked to be contacted;
- an existing business relationship, where state law allows it.

“Purchased list” is not a consent basis. If the basis is blank or unclear, the
lead can be worked manually but must not enter automated SMS or call sequences.

### Quiet hours

The code allows SMS and calls **8:00am–8:00pm in the client’s timezone**
(`quietHoursOk`). This is a conservative default, not a safe harbor: some states
are stricter, and the called party’s timezone controls. If you operate across
timezones, add a per-lead timezone or narrow the window.

### Do Not Call

- `dnc_at` is set by the UI, by a call outcome, or by the `mark_do_not_call` tool.
- Every outreach and call path checks it before sending.
- Honor verbal and written opt-outs immediately; do not ask for confirmation.
- Scrub against the National DNC Registry and state lists where required.
- Keep an internal DNC list even for inbound leads.

### SMS specifics

- A2P 10DLC brand and campaign must be approved before the first text.
- Include opt-out language (“Reply STOP”) in the first message and periodically.
- Process STOP/HELP keywords automatically at the Twilio layer; the app also
  honors `dnc_at`.
- No more than one automated call attempt per lead per day and two total
  (`callQueue` enforces the total cap).
- Do not text before 8am or after 8pm local; do not text on a Sunday if state law
  restricts it.

### Email

- Use a real physical mailing address in the footer where required (CAN-SPAM).
- Honor unsubscribe requests and suppress them at the provider.
- Do not use misleading subject lines.

---

## 5. AI calling

### Disclosure

The assistant discloses it is an AI in the first sentence
(`studio/prompts/call-agent.md`). Several states require disclosure or consent
for AI-generated voice; keep the disclosure even where it is not yet mandatory.

### Guardrails

The call agent **must not**:

- quote commission or fees;
- negotiate price or terms;
- discuss or form a contract;
- take payment or card numbers;
- make legal, tax, or lending claims;
- invent property details, availability, or statistics;
- continue after a request to stop, or after a request for a human.

It **must** transfer to the agent on a buying signal, a legal/estate issue
(divorce, probate, foreclosure, bankruptcy, lawyer), or any request it cannot
handle. Calls are capped at four minutes with a 30-second silence timeout.

### Recording

Recording is enabled in Vapi. Some states require all-party consent. Configure
the assistant’s greeting to state that the call may be recorded where required,
and confirm the rule for every state you dial. Store recordings/transcripts only
as long as the brokerage’s retention policy allows.

### Human closes

The AI qualifies and books. A licensed human handles pricing, contracts,
negotiation, and signatures. Do not let the agent imply otherwise in copy or on
a call.

---

## 6. Data protection

- Collect the minimum: name, contact, consent basis, intent notes.
- Do not store SSNs, financial account numbers, or government IDs.
- Restrict Studio access by role (`owner`, `client`, `viewer`) and client_id.
- Keep `.env`, `studio/.env.local`, and `backups/` out of git.
- Encrypt backups at rest and limit who can restore them.
- Retention: define a period with the broker (commonly 2–7 years for transaction
  records, shorter for marketing leads). Delete or anonymize marketing data when
  the purpose ends.
- On a deletion request: remove/anonymize the lead and related events, calls,
  appointments, conversations; record the request and the action taken.

---

## 7. Audit trail

The database is the record of what happened:

| Table | What it proves |
|---|---|
| `approvals` | who approved/rejected/edited, when, and the note |
| `content_items.compliance_jsonb` | the gate result, flags, source, timestamp |
| `lead_events` | capture, SMS/email sent, call started/completed, DNC, booking |
| `calls` | provider id, direction, duration, outcome, summary, cost |
| `appointments` | slot, status, notes |
| `cost_ledger` | pipeline, provider, units, cost |

Do not delete these rows to “clean up”. If a record is wrong, append a correction
or a note. Export the relevant rows before any migration or deletion.

---

## 8. Incident response

1. **Stop the harm** — pause the workflow, revoke the platform token, or mark the
   lead DNC.
2. **Preserve evidence** — export the content item, approval rows, call record,
   and logs. Do not edit the caption in place.
3. **Notify** — broker and counsel within the period the brokerage requires. If
   a platform post is involved, remove it natively as well.
4. **Correct** — add a rule/test, retrain the prompt, or change the workflow.
5. **Verify** — confirm the fix with a test in mock mode, then a controlled live
   test.
6. **Record** — date, people affected, root cause, fix, owner.

---

## 9. What this system will not do

- Publish without a human approval.
- Bypass a Fair Housing flag.
- Call or text a lead with no consent basis or an active DNC flag.
- Quote commission, negotiate, or sign.
- Guarantee a sale, price, or timeline.
- Replace the broker’s review of advertising or the agent’s judgment on a call.

If a request requires any of those, the answer is no — and the reason is this
document, not a model.

---

## 10. Pre-launch attestation

- [ ] Broker has approved the disclosure format and the blocklist.
- [ ] State/local protected classes added where applicable.
- [ ] A2P 10DLC approved; STOP/HELP tested.
- [ ] DNC scrub process documented.
- [ ] Recording consent configured for every state dialed.
- [ ] AI disclosure heard on a test call.
- [ ] Retention and deletion policy signed off.
- [ ] One real cycle reviewed end-to-end by the agent and broker.
