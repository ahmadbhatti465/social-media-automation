import { packFor } from "../industries";

/**
 * Campaigns for MOCK_MODE only: finished posts, so a demo reads like the product and not like a template.
 * They hold no numbers, results or names of customers, and pass the rules of their industry.
 */
export interface SamplePost { hook: string; angle: string; rationale: string; body: string; hashtags: string[]; mediaPrompt: string }
interface Sample { summary: string; topics: { title: string; why: string }[]; posts: SamplePost[] }

const PROPERTY: Sample = {
  summary: "Start with the question owners are already asking, then offer a clear, no-pressure valuation.",
  topics: [
    { title: "What an online estimate cannot see", why: "Owners check one before they call anyone, and it has never been inside the house." },
    { title: "What to fix before you sell, and what to leave", why: "A practical question that people save and send to each other." },
    { title: "What happens at a valuation visit", why: "Knowing what to expect makes it easier to book one." },
  ],
  posts: [
    {
      hook: "Your online estimate has never seen your kitchen",
      angle: "why a visit tells you more than an algorithm", rationale: "Opens with something most owners have already looked up",
      body: "Your online estimate has never seen your kitchen.\n\nIt does not know about the new roof, the light in the back room, or the street noise you stopped hearing years ago. A person walking through does.\n\nI will come by, look properly, and tell you what I would list it for and why. If I think you should wait, I will say that too.",
      hashtags: ["#HomeValue", "#SellingYourHome"], mediaPrompt: "Front of a well-kept house at dusk, warm windows, editorial photography, no text",
    },
    {
      hook: "Three things I would not fix before selling",
      angle: "practical advice that saves the owner money", rationale: "Useful advice earns trust before any request",
      body: "Three things I would not fix before selling:\n\n1. The kitchen, if it works. Buyers like to choose their own.\n2. Every wall. Paint the rooms people see first.\n3. The garden shed. Nobody has ever bought a house for the shed.\n\nBefore you spend anything, ask me to walk through. It takes less time than choosing a paint colour.",
      hashtags: ["#SellerTips", "#HomeSelling"], mediaPrompt: "Bright living room with a paint tray and folded cloths, morning light, no people, no text",
    },
    {
      hook: "Thinking of selling, but not this month?",
      angle: "a low-pressure first step for owners who are early", rationale: "Reaches owners who are curious but not ready to commit",
      body: "Thinking of selling, but not this month? Good. That is the best time to ask.\n\nWith a few months in hand you can choose what to repair, what to skip, and when to list. With a few days you can only react.\n\nTell me the address and your rough timing. I will tell you what I would do first.",
      hashtags: ["#HomeSelling", "#RealEstateTips"], mediaPrompt: "Front porch of a house in spring, open door, soft light, no people, no text",
    },
    {
      hook: "What actually happens when I value your home",
      angle: "step-by-step look at a valuation visit", rationale: "Removes the fear of a sales pitch",
      body: "What actually happens when I value your home:\n\nI walk through every room and ask what you have changed. I compare it with homes that really sold nearby, not with asking prices. Then you get a range, and the reasons behind it, in writing.\n\nNo contract on the table. The coffee is optional.",
      hashtags: ["#HomeValuation", "#RealEstate"], mediaPrompt: "Notebook, tape measure and house keys on a kitchen table, window light, no text",
    },
  ],
};

const BUSINESS: Sample = {
  summary: "Answer the question customers ask most, show the work behind it, then make the next step easy.",
  topics: [
    { title: "The question every new customer asks", why: "Answering it in public saves everyone a call." },
    { title: "The part of the work nobody sees", why: "People trust a business more once they have seen how it works." },
    { title: "What to have ready before you get in touch", why: "Practical posts get saved and shared." },
  ],
  posts: [
    {
      hook: "The question we hear most often",
      angle: "answer a common question plainly", rationale: "Starts with what customers already want to know",
      body: "The question we hear most often: \"Which one is right for me?\"\n\nOur honest answer is another question. What do you need it to do? Tell us that first, and the choice usually gets a lot shorter.\n\nSend us a message. We answer every one ourselves.",
      hashtags: ["#AskUs", "#SmallBusiness"], mediaPrompt: "Shop counter in morning light, notebook and coffee, no people, no text",
    },
    {
      hook: "Before you book, write down one thing",
      angle: "one useful tip before the first conversation", rationale: "Useful advice earns trust before any request",
      body: "Before you book anything, write down the one result you want.\n\nNot the budget, not the date. The result. It makes every conversation shorter, including the one with us.\n\nGot yours? Send it over and we will tell you if we are the right people for it.",
      hashtags: ["#GoodToKnow", "#ShopLocal"], mediaPrompt: "Open notebook and pen on a wooden table, soft daylight, no text",
    },
    {
      hook: "The first hour of our day",
      angle: "behind the scenes of an ordinary morning", rationale: "Shows the people and care behind the service",
      body: "The first hour of our day is the one nobody sees.\n\nLights on. Yesterday's notes read. Everything checked once, then checked again by someone else. By the time the door opens, the hard part is done.\n\nCome and see the easy part.",
      hashtags: ["#BehindTheScenes", "#ShopLocal"], mediaPrompt: "Small shop front at opening time, lights on, quiet street, no people, no text",
    },
    {
      hook: "If we are not the right fit, we will tell you",
      angle: "honesty as a reason to get in touch", rationale: "Removes the fear of a sales pitch",
      body: "If we are not the right fit, we will tell you.\n\nIt happens. When it does, we point you to someone who is. You save time, and we keep doing the work we are good at.\n\nAsk us anything. The answer costs nothing.",
      hashtags: ["#CustomerCare", "#SmallBusiness"], mediaPrompt: "Shop door with an open sign, warm light inside, no people, no text",
    },
  ],
};

const forIndustry = (industry: string): Sample => (packFor(industry).hasListings ? PROPERTY : BUSINESS);

export const sampleTopics = (industry: string) => forIndustry(industry).topics;
export const samplePost = (hook: string): SamplePost | undefined => {
  const p = [...PROPERTY.posts, ...BUSINESS.posts].find((x) => hook === x.hook || hook.endsWith(`: ${x.hook}`));
  return p && (hook === p.hook ? p : { ...p, hook, body: `${hook}\n\n${p.body}` });
};

/** A month from the same four posts, told apart by their subject. */
export function sampleMonth(industry: string, slots: { slot: number; platform: string; theme: string }[]) {
  const { summary, posts } = forIndustry(industry);
  const used = new Set<string>();
  return {
    summary,
    posts: slots.map((s, i) => {
      const { hook, angle, rationale } = posts[i % posts.length]!;
      let mine = i < posts.length ? hook : `${s.theme || "More from us"}: ${hook}`;
      for (let n = 2; used.has(mine); n++) mine = `${s.theme || "More from us"}, part ${n}: ${hook}`;
      used.add(mine);
      return { slot: s.slot, hook: mine, angle, rationale, format: "text", hour: 9 + (i % 3) * 3 };
    }),
  };
}

/** Two posts for each platform, a day or two apart, and no post twice until all four are used. */
export function samplePlan(industry: string, platforms: string[], days: number) {
  const { summary, posts } = forIndustry(industry);
  return {
    summary,
    posts: platforms.flatMap((platform, pi) => [0, 1].map((n) => {
      const { hook, angle, rationale } = posts[(pi * 2 + n) % posts.length]!;
      return { platform, hook, angle, rationale, format: "text", dayOffset: Math.min(days, n * 2 + pi), hour: 9 + pi };
    })),
  };
}
