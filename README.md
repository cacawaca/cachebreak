# cachebreak

![cachebreak: Why your prompt cache misses, to the exact character](docs/cover.svg)

**Prompt caching should cut your bill, but `cache_read_input_tokens` stays at 0 and nothing tells you why.**

[Русская версия](README.ru.md)

A provider can reuse the start of a prompt only while it stays exactly the same. One clock, one reordered tool, one rewritten message, and everything after it is processed and paid for again. cachebreak compares the requests you sent and shows the first place where they part.

```console
$ npx github:cacawaca/cachebreak turn1.json turn2.json
turn1.json -> turn2.json
first difference: system[0].text, character 71 (timestamp)
  turn1.json: ... shop.\nCurrent time: 2026-12-22 >>10:15:03<<\n\nRefunds are possible within 30
  turn2.json: ... shop.\nCurrent time: 2026-12-22 >>10:16:44<<\n\nRefunds are possible within 30
the same up to there: ~57 tokens (10%), from there on: ~542
cache: nothing can be read, every cache_control of the earlier request is at or after the difference
Move the time after everything that should be cached, for example into the last message.
BROKEN
```

It works on saved request bodies: no key, no network, nothing leaves your machine.

## Use it

```bash
npx github:cacawaca/cachebreak first.json second.json third.json   # in the order they were sent
npx github:cacawaca/cachebreak log.jsonl                           # several requests in one file
npx github:cacawaca/cachebreak request.json                        # one request: look for usual cache killers
```

A request is the JSON body you send to the Anthropic Messages API, or to OpenAI's Chat Completions or Responses API. To get one, log the body in your code, or point your app at [fakellm](https://github.com/cacawaca/fakellm) and save its `/__requests`.

## What it finds when it compares

- The first different place in the order the provider reads: tools, then system, then messages. With path, character and context.
- What kind of change it is: a timestamp, date, id, whitespace, reordered or missing tools, another key order in a tool schema, a rewritten history.
- Settings that break the cache without touching the text: `model`, `tool_choice`, `thinking`, effort, `speed`, images for Anthropic; `model`, response format, reasoning effort, verbosity and a few more for OpenAI.
- For Anthropic, whether a cache entry can be found at all. Entries are written only at `cache_control`, and each marker looks back over 20 blocks. cachebreak follows these rules and says where a marker would help.

A new question after the same start, or another conversation with the same system prompt, is not a break.

## What it finds in one request

| Rule | Meaning |
| :- | :- |
| `volatile-timestamp`, `volatile-date`, `volatile-uuid`, `volatile-id` | a value in tools or system that looks freshly made |
| `no-breakpoint` | an Anthropic request without any `cache_control` |
| `too-many-breakpoints`, `ttl-order`, `ttl-conflict`, `bad-breakpoint` | markers the API rejects or cannot use |
| `below-minimum` | the prompt is clearly too short for this model (a note) |
| `late-instructions` | OpenAI, since GPT-6.2: `instructions` comes after the input and is never cached (a note) |

## Options

`--lint` checks each request on its own, `--provider anthropic|openai` helps when the request does not show it, `--ignore rule,rule` leaves lint rules out, `--json` is for scripts. Exit code: 0 the cache can work, 1 a break or a cache killer, 2 bad usage.

## Limits

- It sees the requests, not the cache. An entry can also be gone because it expired, because two requests ran at the same time, or because they went to different workspaces.
- Token numbers are estimates: UTF-8 bytes / 4, and 1,500 for each image or document. Use them to compare sizes, not to calculate a bill.
- Some effects depend on the model. For `thinking` and effort, cachebreak assumes that tools and system stay valid and says that this is not true for every model. Switching web search or citations on is shown only as a changed tool or block.
- For OpenAI it shows the common start, but does not predict the exact number of cached tokens, and it cannot see history kept on the server (`previous_response_id`).
- Single-request checks are heuristics that would rather miss something than raise a false alarm. Comparing two requests is more reliable.
- Rules checked on 2026-12-22: [Anthropic prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) and [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching).

## Related

Both providers can now explain a miss themselves: [Anthropic cache diagnostics](https://platform.claude.com/docs/en/build-with-claude/cache-diagnostics) and [OpenAI prompt cache diagnostics](https://developers.openai.com/api/docs/guides/prompt-caching/diagnostics). They know what really happened on the server, so use them on live traffic. They name the changed part (system, tools, messages); cachebreak shows the exact characters, works offline on old requests, and can guard your prompts in CI.

<!-- family -->
## More tools

Small, no dependencies, one job each.

| | |
| :- | :- |
| **Saving tokens** | [bigreads](https://github.com/cacawaca/bigreads) · [codeskim](https://github.com/cacawaca/codeskim) · [ctxbill](https://github.com/cacawaca/ctxbill) · [jsonslim](https://github.com/cacawaca/jsonslim) · [schemabrief](https://github.com/cacawaca/schemabrief) · [abbench](https://github.com/cacawaca/abbench) |
| **Design** | [a11ypeek](https://github.com/cacawaca/a11ypeek) · [contrastfix](https://github.com/cacawaca/contrastfix) · [darkgap](https://github.com/cacawaca/darkgap) · [design-direction](https://github.com/cacawaca/design-direction) · [huekit](https://github.com/cacawaca/huekit) · [offgrid](https://github.com/cacawaca/offgrid) · [sloplook](https://github.com/cacawaca/sloplook) · [spriteproof](https://github.com/cacawaca/spriteproof) |
| **Safety** | [hiddenink](https://github.com/cacawaca/hiddenink) · [redactpipe](https://github.com/cacawaca/redactpipe) · [skillguard](https://github.com/cacawaca/skillguard) · [staylane](https://github.com/cacawaca/staylane) |
| **Code and agents** | [shiftbook](https://github.com/cacawaca/shiftbook) · [agentsync](https://github.com/cacawaca/agentsync) · [diffdesk](https://github.com/cacawaca/diffdesk) · [envgap](https://github.com/cacawaca/envgap) · [ghostimport](https://github.com/cacawaca/ghostimport) · [handoff](https://github.com/cacawaca/handoff) · [lazyscan](https://github.com/cacawaca/lazyscan) · [realapi](https://github.com/cacawaca/realapi) · [truexit](https://github.com/cacawaca/truexit) · [winwise](https://github.com/cacawaca/winwise) |
| **Building AI apps** | [anytoken](https://github.com/cacawaca/anytoken) · [fakellm](https://github.com/cacawaca/fakellm) · [jsonmend](https://github.com/cacawaca/jsonmend) · [mcpcheck](https://github.com/cacawaca/mcpcheck) · [mdchunk](https://github.com/cacawaca/mdchunk) · [minieval](https://github.com/cacawaca/minieval) · [sturdyfetch](https://github.com/cacawaca/sturdyfetch) |
| **Text and data** | [csvpeek](https://github.com/cacawaca/csvpeek) · [deslop](https://github.com/cacawaca/deslop) · [i18ngap](https://github.com/cacawaca/i18ngap) · [keepaccents](https://github.com/cacawaca/keepaccents) · [readmeproof](https://github.com/cacawaca/readmeproof) · [texttraps](https://github.com/cacawaca/texttraps) · [srtcheck](https://github.com/cacawaca/srtcheck) |
<!-- /family -->

## License

MIT
