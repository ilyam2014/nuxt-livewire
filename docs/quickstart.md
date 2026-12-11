# Быстрый старт

Соберём счётчик, который изменяется на сервере и обновляет число на странице. В шаблоне кнопка вызывает обычную Vue-функцию через `@click`.

## Подключение модуля

Подготовьте приложение Nuxt 5 с Nitro 3. Модуль можно установить из локальной копии репозитория. Сначала выполните `npm ci` в репозитории `nuxt-livewire`, а затем установите пакет из своего приложения.

```sh
npm install -D --install-links ../nuxt-livewire
```

Укажите пакет в `nuxt.config.ts`.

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

Запустите приложение через `npm run dev`, откройте страницу со счётчиком и нажмите **Увеличить**. Модуль вызывает `increment` на сервере. В ответ браузер получает новый HTML компонента и обновляет число.

Дальше посмотрите [устройство серверных компонентов и страниц](components.md) или [работу с состоянием](state.md).
