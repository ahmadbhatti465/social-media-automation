# Real Estate AI Automation System — Build Plan

**Version:** 1.0
**Date:** 2026-12-01
**Status:** Ready to build (5 inputs outstanding — see §17)

---

## 1. What we're building

A self-hosted automation platform for a real estate agent. It runs inside Docker, orchestrates everything through **n8n**, and does three things:

1. **Captures every inbound lead instantly** — SMS + AI phone call within 60 seconds, 24/7, then books the appointment.
2. **Markets every listing automatically** — turns an address and a set of photos into a vertical video, carousel, captions, flyers and an email blast in about four minutes.
3. **Creates new demand** — home-value magnet, FSBO/expired sourcing, and reactivation of her existing database.

Everything the client sees lives in one **Studio** dashboard: approval queue, calendar, leads, calls, and ROI reporting. Nothing publishes to her audience without a human approving it.

---

## 2. Decisions locked

| Area | Decision |
|---|---|
| Tenancy | One client now, **multi-tenant schema from day one** so agent #2 is a config change |
| Approval UI | **Custom Next.js dashboard** in the stack |
| Publishing | **Postiz** (self-hosted; Cloud $39/mo as a faster start — see §11) |
| Voice | **Vapi** + Twilio local number |
| Call autonomy | **Qualify + book the meeting. Human closes.** No pricing, no contracts, no payments |
| Video | **Template + b-roll + burned-in captions** (not AI avatars, not generative) |
| Hosting | **VPS with Docker + domain**, HTTPS via Caddy |
| Platforms | All major ones, but **phased**: IG + FB + TikTok + YouTube first |
| Users | **Both you and the client** log in; she can approve or override |
| Call launch | **Supervised pilot** — first ~50 calls recorded and reviewed before widening |

---

## 3. Why real estate is different

Design decisions follow from four facts:

- **One deal is worth $5k–$20k in commission.** Cost sensitivity is low; *speed* and *quality* are everything.
- **Response time decides the deal.** Most buyers and sellers choose the first agent who replies. A 4-hour callback loses to a 60-second one.
- **Fair Housing law applies to every word of marketing.** "Family-friendly," "safe neighborhood," and "great for young couples" are violations. Most AI content tools generate exactly these.
- **Clear Cooperation.** A listing entered publicly must be in the MLS within one business day — automation must never post a "coming soon" first.

---

## 4. The three money engines

| Engine | What it produces | Why she pays |
|---|---|---|
| **Capture existing demand** | Every lead contacted in <60s, 24/7; every missed call texted back | 78% of buyers/sellers choose the first responder |
| **Make listings sell** | Listing launch kit — video, carousel, flyer, email, GBP post | Wins listings; saves 3–5 hours per listing |
| **Create new demand** | FSBO/expired leads, home-value page, database reactivation | Turns 1,000 old contacts into 1–3 extra listings |

**Build order follows money, not tech convenience.** Speed-to-lead ships first because it monetizes traffic she already pays for.

---

## 5. Modules

### M1 — Speed-to-Lead  *(highest ROI, ships week 1)*
- Triggers: Zillow/Realtor.com emails, FB/IG lead ads, website forms, home-value page, missed calls, DMs.
- Timeline: SMS in <60s → AI call in 3 min if no reply → qualify → book on Cal.com → CRM → notify agent.
- Missed-call text-back in 5 seconds.
- Inbound AI receptionist for calls she can't answer — **the safest and most valuable calling mode**.

### M2 — Listing Launch Kit
Enter an address (or MLS feed drop) → produced in ~4 minutes:
- 30s vertical video, 3 hooks for Reel/TikTok/Shorts
- 5-slide carousel, single image post, story frames
- Open house flyer PDF, email blast, Google Business Profile post
- Marketplace + Craigslist copy
- All queued for **one-click batch approval**

### M3 — Always-On Content
Weekly: 4–5 feed posts, 3 reels, daily stories.
Pillars: market stats · neighborhood spotlight · buyer education · seller education · just-sold proof · personal brand · FAQ/objections · community.
**No invented statistics.** Market numbers come from a 5-field monthly intake form (or MLS feed).

### M4 — Seller Lead Engine
- **Home valuation page** (`/home-value`) → instant range → triggers M1.
- **FSBO + expired listings** sourced daily, skip-traced, DNC-scrubbed.
- **Farm area campaigns** — monthly marketing + matching video for her target neighborhoods.

### M5 — Database Reactivation & Nurture
- Personalized SMS/email to past clients and sphere with equity updates.
- Life-event triggers: home anniversary, equity milestone, rate movement.
- Post-closing review request sequence → Google Business Profile.
- Hard opt-out handling on every message.

### M6 — ROI Reporting
Weekly digest: leads by source, median speed-to-contact, appointments, listings launched, reach, reviews, hours saved, cost per appointment.

---

## 6. Architecture

### 6.1 Stack

| Service | Image | Purpose |
|---|---|---|
| `caddy` | `caddy:2` | TLS for `studio.` and `n8n.` subdomains |
| `postgres` | `postgres:16` | n8n state + `app` schema |
| `redis` | `redis:7-alpine` | n8n queue + rate limiting |
| `n8n` | `n8nio/n8n` | Orchestrator, `EXECUTIONS_MODE=queue` |
| `n8n-worker` | `n8nio/n8n` | 2 replicas for renders and long jobs |
| `minio` | `minio/minio` | Media, recordings, transcripts |
| `studio` | local build | Next.js approval + CRM app |
| `postiz` | self-hosted | Social publishing (see §11 on the Temporal stack) |

### 6.2 Repository layout

```
social-automation/
├── docker-compose.yml
├── .env.example
├── infra/
│   ├── caddy/Caddyfile
│   └── postgres/init.sql
├── n8n/
│   └── workflows/            # exported JSON, versioned
├── studio/
│   ├── app/                  # (dashboard) routes
│   ├── db/schema.sql
│   └── lib/{postiz,vapi,storage}.ts
├── prompts/
│   ├── brand-voice.md
│   ├── content-ideas.md
│   ├── listing-copy.md
│   ├── hashtags.md
│   ├── fair-housing-review.md
│   ├── lead-score.md
│   └── call-agent.md
├── scripts/{bootstrap.ps1,backup.ps1}
└── docs/{runbook.md,compliance.md}
```

### 6.3 Data model (`app` schema)

```
clients             id, name, timezone, brand_json, icp_json, offer, price_range, brokerage
users               id, email, role (owner|client|viewer), client_id
social_accounts     client_id, platform, handle, postiz_integration_id, status

properties          mls_id, address, price, beds, baths, sqft, lot, year_built, photos[]
listings            property_id, list_date, status, price_changes, open_houses
listing_kits        listing_id, video_urls[], carousel_url, flyer_url, email_html

content_items       type, status, hook, caption, bio_line, hashtags_jsonb,
                    platform_targets[], media_id, scheduled_at, postiz_post_id,
                    feedback, metrics_jsonb, compliance_jsonb
media_assets        kind, storage_key, provider, unit_cost, meta_jsonb
approvals           content_id, actor, decision, note, decided_at

leads               source, business_name, contact_name, email, phone, website, city,
                    score, score_reasons_jsonb, status, owner, consent_basis, dnc_at
lead_events         lead_id, type, payload_jsonb, at
conversations       lead_id, channel, messages_jsonb
appointments        lead_id, type, slot_at, calendar_event_id, status
calls               lead_id, provider_call_id, direction, duration_s, outcome,
                    recording_key, transcript_key, summary, cost_usd
database_contacts   name, phone, email, last_transaction, consent_basis, opt_out_at
lead_magnets        type, page_slug, views, conversions
farm_areas          name, zips[], polygon
reviews             platform, requested_at, posted_at, rating
cost_ledger         pipeline, provider, units, cost_usd
```

**Status machines**
```
content_items: idea → draft → pending_approval → approved → scheduled → published
                                        └→ rejected → draft
leads:         new → enriched → qualified → contacted → replied → booked → won/lost/dnc
appointments:  proposed → booked → confirmed → showed|no_show → held
```

### 6.4 Workflow inventory

| # | Workflow | Trigger |
|---|---|---|
| 01 | Content: ideate | Mon cron → 10 ideas/pillar |
| 02 | Content: produce image | Idea → hook → caption → image → MinIO |
| 03 | Content: produce video | Idea → script → TTS → b-roll → render → captions |
| 04 | Approval dispatch | Studio webhook → approve/reject |
| 05 | Publish sync | Postiz webhook → published + permalink |
| 06 | Analytics pull | Daily |
| 07 | Leads: source (FSBO/expired) | Daily |
| 08 | Leads: enrich + score | On insert |
| 09 | Leads: email sequence | 3-touch, stops on reply |
| 10 | Calls: queue builder | Qualified + phone → DNC → quiet hours |
| 11 | Calls: post-call processing | Vapi end-of-call webhook |
| 12 | Calls: booking sync | Cal.com webhook |
| 13 | Ops: error handler | Error trigger |
| 14 | Ops: weekly report | Mon 08:00 |
| 15 | Ops: cost reconciliation | Daily |
| 20 | Speed-to-lead router | Any inbound lead |
| 21 | Missed-call text-back | Twilio |
| 22 | Inbound AI receptionist | Inbound call |
| 23 | Listing intake → launch kit | Manual form or MLS |
| 24 | Market stats → weekly video | Monthly intake |
| 25 | FSBO/expired → skip trace → queue | Daily |
| 26 | Database reactivation | Campaign schedule |
| 27 | Review request sequence | Post-closing |
| 28 | **Fair Housing + ad-rule gate** | Every asset before approval |
| 29 | ROI rollup | Daily |

### 6.5 Studio screens

1. **Login** — magic link, role-aware (owner / client)
2. **Approval queue** — card grid, media preview, platform badges; `J/K` navigate, `A` approve, `R` reject, `E` edit, `G` regenerate; **batch approve whole week**
3. **Calendar** — week/month, drag to reschedule, colour by status
4. **Post detail** — per-platform variants, hashtag editor, alt text, first comment, compliance badge
5. **Listings** — intake form, launch kit review, photo library
6. **Leads** — scored table + drawer with full timeline
7. **Calls** — outcome, duration, player, transcript, "send booking link"
8. **Analytics** — post performance + funnel: leads → calls → booked → won
9. **Settings** — brand voice, cadence, platform toggles, cost cap, brokerage rules

---

## 7. Listing launch kit — spec

### 7.1 Inputs
Address, price, beds/baths/sqft, 8–30 photos, 3 selling points, open-house time (optional), brokerage name, license #.

### 7.2 Outputs

| Asset | Spec | Platform |
|---|---|---|
| Hero video (30s) | 1080×1920, Ken Burns on photos, 4 stat overlays, TTS VO, burned captions, end card | Reels, TikTok |
| Cut-down (15s) | Hook + 4 best photos + price + CTA | Stories, Shorts |
| Carousel (5) | Cover / 3 photo slides / stat card / CTA | IG, FB, LinkedIn |
| Single image post | Best exterior photo + price banner | FB, GBP |
| Flyer | Letter, brand header, photo grid, QR to listing | Print, PDF |
| Email blast | 3-image layout, subject line variants | Her list |
| GBP post | 1,500 char, photo, CTA button | Google |
| Marketplace copy | Plain, local, no jargon | FB Marketplace |

### 7.3 Video technical spec
- **Renderer:** Creatomate template (or local ffmpeg for the $0 lean build)
- **Motion:** slow zoom 1.00→1.08, 0.8s dissolve
- **Text:** 3–5 word overlays, 48pt+, safe margins for UI
- **Captions:** word-level, burned in, high contrast
- **VO:** ~55 words per 30s, neutral female/male per brand
- **End card:** brokerage + license + Equal Housing logo, 1.5s
- **Music:** licensed library only (Epidemic Sound / Artlist), never platform audio

### 7.4 Compliance on every asset
Equal Housing logo, brokerage name, license number, no Fair Housing violations, no unverified stats.

---

## 8. Speed-to-lead — spec

### 8.1 Sources
Zillow/Realtor.com email · FB/IG lead ads · website form · home-value page · missed call · IG/TikTok DM · open-house QR sign-in

### 8.2 Timeline

| T+ | Action |
|---|---|
| 0s | Lead captured, deduped against CRM |
| <15s | Notification to agent's phone ("New Zillow lead: 123 Oak St") |
| <60s | Personalized SMS sent from her number |
| 3 min | No reply → AI outbound call |
| 10 min | No answer → voicemail + SMS with booking link |
| 1 hr | Task created for human follow-up |
| 24 hr | Second attempt (max 2 total) |

### 8.3 SMS template (example)
> Hi [Name], it's [Agent]'s assistant — saw you asked about 123 Oak St. It's still available and has 2 open slots this weekend. Want Saturday 10am or Sunday 2pm? Reply STOP to opt out.

### 8.4 Escalation
Any of these → ping the agent immediately and stop automation:
- Asks about price negotiation
- Wants to make an offer
- Mentions a lawyer, divorce, probate, or foreclosure
- Requests a human
- Uses any distressed or emotional language

---

## 9. Calling agent

### 9.1 Modes
| Mode | Risk | Launch |
|---|---|---|
| Inbound receptionist | Low | Week 2 |
| Outbound to form/consented leads | Low | Week 1 |
| Database reactivation (SMS-first) | Medium | v2 |
| Cold outbound FSBO/expired | **High** | v2, supervised |

### 9.2 Config
Vapi + Twilio local number · Deepgram Nova-3 STT · ElevenLabs voice · small/fast LLM · Cal.com tools.

### 9.3 Tools
`get_availability` · `book_slot` · `send_sms_summary` · `transfer_to_human` · `mark_do_not_call`

### 9.4 Guardrails
- AI disclosure in the first sentence, every call
- 8am–8pm local only
- Max 4 minutes
- No pricing beyond a published range · no payment · no contract
- Max 2 attempts per lead
- Immediate DNC handling
- Hard transfer on any buying signal

### 9.5 Pilot protocol
First ~50 calls recorded. Review weekly. Tune the script from actual objections before widening. Do not scale until answer rate and booking rate are stable.

---

## 10. Compliance layer — the moat

### Fair Housing (federal + state)
- LLM review + keyword blocklist on every caption, flyer, email, ad
- **Banned phrases:** safe neighborhood · family-friendly · great for young couples · no kids · walk to church · exclusive · integrated · master bedroom (→ primary bedroom) · perfect for retirees · ideal for singles
- Meta/IG ads must use **Special Ad Category: Housing** — no ZIP, age or gender targeting
- Equal Housing Opportunity logo + brokerage + license # on every asset

### TCPA / telephony
- FCC (2024): AI voices count as "artificial" under TCPA → prior express written consent for marketing calls to wireless numbers
- DNC scrub (federal + state) before every dial
- 8am–8pm local · attempt caps · instant opt-out
- **A2P 10DLC registration** for SMS — 1–3 weeks, can be rejected, unregistered traffic is filtered. **Start day 1.**
- Two-party-consent states → recording announcement

### MLS / brokerage
- NAR Clear Cooperation: no public marketing before MLS entry
- Brokerage rules (KW / Compass / RE/MAX / independent) — ad approval + logo placement. Per-brokerage rules file gates approval
- Never reuse other agents' or portals' photos

### AI disclosure
Label AI-generated media where required; disclose AI on every call.

---

## 11. Integrations — reality check

| Integration | Reality | v1 approach |
|---|---|---|
| MLS listing data | Hard — needs membership feed (Spark/Bridge/Trestle/SimplyRETS) + paperwork | **Manual listing intake form + photo upload** |
| Zillow / Realtor.com leads | No usable public API | Parse lead notification emails |
| Cal.com | Clean API | Showings + consults |
| ShowingTime | No public API | Send booking link |
| Google Business Profile | API for posts + reviews | Weekly GBP post |
| Follow Up Boss / kvCORE | API available | Plug in later; don't compete |
| Twilio | Numbers, SMS, A2P 10DLC | Primary channel |
| Meta / TikTok / YouTube | App review required | **Apply week 1** |
| Postiz | Self-hosted pulls a Temporal stack (~5 extra containers) | **Cloud $39/mo for v1**, self-host in v2 |

---

## 12. Costs

At ~15 posts, ~12 listing videos, 400 call minutes, 300 leads, ~1,500 SMS/month.

| Item | Monthly |
|---|---:|
| VPS 8 GB + storage + domain | $25 |
| LLM | $40 |
| Image generation | $20 |
| Creatomate (12 videos) | $54 |
| TTS | $5 |
| Vapi (400 min @ ~$0.12) | $48 |
| Twilio number + SMS + A2P | $18 |
| Skip tracing | $30 |
| Google Places + email | $40 |
| Postiz Cloud | $39 |
| **Total** | **~$319** |

Lean build (local ffmpeg, self-hosted Postiz, no skip tracing): **~$190/mo**

**Unit economics:** image post ~$0.05 · 30s template video ~$0.45 (Creatomate) or ~$0.03 (local) · completed qualifying call ~$0.18

---

## 13. Build plan

### v1 — 4 weeks (revenue on day one)

| Week | Deliverable | Definition of done |
|---|---|---|
| 1 | Infra + Studio skeleton; **A2P 10DLC, Meta, TikTok, YouTube submitted**; speed-to-lead SMS + missed-call text-back | A test lead gets an SMS in <60s from a real number |
| 2 | Inbound AI receptionist + Cal.com; listing intake → launch kit | One real listing produces video + carousel + flyer |
| 3 | Approval queue with batch approve; Postiz publishing; calendar; Fair Housing gate | A week of content approved in <15 min and published |
| 4 | Always-on content; weekly report; handover | Client logs in, approves, reads the report unaided |

### v2 — 3 weeks (compounding)
Database reactivation → review sequence → home-value page → FSBO/expired sourcing → outbound call pilot (supervised) → ROI dashboard.

---

## 14. Pricing & ROI (your agency)

| Item | Amount |
|---|---|
| Setup | $3,000–$5,000 |
| Monthly | $2,000–$3,000 |
| Hard cost | ~$320 |
| **Gross margin** | **~85%** |
| Upsells | Ad management (10–15% of spend), extra listings, transaction coordination |

**The pitch in one sentence:** one extra closing at 2.5% on a $400k home is ~$10,000 in commission; the system costs about $320/month.

**Multi-tenant advantage:** agent #2 costs ~2 hours to onboard.

---

## 15. Risks & mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| Cold AI calling (TCPA) | **Critical** | Consent-based only, DNC scrub, supervised pilot, counsel review |
| Fair Housing violation | **Critical** | Compliance gate, blocklist, human approval, no auto-publish |
| Platform approvals late | High | Apply week 1; publish to IG/FB/TikTok first |
| Number reputation / SMS filtering | High | One warmed number, registered A2P, ramp slowly |
| Fabricated stats or reviews | High | Never AI-generate numbers; stats from intake only |
| Client trust loss from bad post | High | 20-post supervised period before any auto-approve |
| n8n licensing when reselling | Medium | Community licence is internal-use only; Embed/Enterprise needed for multi-client hosting |

---

## 16. Platform approval checklist — start day 1

- [ ] Twilio account + local number + **A2P 10DLC brand & campaign**
- [ ] Meta app + Business Manager + Instagram Graph API (`instagram_content_publish`) review
- [ ] TikTok developer app + Content Posting API audit
- [ ] YouTube Data API + channel verification (public upload audit)
- [ ] Google Business Profile API access
- [ ] Domain + DNS
- [ ] Vapi account + first assistant
- [ ] Cal.com account + event types
- [ ] Postiz Cloud account (or self-host decision)
- [ ] LLC/EIN for A2P brand registration
- [ ] Privacy policy + SMS terms page (required for A2P)

---

## 17. Inputs still needed

1. **Seller-side, buyer-side, or both?**
2. **Market** — city + typical price band
3. **MLS access** we can use, or manual intake to start?
4. **Database size** — past clients + sphere count
5. **Brokerage** — determines the ad-approval rules file

---

## Appendix A — environment variables

```env
# Core
DOMAIN=example.com
TZ=America/Chicago

# Database
POSTGRES_USER=n8n
POSTGRES_PASSWORD=
POSTGRES_DB=n8n

# n8n
N8N_ENCRYPTION_KEY=
N8N_HOST=n8n.example.com
N8N_PROTOCOL=https
WEBHOOK_URL=https://n8n.example.com/
EXECUTIONS_MODE=queue
QUEUE_BULL_REDIS_HOST=redis

# Storage
MINIO_ROOT_USER=
MINIO_ROOT_PASSWORD=
S3_ENDPOINT=http://minio:9000
S3_BUCKET=media

# AI
OPENAI_API_KEY=
ANTHROPIC_API_KEY=
FAL_KEY=

# Voice
VAPI_API_KEY=
VAPI_ASSISTANT_ID=
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
TWILIO_PHONE_NUMBER=

# Publishing
POSTIZ_API_URL=
POSTIZ_API_KEY=

# Video
CREATOMATE_API_KEY=

# Studio
AUTH_SECRET=
DATABASE_URL=postgres://...
```

## Appendix B — cost ledger categories

`llm` · `image` · `video` · `tts` · `voice_call` · `sms` · `lead_source` · `skip_trace` · `email` · `publishing`
