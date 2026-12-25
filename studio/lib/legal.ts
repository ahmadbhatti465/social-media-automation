import { APP_NAME } from "./brand";

/** Changes when the words do. Saved with each sign-up, so we know what a person agreed to. */
export const LEGAL_VERSION = "2026-12-25";

/** Who runs this installation. Until these are filled in and a lawyer has read the pages, they are marked as drafts. */
export const company = () => ({
  name: process.env.LEGAL_COMPANY_NAME || "[company name]",
  address: process.env.LEGAL_ADDRESS || "[registered address]",
  email: process.env.LEGAL_EMAIL || "[contact email]",
  law: process.env.LEGAL_GOVERNING_LAW || "[country]",
  hosting: process.env.LEGAL_HOSTING || "[hosting company and country]",
});
export const legalReviewed = () => process.env.LEGAL_REVIEWED === "true";

export interface LegalDoc { title: string; intro: string; sections: { h: string; p: string[] }[] }

/** Everyone who receives customer data, and only when the feature is used. Keep in step with the code. */
export const SUBPROCESSORS: { name: string; does: string; data: string; when: string }[] = [
  { name: "Anthropic", does: "Writes and checks text, searches the web for topics", data: "Prompts, business profile, the public text of your website, comments being answered", when: "Always" },
  { name: "OpenAI", does: "Writes text, makes images, compares text", data: "Prompts, business profile, lead details used for scoring and messages", when: "Always" },
  { name: "Resend", does: "Sends email", data: "Email addresses and message text", when: "Always" },
  { name: "Stripe", does: "Takes payment and works out tax", data: "Billing contact, address, tax number, card (held by Stripe, never by us)", when: "On a paid plan" },
  { name: "Vapi, with its speech and voice suppliers", does: "Places AI phone calls", data: "Phone number, name, call audio, recording and transcript", when: "Calls add-on" },
  { name: "Twilio", does: "Carries calls and texts", data: "Phone numbers and message text", when: "Calls add-on, through your own Twilio account" },
  { name: "Postiz", does: "Publishes posts", data: "Posts and media", when: "For accounts connected through it" },
  { name: "Apify", does: "Reads competitors' public posts", data: "Names of the accounts you ask us to follow", when: "When this installation uses it" },
  { name: "Sentry", does: "Collects error reports", data: "Technical details, with personal data removed first", when: "When this installation uses it" },
  { name: "Cal.com", does: "Books appointments", data: "Name, email and time of the appointment", when: "When this installation uses it" },
];

export function legalDocs(): Record<string, LegalDoc> {
  const c = company();
  return {
    terms: {
      title: "Terms of service",
      intro: `These terms are the agreement between you, the business that signs up, and ${c.name}, ${c.address} ("we"), for the use of ${APP_NAME}.`,
      sections: [
        { h: "Who can use it", p: [`${APP_NAME} is for businesses, not for private use. The person who signs up confirms that they may agree to these terms for the business. We do not offer it where sanctions or our suppliers forbid it.`] },
        { h: "What it does", p: [`${APP_NAME} uses AI to plan campaigns, write and publish posts, answer comments, follow up leads and, with an add-on, call and text people. AI makes mistakes. Read what it writes before you approve it. If you turn on automatic publishing, you accept what it publishes.`] },
        { h: "You are the advertiser", p: ["What is published or sent through your accounts is yours, and you are responsible for it. You promise that it is true, that you have the rights to the material you upload, and that it follows the law and each platform's rules. Our checks help you; they are not legal advice and do not move the responsibility to us."] },
        { h: "Contacting people", p: ["You may only call, text or email people you are allowed to contact. Before AI calls and texts you need the person's written consent, and you must record it truthfully. You may not import bought or scraped lists. You must respect every request to stop. You are the caller and sender; if you break these rules we can switch the feature off at once and you cover the claims that follow."] },
        { h: "What is not allowed", p: ["Deceiving people, pretending to be someone else, spam, unlawful discrimination in advertising, political persuasion with AI calls, content that sexualises minors, malware, attempts to get around limits or into other customers' data, and reselling access without our agreement."] },
        { h: "Plans, credits and payment", p: ["A plan costs what the pricing page showed when you chose it, plus tax. It renews every month until you cancel. Work uses credits; the billing page shows each charge. Credits do not carry over to the next month. Past the included credits, paid plans charge the price per credit shown on the billing page; the free plan and trials stop instead.", "A trial turns into a paid plan when it ends unless you cancel before. You can cancel at any time in Billing and keep access until the end of the paid month. We do not refund part of a month unless the law says so. If a payment fails we pause new work after three days."] },
        { h: "Price changes", p: ["We tell you at least 30 days before a price of your plan goes up. You can cancel before it applies."] },
        { h: "Your content", p: ["Your content stays yours. You let us store and process it, and send it to the suppliers on the sub-processor page, to run the service for you. We do not use it to train AI models, and do not use it for other customers. What the AI makes for you is yours to use as far as the law allows; others can get similar results."] },
        { h: "Connected accounts", p: ["Social networks, phone companies and other services have their own terms and can change, limit or end access. We are not responsible for them."] },
        { h: "Availability and liability", p: ["We work to keep the service running but do not promise that it never stops, or that it brings a certain result. Neither side is liable for lost profit or indirect loss. Our total liability in a year is limited to what you paid us in the twelve months before the claim. Nothing here limits liability that the law does not allow to be limited, such as for intent, fraud or injury to life and health."] },
        { h: "Ending the agreement", p: ["You can delete your workspace at any time in Settings. We can suspend a workspace that breaks these terms, harms others or does not pay, and tell you why. We can end the agreement with 30 days' notice. You can export your data until the end."] },
        { h: "Changes, law and contact", p: [`We tell you about changes that matter by email at least 30 days before. The law of ${c.law} applies, and its courts decide, unless a law that protects you says otherwise. Write to ${c.email}.`] },
      ],
    },
    privacy: {
      title: "Privacy notice",
      intro: `How ${c.name}, ${c.address}, handles personal data in ${APP_NAME}. Questions and requests: ${c.email}.`,
      sections: [
        { h: "Two roles", p: ["For the people who sign up and use the product, we decide how data is used (we are the controller). For the leads, commenters and contacts that our customers keep in it, the customer decides and we act on their instructions (we are the processor). If a business contacted you through us, ask that business first; we help them answer."] },
        { h: "What we keep about users", p: ["Name, email, a protected form of your password, role, time of last sign-in, the terms you accepted, billing details, and a log of important actions such as approvals and setting changes. Our servers also see your IP address, which we use to stop abuse."] },
        { h: "Why, and on what ground", p: ["To run the service you signed up for (contract). To keep it secure, fix errors and prevent abuse (legitimate interest). To keep invoices and answer authorities (legal duty). We do not sell data and do not show advertising."] },
        { h: "What customers keep", p: ["Leads and contacts with names, email, phone, notes, consent records, messages, appointments, and call recordings, transcripts and summaries. The AI gives leads a score as advice to the customer. No decision with legal effect is made by the score alone."] },
        { h: "Who receives it", p: ["The suppliers on the sub-processor page, only for their part of the work. The networks and accounts a customer connects. Authorities, when the law obliges us."] },
        { h: "Where it goes", p: [`The service is hosted by ${c.hosting}. Some suppliers are in the United States and other countries. Where the law asks for it, transfers rest on the European Commission's standard contractual clauses, the UK addendum or an adequacy decision.`] },
        { h: "How long", p: ["As long as the workspace exists. Deleting a workspace removes its data and media from the live system at once and from backups when those expire. Error reports are deleted after 30 days. Invoices stay as long as tax law asks."] },
        { h: "Your rights", p: ["You can ask for a copy, a correction, deletion, a limit on use, or object to it, and complain to your data protection authority. Workspace owners can export and delete everything themselves in Settings, under Data & privacy. We answer within a month."] },
        { h: "Security", p: ["Each customer's data is separated in the database. Connected-account tokens are encrypted. Access by our staff is read-only, time-limited and visible in the customer's audit log."] },
      ],
    },
    cookies: {
      title: "Cookies",
      intro: `${APP_NAME} uses only the cookies it needs to work, so there is no cookie banner.`,
      sections: [
        { h: "Cookies", p: ["rea_session keeps you signed in for up to 7 days. rea_support marks a read-only visit by our support staff. Neither follows you to other sites."] },
        { h: "Storage in your browser", p: ["Your choice of light or dark appearance is remembered on your device."] },
        { h: "Links in posts", p: ["When someone opens a tracked link from a post, we count the visit for the business that posted it. No cookie is set, and the visitor's IP address is not stored with it."] },
        { h: "Payment", p: ["The payment page belongs to Stripe, which sets its own cookies there."] },
      ],
    },
    dpa: {
      title: "Data processing agreement",
      intro: `This is part of the terms. It applies when ${c.name} ("processor") handles personal data for a customer ("controller").`,
      sections: [
        { h: "What is processed", p: ["Subject: running the marketing service. Duration: as long as the workspace exists. People: the controller's leads, contacts, customers and social media commenters. Data: contact details, notes, messages, consent records, appointments, and call recordings and transcripts. Special categories of data must not be entered."] },
        { h: "Instructions", p: ["The processor handles the data only on the controller's documented instructions, which are these terms and the controller's settings and actions in the product, and says so if an instruction seems unlawful."] },
        { h: "People and security", p: ["Staff with access are bound to confidentiality. Measures: separation of customers in the database, encrypted connections, encrypted access tokens, hashed passwords, roles, an audit log, and backups."] },
        { h: "Sub-processors", p: ["The controller agrees to the sub-processors on the sub-processor page. We announce a new one at least 30 days before; the controller can object and, if there is no solution, cancel. Sub-processors are bound to the same duties, and we answer for them."] },
        { h: "Help", p: ["We help with requests from people, impact assessments and questions from authorities. Export and deletion are built into the product."] },
        { h: "Breaches", p: ["We tell the controller without undue delay, and within 48 hours of finding out, about a breach of its data, with what is known and what we are doing."] },
        { h: "International transfers", p: ["Transfers out of the EEA, the UK or Switzerland rest on the standard contractual clauses (module two or three), with the UK addendum where it applies, or on an adequacy decision."] },
        { h: "End and proof", p: ["At the end the controller can export the data; then it is deleted, unless a law requires keeping it. We give the information needed to show that these duties are met and allow reasonable audits, once a year unless there was a breach."] },
      ],
    },
    subprocessors: {
      title: "Sub-processors",
      intro: `The companies that ${APP_NAME} sends customer data to, and when. The service itself is hosted by ${c.hosting}.`,
      sections: [],
    },
  };
}
export const LEGAL_LINKS = [["terms", "Terms"], ["privacy", "Privacy"], ["cookies", "Cookies"], ["dpa", "Data processing"], ["subprocessors", "Sub-processors"]] as const;
