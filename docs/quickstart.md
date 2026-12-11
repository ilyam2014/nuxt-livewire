# Быстрый старт

В этом примере `@click` запускает серверный обработчик, который увеличивает счётчик. Браузер показывает новое число после ответа сервера.

## Подключение модуля

В локальной копии репозитория `nuxt-livewire` выполните `npm ci`. Затем из каталога приложения Nuxt 5 с Nitro 3 установите модуль. Если репозиторий лежит в другом каталоге, подставьте его путь.

```sh
npm install -D --install-links ../nuxt-livewire
```

Добавьте пакет в массив `modules` в `nuxt.config.ts`.

```ts
export default defineNuxtConfig({
  modules: ['nuxt-livewire'],
})
```

## Создание счётчика

Создайте `app/components/Counter.server.vue`.

```vue
<script setup lang="ts">
const count = state(0)

function increment() {
  count.value++
}
</script>

<template>
  <section>
    <p>Счётчик: {{ count }}</p>
    <button type="button" @click="increment">Увеличить</button>
  </section>
</template>
```

Выведите `<Counter />` на странице приложения. Nuxt зарегистрирует компонент по имени файла.

```vue
<template>
  <Counter />
</template>
```

Запустите приложение через `npm run dev`, откройте страницу со счётчиком и нажмите **Увеличить**. Браузер применит HTML, который сервер вернул после `increment`, и покажет `1`.

Дальше посмотрите [устройство серверных компонентов и страниц](components.md) или [работу с состоянием](state.md).
