# Setting up the AI and sharing it

*[Deutsch](ki-einrichten.md)*

For the owner. Afterwards you ask the adviser with your key and decide who else may. What is said about the providers is of 29 December 2026.

## First

- A subscription is not a key. ChatGPT Plus and GitHub Copilot pay nothing here. Claude Max and ChatGPT Pro include credit for keys that you have to unlock first.
- Give the key to **nobody**, also not to an AI in a chat. It is only in the file `.env`.
- A question costs at most 0.50 US dollars, with every provider. A follow-up in a talk counts and costs like any question. Nobody can ask more than 30 questions an hour and 100 a day. Taxes come on top.

## Which provider?

You need only one. Fitsune knows it by the beginning of the key.

| Provider | Key | Model if you choose none | Sharing with others |
|---|---|---|---|
| Anthropic | `sk-ant-…` | Claude Opus 5.6 | yes |
| OpenAI | `sk-…` | GPT-6.2 Sol | yes |
| OpenRouter, from the age of 18 | `sk-or-v1-…` | GPT-6.2 Sol | works, but it is not clear whether it is allowed: its terms forbid reselling the access |
| EUrouter, in the EU, **for companies only** | `eur_…` | Claude Sonnet 5.5 | no, its terms forbid it |

Other players can add a key of any of the four on the page "AI shares". They can share only one of Anthropic.

Make a project or workspace for Fitsune alone at the provider, with a **spending limit**, and create the key in it. The limit is the second brake beside the one of Fitsune. For OpenAI leave the region of the project at "Global": Fitsune cannot ask with keys of a project for another region.

With OpenRouter and EUrouter, Fitsune compares the price list before it asks. If the model has become dearer, it asks no more until Fitsune knows the new price.

## Enter it in `.env`

| Line | What |
|---|---|
| `AI_API_KEY=` | the key |
| `AI_MONTHLY_USD=20` | the most US dollars you pay in a month, for you and all others together |
| `OWNER_CHARACTER_ID=` | the ID of your character in EVE: the number in the address of its page on [zKillboard](https://zkillboard.com). Without it the key pays for nobody |

Restart Fitsune and log in with this character. In containers use `docker compose up -d` to restart it, because `docker compose restart` does not read `.env` again.

## Share it

1. Open "Account" and there "Own key and AI shares".
2. Enter the exact name. Fitsune shows what EVE finds for it: character, corporation or alliance.
3. Choose how many questions each person may ask in a month. All characters in one account count as one person, and somebody with several accounts has that many times more. Only the amount in US dollars is fixed. You get a notice when 80 % of it is used.
4. Taking a share back needs two clicks and counts from the next question.
5. Whoever leaves the corporation or alliance can still ask for up to 2 hours, and up to 4 when EVE does not answer.

Share with a character only when it is in an account here. Otherwise the share goes to whoever logs in with it first, after a sale to the buyer.

You see for which characters how many questions were asked and what they cost, but never the text. The questions go through your account at the provider and may be visible there, and Fitsune tells everybody so before.

Nobody may take money or ISK for a share: the terms of [Anthropic](https://www.anthropic.com/legal/commercial-terms), [OpenAI](https://openai.com/policies/services-agreement/) and [OpenRouter](https://openrouter.ai/terms) forbid reselling.
