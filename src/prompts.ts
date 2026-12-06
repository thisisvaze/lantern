/**
 * Things a person can ask their agent to do with Lantern, as lines they can paste.
 * AGENTS.md says how the agent does each one, and the README lists the same lines: keep all three in step.
 */
export interface Ask {
  /** What to say. Written the way people type to an agent, not the way a manual would put it. */
  prompt: string
  /** What happens, in one plain line. */
  does: string
}

export const ASKS = {
  setup: {
    prompt: 'set up Lantern for me - my statements are in ~/Downloads/statements',
    does: 'Reads your statements and builds the dashboard',
  },
  bank: {
    prompt: 'add another bank or card to Lantern',
    does: 'Gets its statements with you and writes an importer if the bank is new',
  },
  refresh: {
    prompt: "refresh Lantern - download last month's statements",
    does: 'Gets the new month from each bank and rebuilds',
  },
  cards: {
    prompt: 'find me a credit card that earns more on how i actually spend',
    does: 'Compares cards in your country with your real spending and puts the yearly gain on Save',
  },
  cut: {
    prompt: 'go through my subscriptions and fees - what can i cut',
    does: 'Walks through your recurring bills and bank fees and puts what you pick on Save',
  },
  sort: {
    prompt: 'sort out the merchants sitting in Other',
    does: 'Looks up each business and files it under a category',
  },
  receipts: {
    prompt: 'match my Amazon orders and Apple receipts to their charges - i wanna see what i bought',
    does: 'Puts item names on those charges',
  },
  costco: {
    prompt: 'split my Costco trips by what was in the cart and check for price drops',
    does: 'Splits each Costco charge by department and finds refunds you can still claim',
  },
  plan: {
    prompt: 'put my tax deadlines and account limits on the Plan tab',
    does: 'Adds the dates and numbers you give it under the cash flow model',
  },
} satisfies Record<string, Ask>
