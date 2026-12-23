# cachebreak

![cachebreak: почему не срабатывает кэш промптов](docs/cover.svg)

**Кэширование промптов должно экономить деньги, но `cache_read_input_tokens` остаётся нулём, и непонятно почему.**

[English version](README.md)

Провайдер может повторно использовать начало промпта, только пока оно совпадает полностью. Часы в системном промпте, переставленный инструмент, исправленное старое сообщение - и всё, что дальше, обрабатывается и оплачивается заново. cachebreak сравнивает отправленные запросы и показывает первое место, где они расходятся.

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

Инструмент работает с сохранёнными телами запросов: без ключа и сети, данные не покидают компьютер.

## Запуск

```bash
npx github:cacawaca/cachebreak first.json second.json third.json   # в том порядке, в каком их отправляли
npx github:cacawaca/cachebreak log.jsonl                           # несколько запросов в одном файле
npx github:cacawaca/cachebreak request.json                        # один запрос: поиск типичных причин промаха
```

Запрос - это JSON-тело, которое вы отправляете в Anthropic Messages API либо в Chat Completions или Responses API от OpenAI. Его можно записать в лог из своего кода или направить приложение на [fakellm](https://github.com/cacawaca/fakellm) и сохранить его `/__requests`.

## Что видно при сравнении

- Первое отличие в том порядке, в каком читает провайдер: инструменты, системный промпт, сообщения. С путём, номером символа и окружающим текстом.
- Что это за изменение: время, дата, идентификатор, пробелы, переставленные или пропавшие инструменты, другой порядок ключей в схеме, переписанная история.
- Настройки, которые сбивают кэш, не меняя текста: `model`, `tool_choice`, `thinking`, effort, `speed` и картинки у Anthropic; `model`, формат ответа, reasoning effort, verbosity и ещё несколько у OpenAI.
- Для Anthropic - можно ли вообще найти запись в кэше. Записи появляются только на `cache_control`, а каждая отметка просматривает 20 блоков назад. cachebreak следует этим правилам и подсказывает, куда поставить отметку.

Новый вопрос после того же начала или другой разговор с тем же системным промптом ошибкой не считается.

## Что видно в одном запросе

| Правило | Что значит |
| :- | :- |
| `volatile-timestamp`, `volatile-date`, `volatile-uuid`, `volatile-id` | в инструментах или системном промпте значение, похожее на только что созданное |
| `no-breakpoint` | в запросе к Anthropic нет ни одного `cache_control` |
| `too-many-breakpoints`, `ttl-order`, `ttl-conflict`, `bad-breakpoint` | отметки, которые API отвергнет или не сможет использовать |
| `below-minimum` | промпт явно слишком короткий для этой модели (заметка) |
| `late-instructions` | OpenAI начиная с GPT-6.2: `instructions` стоит после ввода и не кэшируется (заметка) |

## Параметры

`--lint` проверяет каждый запрос отдельно, `--provider anthropic|openai` нужен, если по запросу не понять, чей он, `--ignore правило,правило` отключает правила, `--json` - для скриптов. Код возврата: 0 - кэш может работать, 1 - найден разрыв или причина промаха, 2 - неверный вызов.

## Ограничения

- cachebreak видит запросы, а не сам кэш. Запись могла устареть, запросы могли уйти одновременно или в разные workspace.
- Токены - оценка: байты UTF-8 / 4 и 1500 на каждую картинку или документ. Она годится для сравнения, но не для расчёта счёта.
- Часть эффектов зависит от модели. Для `thinking` и effort cachebreak считает, что инструменты и системный промпт остаются в кэше, и предупреждает, что так не на всех моделях. Включение веб-поиска или цитат видно только как изменённый инструмент или блок.
- Для OpenAI показывается общее начало, но не точное число токенов из кэша. Историю, которая хранится на сервере (`previous_response_id`), инструмент не видит.
- Проверки одного запроса - эвристики: они скорее что-то пропустят, чем поднимут ложную тревогу. Сравнение двух запросов надёжнее.
- Правила сверены 22.12.2026: [кэширование у Anthropic](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) и [у OpenAI](https://developers.openai.com/api/docs/guides/prompt-caching).

## Похожее

Оба провайдера теперь сами умеют объяснять промахи: [cache diagnostics у Anthropic](https://platform.claude.com/docs/en/build-with-claude/cache-diagnostics) и [у OpenAI](https://developers.openai.com/api/docs/guides/prompt-caching/diagnostics). Они знают, что на самом деле было на сервере, поэтому для живых запросов берите их. Они называют изменившуюся часть (система, инструменты, сообщения), а cachebreak показывает сами символы, работает офлайн со старыми запросами и может охранять промпты в CI.

## Лицензия

<!-- family -->
## Другие инструменты

Маленькие, без зависимостей, каждый делает одно дело.

| | |
| :- | :- |
| **Экономия токенов** | [bigreads](https://github.com/cacawaca/bigreads) · [codeskim](https://github.com/cacawaca/codeskim) · [ctxbill](https://github.com/cacawaca/ctxbill) · [jsonslim](https://github.com/cacawaca/jsonslim) · [schemabrief](https://github.com/cacawaca/schemabrief) · [abbench](https://github.com/cacawaca/abbench) |
| **Дизайн** | [a11ypeek](https://github.com/cacawaca/a11ypeek) · [contrastfix](https://github.com/cacawaca/contrastfix) · [darkgap](https://github.com/cacawaca/darkgap) · [design-direction](https://github.com/cacawaca/design-direction) · [huekit](https://github.com/cacawaca/huekit) · [offgrid](https://github.com/cacawaca/offgrid) · [sloplook](https://github.com/cacawaca/sloplook) · [spriteproof](https://github.com/cacawaca/spriteproof) |
| **Безопасность** | [hiddenink](https://github.com/cacawaca/hiddenink) · [redactpipe](https://github.com/cacawaca/redactpipe) · [skillguard](https://github.com/cacawaca/skillguard) · [staylane](https://github.com/cacawaca/staylane) |
| **Код и агенты** | [shiftbook](https://github.com/cacawaca/shiftbook) · [agentsync](https://github.com/cacawaca/agentsync) · [diffdesk](https://github.com/cacawaca/diffdesk) · [envgap](https://github.com/cacawaca/envgap) · [ghostimport](https://github.com/cacawaca/ghostimport) · [handoff](https://github.com/cacawaca/handoff) · [lazyscan](https://github.com/cacawaca/lazyscan) · [realapi](https://github.com/cacawaca/realapi) · [truexit](https://github.com/cacawaca/truexit) · [winwise](https://github.com/cacawaca/winwise) |
| **Разработка ИИ-приложений** | [anytoken](https://github.com/cacawaca/anytoken) · [fakellm](https://github.com/cacawaca/fakellm) · [jsonmend](https://github.com/cacawaca/jsonmend) · [mcpcheck](https://github.com/cacawaca/mcpcheck) · [mdchunk](https://github.com/cacawaca/mdchunk) · [minieval](https://github.com/cacawaca/minieval) · [sturdyfetch](https://github.com/cacawaca/sturdyfetch) |
| **Тексты и данные** | [csvpeek](https://github.com/cacawaca/csvpeek) · [deslop](https://github.com/cacawaca/deslop) · [i18ngap](https://github.com/cacawaca/i18ngap) · [keepaccents](https://github.com/cacawaca/keepaccents) · [readmeproof](https://github.com/cacawaca/readmeproof) · [texttraps](https://github.com/cacawaca/texttraps) · [srtcheck](https://github.com/cacawaca/srtcheck) |
<!-- /family -->

MIT
