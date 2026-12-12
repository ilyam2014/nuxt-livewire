# nuxt-livewire

## Русский

Экспериментальный модуль для интерактивных серверных компонентов и страниц `.server.vue` в Nuxt 5. Вдохновлён Laravel Livewire.

[Документация](docs/README.md) · [Быстрый старт](docs/quickstart.md)

- `state()` хранит состояние компонента. `$state` меняет черновик в браузере, а серверный экшн применяет изменения.
- [`lockedState()` и `sessionState()`](docs/state.md) защищают поля от правок из браузера и сохраняют значения между переходами и перезагрузками.
- [Хранилище снимков](docs/storage.md) поддерживает память процесса и Nitro Storage. Для нескольких процессов можно подключить общий Redis.
- Именованные обработчики событий выполняются на сервере. `js()` запускает колбэк в браузере после экшна.
- [Серверные хуки](docs/lifecycle.md) управляют инициализацией и обновлением состояния. [`dispatch()` и `on()`](docs/actions.md) связывают серверные компоненты на странице.
- [`action()`](docs/actions.md) настраивает параллельный запуск и пропуск рендера. [`$refs`](docs/nesting.md) вызывает экшны дочерних серверных компонентов.
- [`defineModel()`](docs/nesting.md) связывает дочерний серверный компонент с родителем через `v-model` и `v-model.live`.
- [`v-island`](docs/islands.md) обновляет выбранный фрагмент серверного шаблона и пропускает рендер соседних блоков.
- [`stream()` и `v-stream`](docs/actions.md#потоковая-передача) выводят текст по частям во время выполнения экшна.
- [`redirect()` и `download()`](docs/actions.md) позволяют перейти на другую страницу или скачать файл после серверного экшна.
- [`v-init`, `v-confirm`, `v-offline` и `v-ignore`](docs/directives.md) управляют запуском при монтировании, подтверждением, отображением без сети и сохранением DOM.
- [`v-intersect` и `v-poll`](docs/directives.md) вызывают экшны при появлении элемента в окне браузера и по таймеру.
- `$request` показывает состояние запроса. `$validate()` проверяет данные по схеме, а `$errors` содержит ошибки по полям.
- `v-model` отправляет изменения с ближайшим экшном. `v-model.live.debounce.500ms` синхронизирует поле автоматически после паузы.
- `v-for` обновляет HTML-строки из реактивного состояния в браузере.
- [Отложенная загрузка](docs/nesting.md) запускает серверный компонент при попадании в область видимости (`lazy`) или после первой отрисовки страницы (`defer`).
- Nuxt рендерит вложенный `.vue` на сервере, а привязка вроде `:entry="$state.entry"` обновляет пропс в браузере. С `client-only` или суффиксом `.client.vue` компонент монтируется только в браузере. Пока он загружается, сервер может вывести слот `#fallback`.

## English

An experimental Nuxt 5 module for interactive `.server.vue` components and pages, inspired by Laravel Livewire.

[Documentation (Russian)](docs/README.md) · [Quickstart (Russian)](docs/quickstart.md)

- `state()` holds component state. `$state` edits a browser draft that the next server action applies.
- `lockedState()` prevents client writes. `sessionState()` persists values across navigation and reloads in the same browser session.
- Snapshots use process memory by default. Configure Nitro Storage with Redis to share snapshots and locks across workers.
- Named event handlers run on the server. `js()` runs a browser callback after the action.
- Server hooks handle initialization and state updates. `dispatch()` and `on()` connect server components on the same page.
- `action()` supports parallel execution and skipping renders. `$refs` calls actions on child server components.
- `defineModel()` supports two-way bindings between server components with `v-model` and `v-model.live`.
- `v-island` renders only the selected server template fragment and keeps neighboring DOM nodes in place.
- `stream()` sends text chunks to `v-stream` during an action. Use `v-stream.replace` for progress updates.
- Use `redirect()` to navigate or `download()` to send a file after a successful action.
- `v-init`, `v-confirm`, `v-offline` and `v-ignore` handle initialization, confirmation, offline UI and DOM preservation.
- `v-intersect` and `v-poll` trigger actions on viewport changes and at regular intervals.
- `$request` exposes request status. `$validate()` validates input against a schema, and `$errors` holds field errors.
- `v-model` syncs changes on the next action. `v-model.live.debounce.500ms` syncs the field automatically after a pause.
- `v-for` updates HTML rows from reactive state in the browser.
- Load server components on visibility (`lazy`) or after the first paint (`defer`). Supply an optional `#fallback` slot while waiting.
- A nested `.vue` receives prop updates from bindings such as `:entry="$state.entry"` immediately in the browser. It renders on the server by default. Use `client-only` or the `.client.vue` suffix to mount it in the browser and `#fallback` to provide a placeholder.

## Установка / Installation

Node.js `^22.22.0`, `^24.15.0` or `>=26.0.0`.

В приложении Nuxt 5 с Nitro 3 / In a Nuxt 5 app with Nitro 3:

```sh
npm install nuxt-livewire
```

`nuxt.config.ts`

```ts
export default defineNuxtConfig({
  modules: ['nuxt-livewire'],
})
```

## Локальный запуск / Run locally

```sh
npm ci
npm run dev
```

Откройте / Open [playground](http://127.0.0.1:3000/).

В Windows PowerShell можно использовать `npm.cmd`. In Windows PowerShell, you can use `npm.cmd`.

## Тесты / Tests

[Серверные тесты](docs/testing.md) через `nuxt-livewire/testing` работают без браузера. Run server component tests without a browser:

```sh
npm run test:server
```

Все тесты, включая браузерные / Full suite including browser tests:

```sh
npx playwright install chromium
npm test
```

Для установленного Google Chrome задайте `BROWSER_CHANNEL=chrome`. To use an existing Google Chrome installation, set `BROWSER_CHANNEL=chrome`.

## Сайт документации / Documentation site

[Открыть документацию / Browse the documentation](https://ilyam2014.github.io/nuxt-livewire/)

```sh
npm run docs:dev
npm run docs:build
```

Исходники сайта находятся в `docs/`, готовая сборка — в `docs/.vitepress/dist/`.
The site uses the Markdown in `docs/` and builds to `docs/.vitepress/dist/`.
