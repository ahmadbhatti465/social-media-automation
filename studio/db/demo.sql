-- ============================================================================
--  Demo data so the Studio is usable immediately. Loaded by scripts/demo.ps1.
--  Delete everything here with:  DELETE FROM app.content_items; etc.
-- ============================================================================
SET search_path TO app, public;

WITH c AS (SELECT id FROM clients WHERE slug = 'demo-agent')
INSERT INTO content_items
  (client_id, type, status, pillar, hook, caption, bio_line, hashtags_jsonb,
   platform_targets, scheduled_at, compliance_jsonb)
SELECT c.id, v.type, v.status, v.pillar, v.hook, v.caption, v.bio_line,
       v.hashtags::jsonb, v.targets, v.scheduled_at, v.compliance::jsonb
FROM c, (VALUES
  ('reel','pending_approval','buyer education',
   'Three things buyers always overpay for',
   E'Three things buyers almost always overpay for — and how to avoid all three.\n\n1. The house that "feels" right on day one.\n2. Upgrades that do not appraise.\n3. Skipping the inspection report.\n\nI walk my buyers through all three before we write anything. If you want the same checklist, comment CHECKLIST.',
   'Three things buyers overpay for — and how to avoid them.',
   '{"default":["#AustinRealEstate","#HomeBuying","#AustinHomes","#RealEstateTips","#HouseHunting"]}',
   ARRAY['instagram','facebook','tiktok','youtube'],
   now() + interval '1 day',
   '{"passed":true,"flags":[],"checked_at":"2026-11-30T09:00:00Z"}'),

  ('post','pending_approval','neighborhood spotlight',
   'Why Mueller keeps showing up on best-places lists',
   E'Mueller keeps showing up on "best places to live" lists, and it is not an accident.\n\nA real park system, a farmers market that actually runs, and a commute that does not eat your evening. The trade-off is price per square foot — so we look at what your budget actually buys before you fall in love.\n\nWant a Mueller price snapshot? Comment MUELLER.',
   'A closer look at Mueller, Austin.',
   '{"default":["#Mueller","#AustinRealEstate","#AustinNeighborhoods","#AustinLiving"]}',
   ARRAY['instagram','facebook','linkedin'],
   now() + interval '2 days',
   '{"passed":true,"flags":[],"checked_at":"2026-11-30T09:00:00Z"}'),

  ('video','pending_approval','market stats',
   'What $500k buys in Austin right now',
   E'What $500,000 buys in Austin right now — three real examples, no spin.\n\nSame budget, three very different trade-offs: square footage, lot size, and commute. I show all three side by side so you can decide which one matters most to you.',
   'What $500k buys in Austin right now.',
   '{"default":["#AustinRealEstate","#AustinHomes","#MarketUpdate","#RealEstate"]}',
   ARRAY['instagram','tiktok','youtube'],
   now() + interval '3 days',
   '{"passed":true,"flags":[],"checked_at":"2026-11-30T09:00:00Z"}'),

  ('post','pending_approval','personal brand',
   'The question I ask every seller before we list',
   E'Before we list a home, I ask one question: "What would make you regret selling?"\n\nIt changes the entire plan. Sometimes the answer is timing. Sometimes it is the number. Sometimes it is a repair they have been avoiding for years. We deal with that first, then we list.',
   'The one question I ask every seller.',
   '{"default":["#AustinRealtor","#SellingYourHome","#RealEstateAdvice"]}',
   ARRAY['instagram','facebook','linkedin'],
   now() + interval '4 days',
   '{"passed":true,"flags":[],"checked_at":"2026-11-30T09:00:00Z"}'),

  ('reel','scheduled','just sold',
   'Just sold in Hyde Park',
   E'Just sold in Hyde Park — and it never hit the open market.\n\nA past client referred a neighbor, we did a private walkthrough, and it closed above asking. That is what a real database is for.\n\nThinking about a move in Hyde Park? Message me before you list.',
   'Just sold in Hyde Park.',
   '{"default":["#JustSold","#HydePark","#AustinRealEstate","#AustinRealtor"]}',
   ARRAY['instagram','facebook','tiktok'],
   now() + interval '5 days',
   '{"passed":true,"flags":[],"checked_at":"2026-11-30T09:00:00Z"}'),

  ('post','published','buyer education',
   'Your pre-approval is not a budget',
   E'Your pre-approval is not your budget. It is the maximum a lender will allow, not the number that lets you sleep at night.\n\nWe build the real number first — payment, taxes, insurance, and the life you actually want to live — then we go shopping.',
   'Your pre-approval is not your budget.',
   '{"default":["#HomeBuying","#AustinRealEstate","#MortgageTips"]}',
   ARRAY['instagram','facebook','linkedin'],
   now() - interval '2 days',
   '{"passed":true,"flags":[],"checked_at":"2026-11-28T09:00:00Z"}')
) AS v(type, status, pillar, hook, caption, bio_line, hashtags, targets, scheduled_at, compliance);

WITH c AS (SELECT id FROM clients WHERE slug = 'demo-agent')
INSERT INTO leads (client_id, source, business_name, contact_name, email, phone, city, score, score_reasons, status, consent_basis, notes)
SELECT c.id, v.source, v.business_name, v.contact_name, v.email, v.phone, 'Austin', v.score, v.reasons::jsonb, v.status, v.consent, v.notes
FROM c, (VALUES
  ('zillow','','Marcus Reed','marcus.reed@example.com','+15125550142',87,
   '["Pre-approved","Timeline under 90 days","Asked about a specific address"]','qualified','inbound inquiry','Wants to see 123 Oak St this weekend.'),
  ('facebook_lead','','Dana Whitfield','dana.w@example.com','+15125550188',74,
   '["Buyer side","Timeline 3-6 months","Engaged with 2 posts"]','contacted','lead form opt-in','Interested in Mueller under $600k.'),
  ('website','','Priya Nair','priya.nair@example.com','+15125550193',81,
   '["Seller side","Owns in Hyde Park","Requested home value"]','replied','form submission','Asking what her Hyde Park home would list for.'),
  ('referral','','Tom & Alex Grant','grantfamily@example.com','+15125550210',66,
   '["Past client referral","Relocating in 8 months"]','new','referral','Referred by the Hendersons.'),
  ('missed_call','','Chris Bowman','chris.b@example.com','+15125550244',58,
   '["Called after hours","No voicemail","Unknown timeline"]','new','inbound call','Called at 9:12 PM, did not leave a message.')
) AS v(source, business_name, contact_name, email, phone, score, reasons, status, consent, notes);

WITH l AS (SELECT id, contact_name FROM leads WHERE email = 'marcus.reed@example.com')
INSERT INTO lead_events (lead_id, type, payload)
SELECT l.id, v.type, v.payload::jsonb
FROM l, (VALUES
  ('lead_captured','{"source":"zillow","score":87}'),
  ('sms_sent','{"channel":"sms","template":"speed_to_lead"}'),
  ('call_completed','{"outcome":"booked","duration_s":158}')
) AS v(type, payload);

WITH l AS (SELECT id FROM leads WHERE email = 'marcus.reed@example.com')
INSERT INTO appointments (lead_id, type, slot_at, status, notes)
SELECT l.id, 'showing', date_trunc('day', now()) + interval '2 days 14 hours', 'booked', 'Private showing — 123 Oak St'
FROM l;

WITH l AS (SELECT id FROM leads WHERE email = 'marcus.reed@example.com')
INSERT INTO calls (lead_id, provider_call_id, direction, duration_s, outcome, summary, cost_usd)
SELECT l.id, 'demo-call-001', 'outbound', 158, 'booked',
       'Qualified: pre-approved, wants to close by February, booked Sunday 2pm showing.', 0.32
FROM l;

WITH c AS (SELECT id FROM clients WHERE slug = 'demo-agent')
INSERT INTO cost_ledger (client_id, pipeline, provider, units, cost_usd)
SELECT c.id, v.pipeline, v.provider, v.units, v.cost
FROM c, (VALUES
  ('llm','openai',42,3.10),
  ('image','openai',18,1.44),
  ('video','local-ffmpeg',6,0.00),
  ('voice_call','vapi',24,2.88)
) AS v(pipeline, provider, units, cost);
