# How It Works — A Day in the Life

This document shows the system working, end to end, in plain language.
No technical knowledge needed. Every scenario below is real behaviour the build produces.

---

## The cast

- **The Agent** — the real estate professional. Approves content, takes the appointments.
- **The Assistant** — the AI. Answers, texts, calls, books, writes, edits video.
- **You** — run the platform, watch quality, handle escalations.
- **The Studio** — the dashboard where the Agent approves things and sees results.

---

## The system at a glance

```
                    ┌──────────────────────────────┐
  Zillow lead  ────▶│                              │
  Website form ────▶│   SPEED-TO-LEAD              │──▶ SMS in 60s
  Missed call  ────▶│   (every source, one pipe)   │──▶ AI call in 3 min
  Instagram DM ────▶│                              │──▶ Booked showing
                    └──────────────────────────────┘

                    ┌──────────────────────────────┐
  New listing  ────▶│   LISTING LAUNCH KIT         │──▶ 30s vertical video
  Market stats ────▶│   (photos in, campaign out)  │──▶ Carousel + flyer
                    │                              │──▶ Email + GBP post
                    └──────────────────────────────┘
                                   │
                                   ▼
                    ┌──────────────────────────────┐
                    │   COMPLIANCE GATE            │
                    │   Fair Housing · MLS · brand │
                    └──────────────────────────────┘
                                   │
                                   ▼
                    ┌──────────────────────────────┐
                    │   STUDIO APPROVAL            │
                    │   Agent clicks Approve       │
                    └──────────────────────────────┘
                                   │
                                   ▼
                    ┌──────────────────────────────┐
                    │   PUBLISHED EVERYWHERE       │
                    │   IG · FB · TikTok · YouTube │
                    └──────────────────────────────┘
```

---

## Scenario 1 — 9:47 PM, a Zillow lead arrives

The Agent is at dinner. A buyer taps "Contact Agent" on a listing.

| Time | What happens |
|---|---|
| **9:47:12** | Zillow email lands in the dedicated inbox. Parsed in 4 seconds: *Marcus Reed, 512-555-0142, asked about 123 Oak St, pre-approved, wants to move in 60 days.* |
| **9:47:16** | Checked against CRM — new lead. Scored **87/100** (pre-approved, timeline under 90 days, asked about a specific address). |
| **9:47:31** | Agent's phone buzzes: *"🔥 New Zillow lead — Marcus Reed, 87/100. Pre-approved. Asked about 123 Oak. Texting him now."* |
| **9:47:44** | SMS sent from the Agent's own number: *"Hi Marcus, it's the assistant for [Agent] — saw you asked about 123 Oak St. It's still available and has two showing slots this weekend. Saturday 10am or Sunday 2pm?"* |
| **9:50:44** | No reply. The Assistant calls. |
| **9:51:02** | Marcus picks up. The Assistant opens: *"Hi Marcus, this is an AI assistant calling on behalf of [Agent] about 123 Oak Street — is now an okay time?"* |
| **9:53:40** | Qualified: budget $450–500k, pre-approved with a lender, wants to close by February, has not seen the property. **Sunday 2pm booked.** Calendar invite sent to both. |
| **9:54:10** | Studio updated: lead → *booked*. Agent gets a summary text with the transcript link. |

**What the agent did:** nothing. **What she woke up to:** a booked showing and a summary.

### The call, abbreviated

> **AI:** Hi Marcus, this is an AI assistant for [Agent]. Is now a good time?
> **Marcus:** Yeah, sure.
> **AI:** Great. I saw you asked about 123 Oak Street — three bed, two bath, listed at $465,000. Have you had a chance to see it yet?
> **Marcus:** No, not yet. We're pre-approved but we're just starting to look.
> **AI:** Perfect timing then. Are you working with a timeline?
> **Marcus:** We'd like to be in by February.
> **AI:** That's very doable. I have Sunday at 2pm open for a private showing — would that work, or is Saturday better?
> **Marcus:** Sunday at 2 works.
> **AI:** Booked. You'll get a text confirmation and the address. [Agent] will meet you there. Anything else I can help with tonight?
> **Marcus:** No, that's great.
> **AI:** Perfect. Have a good evening, Marcus.

Notice: it disclosed it was an AI, it asked permission to continue, it never quoted commission, and it handed the relationship to the human.

---

## Scenario 2 — 10:12 AM, a new listing is entered

The Agent just signed a listing. She opens **Studio → Listings → New** and enters:

> 88 Maple Ridge Dr · $629,000 · 4 bed / 3 bath · 2,840 sqft · 2006 build

She drags in 22 photos from her phone. Clicks **Generate**.

**Four minutes later, the launch kit is waiting:**

| Asset | What it looks like |
|---|---|
| **Hero video (30s)** | Opens on the exterior with a slow push-in. Text: *"Just Listed · 88 Maple Ridge Dr"*. Cuts through 8 photos with dissolves. Overlays: *4 Bed · 3 Bath*, *2,840 sqft*, *$629,000*. Female voiceover. Burned-in captions. End card: brokerage name, license number, Equal Housing logo. |
| **15s cut** | Hook: *"What $629k buys in [Neighborhood] right now."* Four best photos, price, CTA. |
| **Carousel** | Slide 1 cover with price banner · slides 2–4 room highlights · slide 5 *"Book a private showing"* with a QR. |
| **Flyer** | Letter-size PDF, photo grid, agent headshot, QR to the listing page. |
| **Email** | Subject variants: *"Just listed on Maple Ridge"* / *"New in [Neighborhood] — 4 bed under $650k"*. |
| **GBP post** | 1,400 characters, photo, "Book" button. |
| **Marketplace copy** | Plain-language, local, no agent jargon. |

### What the caption looks like

> **Just listed: 88 Maple Ridge Dr**
>
> Four bedrooms, three baths, and 2,840 square feet on a quiet street in [Neighborhood]. Vaulted ceilings in the main living area, a kitchen built for actual cooking, and a yard with room to grow.
>
> Listed at $629,000.
>
> Private showings this weekend — comment **TOUR** or tap the link in bio.
>
> [Agent Name] · [Brokerage] · Lic. #[number] · Equal Housing Opportunity
>
> #JustListed #[City]RealEstate #[Neighborhood]Homes #[City]Realtor #HouseHunting #[City]HomesForSale #NewListing #RealEstateAgent #[City]Living #DreamHome

### The compliance gate, visible

Before anything reaches the approval queue, a badge appears:

> ✅ **Compliance check passed** — 0 Fair Housing flags · logo present · license present · MLS entry confirmed · no unverified statistics

If the copy had said *"perfect for a growing family,"* the badge would read:

> ⚠️ **Blocked** — "growing family" implies familial status (Fair Housing). Suggested rewrite: *"with three bedrooms and a large backyard."*

The Agent fixes it in one click. It cannot be published otherwise.

---

## Scenario 3 — Monday, 8:00 AM, approval hour

The Agent has 11 drafts waiting. She opens the Studio on her phone with coffee.

- Swipe through the cards — video plays inline, captions visible.
- `J` / `K` to move, `A` to approve, `R` to reject with a one-line note, `E` to edit the caption.
- She rejects two: the market-stats video (she wants to add a stat) and a neighborhood post (wrong photo).
- She approves nine. **Total time: 12 minutes.**

The two rejections carry her notes back into the pipeline. New versions appear by lunchtime, already fixed.

Then she drags one post from Wednesday to Thursday because of an open house. Done.

At 8:14 the scheduler takes over: posts go out at the times the system has learned work best for her audience — 11:40 AM and 6:20 PM on weekdays.

---

## Scenario 4 — 2:15 PM, she's mid-showing and her phone rings

A buyer's agent calls about a different listing. She can't answer.

| Time | What happens |
|---|---|
| 2:15:03 | Twilio sees the missed call. |
| 2:15:08 | Caller gets an SMS: *"Hi, you just called [Agent] — she's with a client. I'm her assistant and can help right now: are you asking about a specific property?"* |
| 2:15:40 | Caller replies: *"Yes, is 412 Birch still available? Client wants to see it Thursday."* |
| 2:15:55 | AI checks the calendar: Thursday 11am and 3pm open. Replies with both. |
| 2:16:30 | Caller picks 3pm. Invite sent to both parties. |
| 2:16:35 | Agent gets a text: *"Booked: 412 Birch showing, Thursday 3pm, with Dana (buyer's agent)."* |

Alternatively, if the caller phones back and the agent still can't answer, the AI picks up, identifies itself, qualifies, and books — or transfers to the agent's cell if it hears anything it shouldn't handle.

---

## Scenario 5 — Tuesday, database reactivation

The Agent has 1,340 past clients and contacts.

She picks a segment in Studio: **"Bought 3–7 years ago, no contact in 12 months."** That's 210 people.

The system sends in throttled batches of 25 per hour, 10am–4pm, from her number:

> Hi [Name], it's [Agent] — homes on your street are up about 9% since you bought. Want me to send a quick value update? No pressure either way.

**What typically happens with 210 contacts:**
- ~35 replies (17%)
- ~9 ask for a value update
- ~4 book a call
- 1–2 listings within 90 days

Anyone who replies STOP is removed instantly and permanently. Anyone who replies with a question lands in the Agent's inbox with a suggested answer drafted.

**This is the single highest-ROI thing the system does**, and it costs almost nothing to run.

---

## Scenario 6 — Monday, 8:00 AM, the report

An email lands in the Agent's inbox:

> ### Your week at a glance
>
> **New leads: 14** · Zillow 6 · Facebook 5 · website 2 · missed call 1
> **Median time to first contact: 41 seconds**
> **Appointments booked: 5** · showings 3 · buyer consults 2
> **Listings launched: 2** · 9 assets published
> **Reach: 18,400** · 612 profile visits · 47 saves
> **New Google reviews: 3** (average 5.0)
> **Estimated time saved: 11.5 hours**
>
> **This month:** 47 leads → 16 appointments → 3 signed agreements.

No vanity metrics. Every line connects to money.

---

## What is automated vs. what needs a human

| Task | Automated | Human |
|---|---|---|
| Responding to a new lead | ✅ <60s | — |
| Qualifying and booking | ✅ | — |
| Writing captions and hashtags | ✅ | Approve |
| Producing listing videos | ✅ | Approve |
| Fair Housing review | ✅ blocks | Final approval |
| Publishing to platforms | ✅ after approval | — |
| Sourcing FSBO/expired leads | ✅ | — |
| Cold calling a stranger | ⚠️ pilot only | Supervision required |
| Pricing, negotiation, contracts | ❌ | Always human |
| Signing a representation agreement | ❌ | Always human |

**The rule: the system does the work, the agent makes the judgment, and money never moves without a person.**

---

## When the system is unsure

It stops and asks. Specifically:

- A lead asks about price negotiation or making an offer → **agent pinged, automation paused**
- A lead mentions divorce, probate, foreclosure, or a lawyer → **agent pinged, no further automated contact**
- A lead asks for a human → **transferred immediately, no argument**
- A compliance check flags anything → **cannot be approved until fixed**
- A call hits 4 minutes → **wraps up warmly and books a follow-up**
- A render fails twice → **you get an alert, the agent sees "draft unavailable"**

Nothing silently fails. Everything escalates to a person.

---

## The weekly rhythm

| Day | System | Agent |
|---|---|---|
| **Mon 8am** | Report + 11 drafts ready | 12 minutes of approvals |
| **Daily** | Speed-to-lead running 24/7 | Reads new-lead texts |
| **Wed** | Mid-week content goes out | — |
| **Thu** | Market stats video drafted | Quick approve |
| **Fri** | Week's performance pulled | — |
| **Monthly** | 5-field market intake → new stats content | 2 minutes to fill in |

Total time required from the agent: **about 30 minutes a week.**

---

## What it does not do

Being honest makes the rest credible:

- It does **not** replace the agent's relationships, negotiation, or judgment.
- It does **not** cold-call strangers by default — that's a supervised pilot, because of TCPA.
- It does **not** post without approval until you've both built trust (the first ~20 posts are reviewed).
- It does **not** invent statistics or reviews.
- It does **not** handle contracts, escrow, or payments.

---

## The one-line version

> Every lead gets answered in under a minute, every listing gets marketed in four minutes, and every past client gets remembered — and none of it goes out without her pressing Approve.
