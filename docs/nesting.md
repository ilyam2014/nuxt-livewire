# Вложенные компоненты

Серверный родитель может выводить обычные Vue-компоненты и другие `.server.vue`. Используйте стандартные привязки `:prop` и объявляйте входные данные через `defineProps()`.

## Реактивные пропсы

Обычный `.vue` получает начальные значения на сервере. После гидратации Vue в браузере передаёт новые значения из реактивных привязок. Отдельных настроек для каждого пропса не требуется.

```vue
<!-- EntryPreview.vue -->
<script setup lang="ts">
defineProps<{ entry: string }>()
</script>

<template>
  <p>Превью: <output>{{ entry || '—' }}</output></p>
</template>
```

```vue
<!-- EntryForm.server.vue -->
<script setup lang="ts">
import EntryPreview from './EntryPreview.vue'

const entry = state('')
</script>

<template>
  <section>
    <label>
      Запись
      <input v-model="entry">
    </label>
    <EntryPreview :entry="$state.entry" />
  </section>
</template>
```

При вводе `v-model` меняет `$state.entry`, а Vue передаёт значение в `EntryPreview`. Превью обновляется сразу без запроса. Когда привязка вычисляется только на сервере, новое значение становится доступно при следующем серверном рендере.

## Пропсы серверного компонента

Серверный дочерний компонент можно напрямую импортировать в родительский `.server.vue`. В этом примере `EntrySummary.server.vue` получает значение `entry` во время серверного рендера родителя.

```vue
<!-- EntrySummary.server.vue -->
<script setup lang="ts">
defineProps<{ entryCount: number, submittedEntry: string }>()
</script>

<template>
  <div>
    <p>Записей на сервере: {{ entryCount }}</p>
    <p>Полученная запись: {{ submittedEntry || '—' }}</p>
  </div>
</template>
```

```vue
<script setup lang="ts">
import EntrySummary from './EntrySummary.server.vue'

const entry = state('')
const entries = state<string[]>([])
const count = state(0)
const entryCount = computed(() => entries.value.length)

function increment() {
  count.value++
}
</script>

<template>
  <section>
    <label>
      Запись
      <input v-model="entry">
    </label>
    <button type="button" @click="increment">Увеличить ({{ count }})</button>
    <EntrySummary :entry-count="entryCount" :submitted-entry="entry" />
  </section>
</template>
```

Когда пользователь нажимает кнопку, экшн применяет черновик и сервер заново вычисляет пропсы `EntrySummary`. Так рядом с живым превью можно выводить последнее значение, полученное сервером.

## Компонент только для браузера

Чтобы отложить рендер до запуска Vue в браузере, добавьте `client-only` к тегу обычного компонента или используйте файл с суффиксом `.client.vue`. Слот `#fallback` задаёт начальную разметку и может содержать, например, текст или скелетон.

```vue
<EntryPreview client-only :entry="$state.entry">
  <template #fallback>
    <p>Загружаем превью…</p>
  </template>
</EntryPreview>
```

После монтирования компонент получает текущее значение из браузерного черновика. Для превью достаточно обычного `v-model` в родителе.
