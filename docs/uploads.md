# Загрузка файлов

Объявите `upload()` в `<script setup>` серверного компонента и привяжите результат к `v-model` у `<input type="file">`. Добавьте `multiple`, чтобы разрешить выбор нескольких файлов.

```vue
<script setup lang="ts">
import { z } from 'zod'

const attachments = upload()
const uploadedNames = state<string[]>([])
const schema = z.object({
  attachments: z.array(z.file().max(2 * 1024 * 1024)).min(1),
})

async function submitFiles() {
  const { attachments: files } = await $validate(schema, { attachments: attachments.value })
  uploadedNames.value = files.map(file => file.name)
}
</script>

<template>
  <section>
    <form @submit.prevent="submitFiles">
      <label>
        Вложения
        <input v-model="attachments" type="file" multiple>
      </label>
      <button type="submit" :disabled="$request.pending">Отправить</button>
    </form>
    <p v-if="$errors.attachments?.[0]" role="alert">{{ $errors.attachments[0] }}</p>
    <p v-if="$request.error" role="alert">{{ $request.error }}</p>
    <ul>
      <li v-for="(name, index) in uploadedNames" :key="index">{{ name }}</li>
    </ul>
  </section>
</template>
```

Выбор файлов происходит в браузере. Следующий именованный экшн из `@submit`, `@click` или другого обработчика Vue того же экземпляра отправляет файлы в `multipart/form-data` вместе с другими изменениями формы. Фоновые запросы от `v-poll`, `v-intersect` и подписок `on()` оставляют файлы в браузере. У файлового поля один формат привязки — `v-model` без модификаторов.

В обработчике `attachments.value` содержит массив стандартных объектов `File`. Для одного файла используйте `attachments.value[0]`. Обработайте или сохраните содержимое во время экшна. В снимке компонента можно хранить имена, идентификаторы или другие метаданные.

Модуль принимает до 10 файлов общим размером до 10 МиБ за запрос. Используйте [серверную валидацию](forms.md#серверная-валидация), чтобы задать ограничения для конкретной формы. При успехе файловое поле очищается, а при ошибке проверки выбор сохраняется для повторной отправки.
