# Пагинация

`paginate(total, page, perPage = 10)` вычисляет параметры страницы по общему числу записей. Сначала получите число записей с нужными фильтрами, затем используйте `limit` и `offset` в запросе за строками.

```vue
<script setup lang="ts">
const entries = Array.from({ length: 42 }, (_, index) => `Запись ${index + 1}`)
const page = urlState('page', 1)
const pagination = computed(() => paginate(entries.length, page.value, 10))
const rows = computed(() => {
  const { offset, limit } = pagination.value
  return entries.slice(offset, offset + limit)
})

function previousPage() {
  page.value = pagination.value.page - 1
}

function nextPage() {
  page.value = pagination.value.page + 1
}
</script>

<template>
  <section>
    <ul>
      <li v-for="row in rows" :key="row">{{ row }}</li>
    </ul>
    <nav aria-label="Страницы">
      <button type="button" :disabled="!pagination.hasPrevious" @click="previousPage">Назад</button>
      <span>{{ pagination.page }} из {{ pagination.pageCount }}</span>
      <button type="button" :disabled="!pagination.hasNext" @click="nextPage">Далее</button>
    </nav>
  </section>
</template>
```

| Поле | Значение |
| --- | --- |
| `page` | Номер страницы в диапазоне от 1 до `pageCount`. |
| `pageCount` | Количество страниц. Пустая выдача имеет одну страницу без записей. |
| `limit` | Число записей на страницу. |
| `offset` | Число записей перед текущей страницей. |
| `hasPrevious`, `hasNext` | Доступность соседних страниц. |

Используйте [`urlState('page', 1)`](state.md#состояние-в-url), чтобы номер страницы сохранялся в ссылке. При изменении фильтра присвойте `page.value = 1` в том же экшне.
