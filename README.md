# nuxt-livewire

## Русский

Экспериментальный модуль для интерактивных серверных компонентов `.server.vue` в Nuxt 5. Вдохновлён Laravel Livewire.

- `state()` хранит состояние компонента. `$state` меняет черновик в браузере, а серверный экшн применяет изменения.
- `v-model` отправляет изменения с ближайшим экшном. `v-model.live.debounce.500ms` синхронизирует поле автоматически после паузы.
- `v-for` обновляет HTML-строки из реактивного состояния в браузере. В playground есть примеры форм, списков и серверных экшнов.

## English

An experimental Nuxt 5 module for interactive `.server.vue` components, inspired by Laravel Livewire.

- `state()` holds component state. `$state` edits a browser draft that the next server action applies.
- `v-model` syncs changes on the next action. `v-model.live.debounce.500ms` syncs the field automatically after a pause.
- `v-for` updates HTML rows from reactive state in the browser. The playground demonstrates forms, lists, and server actions.

## Локальный запуск / Run locally

Node.js `^22.22.0`, `^24.15.0` or `>=26.0.0`.

```sh
npm ci
npm run dev
```

Откройте / Open [playground](http://127.0.0.1:3000/).

В Windows PowerShell можно использовать `npm.cmd`. In Windows PowerShell, you can use `npm.cmd`.
