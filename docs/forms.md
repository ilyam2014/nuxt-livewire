# Формы

Используйте обычный `v-model` на `input`, `textarea` и `select`, чтобы связать поле с `state()`. Обычная модель сразу меняет черновик в браузере. При серверном экшне модуль применяет черновик перед запуском обработчика.

## Отправка формы

В примере обработчик получает текст из `entry.value`, добавляет его в массив на сервере и очищает поле.

```vue
<script setup lang="ts">
const entry = state('')
const entries = state<{ id: string, text: string }[]>([])

function addEntry() {
  if (!entry.value) return

  entries.value.push({ id: crypto.randomUUID(), text: entry.value })
  entry.value = ''
}
</script>

<template>
  <section>
    <form @submit.prevent="addEntry">
      <label>
        Запись
        <input v-model.trim="entry">
      </label>
      <button type="submit">Добавить</button>
    </form>

    <ul>
      <li v-for="item in entries" :key="item.id">{{ item.text }}</li>
    </ul>
  </section>
</template>
```

`v-model="entry"` и `v-model="$state.entry"` привязываются к одному полю. Для объектов можно указать вложенный путь, например `v-model="profile.name"` для `const profile = state({ name: '' })`.

## Серверная валидация

`await $validate(schema, value)` проверяет данные и возвращает типизированный результат с преобразованиями из схемы. Схема должна поддерживать [Standard Schema](https://standardschema.dev/), например Zod 4. Для примера установите `npm install zod` в приложении.

```vue
<script setup lang="ts">
import { z } from 'zod'

const form = state({ name: '' })
const savedName = state('')
const schema = z.object({ name: z.string().trim().min(1, 'Введите имя.') })

async function save() {
  const { name } = await $validate(schema, form.value)
  savedName.value = name
}
</script>

<template>
  <section>
    <form novalidate @submit.prevent="save">
      <label>
        Имя
        <input v-model="form.name" :aria-invalid="!!$errors.name?.[0]">
      </label>
      <p v-if="$errors.name?.[0]" role="alert">{{ $errors.name[0] }}</p>
      <button type="submit" :disabled="$request.pending">Сохранить</button>
    </form>
    <p>{{ savedName }}</p>
  </section>
</template>
```

При ошибке `$validate()` прерывает экшн. Сервер возвращает `422` с обновлённой разметкой и ошибками, а значения в полях сохраняются. `$errors` содержит массив сообщений для каждого пути схемы: `$errors.name`, `$errors['profile.email']`, `$errors['items.0.name']`. Ошибки без пути доступны через `$errors['']`, а следующий именованный экшн очищает предыдущие сообщения. Вызывайте `$validate()` перед записью данных. Сетевые и другие ошибки запроса доступны через [`$request.error`](actions.md#состояние-запроса).

## Синхронизация во время ввода

Добавьте `.live`, чтобы модуль автоматически отправлял правки этого поля. По умолчанию запрос уходит через **150 мс** после последнего изменения модели. Например, `.live.debounce.500ms` увеличивает задержку до **500 мс**.

```vue
<script setup lang="ts">
const note = state('')
const noteOnServer = computed(() => note.value)
</script>

<template>
  <section>
    <label>
      Заметка
      <input v-model.live.debounce.500ms="note">
    </label>
    <p>Значение на сервере: {{ noteOnServer || '—' }}</p>
  </section>
</template>
```

Изменение `.live` отправляет путь этой модели. Например, изменение `profile.name` синхронизирует имя, а черновик `profile.bio` с обычным `v-model` дождётся серверного экшна. Когда пользователь запускает экшн до окончания задержки, отложенная синхронизация отменяется, а текущие значения отправляются с экшном.

## Поля и модификаторы

| Синтаксис | Поведение |
| --- | --- |
| `v-model` | Записывает значение в черновик. |
| `v-model.trim` | Обрезает пробелы по правилам Vue. |
| `v-model.number` | Преобразует числовой ввод по правилам Vue. |
| `v-model.lazy` | Обновляет модель по `change`. |
| `v-model.live` | Синхронизирует изменённое поле после стандартной задержки. |
| `v-model.live.debounce.500ms` | Синхронизирует поле через 500 мс. |

Модуль использует нативные модели Vue для текстовых и числовых полей, checkbox, radio, `textarea` и `select`, включая `multiple`. Файлы требуют отдельной загрузки. Описанные модификаторы синхронизации относятся к нативным полям в серверном шаблоне.

Порядок применения изменений и серверного рендера описан в разделе [Цикл обновления](lifecycle.md).
