# Частичный рендер с v-island

Разделите шаблон одного `.server.vue` на именованные фрагменты. При первом открытии страницы сервер рендерит весь компонент. При клике внутри острова он вычисляет только выбранную ветку шаблона и возвращает её HTML. Остальные фрагменты остаются в DOM.

```vue
<script setup lang="ts">
const visits = state(100)
const descending = state(false)
const names = ['Ada', 'Grace', 'Linus']

function refreshStats() {
  visits.value++
}

function sortUsers() {
  descending.value = !descending.value
}
</script>

<template>
  <main>
    <h1>Панель управления</h1>
    <button @click="refreshStats">Обновить всю панель</button>

    <template v-island="'statistics'">
      <h2>Статистика</h2>
      <p>Посещения за день — {{ visits }}</p>
      <button @click="refreshStats">Обновить статистику</button>
    </template>

    <template v-island="'users'">
      <h2>Пользователи</h2>
      <DashboardUsers :users="descending ? [...names].reverse() : names" />
      <button @click="sortUsers">Изменить порядок</button>
    </template>
  </main>
</template>
```

Обе кнопки обновления вызывают `refreshStats`. Кнопка в `statistics` обновит только статистику. Сервер пропустит рендер `DashboardUsers`. Кнопка в начале страницы обновит весь компонент, включая оба острова.

## Где выполнять дорогие операции

Общее состояние, очередь экшнов и хуки принадлежат компоненту. Верхний уровень `<script setup>` и `onRendering` выполняются и при частичном рендере. Если поместить туда запрос за списком пользователей, он выполнится и при обновлении статистики.

Для загрузки данных разместите отдельный `DashboardUsers.server.vue` внутри `users`. Для дорогих синхронных вычислений подойдёт `computed()`, если обращаться к нему только из нужного острова. Пример в playground на странице `/islands` показывает, вычислялась ли таблица при последнем рендере статистики.

## Границы островов

- Используйте уникальные статические имена. Поддерживаются `v-island="'statistics'"` и `v-island="statistics"`. Латинские буквы, цифры, дефис, точка и подчёркивание допустимы.
- Размещайте `<template v-island>` внутри постоянного HTML-контейнера, где допустим `<div style="display: contents">`. Модуль использует такой элемент для границы фрагмента.
- Помещайте `v-if` и `v-for` внутрь острова. Вложение островов одного компонента, повторяющиеся имена и динамические имена отклоняются при сборке.
- Вложенные `.server.vue` имеют отдельные снимки. Экшн таблицы обращается к самой таблице. Для обновления родительского острова вызывайте экшн родителя.
- Привязка `v-model.live` и автоматические экшны вроде `v-poll` обновляют остров, в котором находятся. Опция `render: false` по-прежнему пропускает рендер. Для одновременного выполнения независимых экшнов можно указать [`parallel: true`](actions.md#настроики-экшна).
- Серверный HTML за пределами острова дождётся следующего рендера своей области. Реактивные привязки браузера к общему состоянию и `$request` по-прежнему могут обновляться сразу.

## Проверка в тесте

```js
const page = await mountServerComponent('page_islands', { url: '/islands' })
await page.callInIsland('statistics', 'refreshStats')
page.assertIsland('statistics')
  .assertSee('Visits: 101')
  .assertDontSee('Dashboard')
  .assertState('visits', 101)
```

После `callInIsland()` свойства `html` и `text` содержат возвращённый фрагмент. Обычный `call()` вызывает экшн для всего компонента. См. [тестовый API](testing.md).
