# Формы

`v-model` связывает `input`, `textarea` или `select` с полем из `state()`. Браузер сразу меняет черновик, а сервер применяет правки перед вызовом обработчика экшна.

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

`await $validate(schema, value)` проверяет входные данные и возвращает типизированное значение после преобразований схемы. Подойдёт Zod 4 или другая библиотека с поддержкой Standard Schema. Для примера установите Zod командой `npm install zod`. [Спецификация Standard Schema](https://standardschema.dev/)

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

Вызывайте `$validate()` перед записью данных. Если проверка не проходит, экшн прерывается. Сервер возвращает `422` с новой разметкой и ошибками, а браузер сохраняет введённые значения.

В `$errors` каждому пути схемы соответствует массив сообщений. Например, `$errors.name` относится к полю верхнего уровня, а `$errors['profile.email']` и `$errors['items.0.name']` — к вложенному полю и элементу массива. Ошибки без пути доступны через `$errors['']`. Следующий именованный экшн из обработчика Vue очищает предыдущие сообщения. Фоновые запросы от `v-poll`, `v-intersect` и подписок `on()` сохраняют их. Сетевые и другие ошибки запроса доступны через [`$request.error`](actions.md#состояние-запроса).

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

`.live` синхронизирует правку в привязанном поле. Например, для `profile.name` с `v-model.live` модуль отправит новое имя, а правка `profile.bio` с обычным `v-model` дождётся серверного экшна. Если пользователь запускает экшн до окончания задержки, модуль отменяет отложенную синхронизацию и отправляет текущие значения вместе с экшном.

## Поля и модификаторы

| Синтаксис | Поведение |
| --- | --- |
| `v-model` | Записывает значение в черновик. |
| `v-model.trim` | Обрезает пробелы по правилам Vue. |
| `v-model.number` | Преобразует числовой ввод по правилам Vue. |
| `v-model.lazy` | Обновляет модель по `change`. |
| `v-model.live` | Синхронизирует изменённое поле после стандартной задержки. |
| `v-model.live.debounce.500ms` | Синхронизирует поле через 500 мс. |

Модуль использует нативные модели Vue для текстовых и числовых полей, checkbox, radio, `textarea` и `select`, включая `multiple`. Для файлов привяжите [`upload()`](uploads.md) к `v-model` у поля `type="file"`.

Порядок применения изменений и серверного рендера описан в разделе [Цикл обновления](lifecycle.md).
