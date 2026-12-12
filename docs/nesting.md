# Вложенные компоненты

Серверный родитель может выводить обычные Vue-компоненты и другие `.server.vue`. Используйте стандартные привязки `:prop` и объявляйте входные данные через `defineProps()`.

## Реактивные пропсы

Обычный `.vue` получает начальные значения пропсов на сервере. После гидратации Vue обновляет пропс в браузере при изменении реактивной привязки. Для этого достаточно обычного `:prop`.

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

## Двусторонний v-model

В родительском `.server.vue` привяжите поле состояния к серверному компоненту, зарегистрированному Nuxt. Пример использует автоподключение `LineEditor` из `app/components/LineEditor.server.vue`.

```vue
<script setup lang="ts">
const order = state({ title: 'Тетрадь', units: 2 })
const summary = state('')

function save() {
  summary.value = `${order.value.title} × ${order.value.units}`
}
</script>

<template>
  <main>
    <LineEditor v-model.live="order.units" v-model:title="order.title" />
    <button @click="save">Сохранить</button>
    <p>{{ summary }}</p>
  </main>
</template>
```

В дочернем компоненте объявите модели через `defineModel()`. Модель без имени получает `modelValue`, а `defineModel('title')` соответствует `v-model:title`.

```vue
<!-- app/components/LineEditor.server.vue -->
<script setup lang="ts">
const quantity = defineModel<number>({ default: 1 })
const title = defineModel<string>('title', { default: '' })

function add() {
  quantity.value++
}
</script>

<template>
  <section>
    <input v-model="title">
    <input v-model.number="quantity" type="number">
    <button @click="add">Добавить единицу</button>
  </section>
</template>
```

Черновики связаны в обе стороны. Если дочерний экшн `add` изменит количество, родитель получит новое значение. Если родитель сбросит `order`, поля редактора обновятся с сохранением его собственного состояния.

- С обычным `v-model` правка попадёт на сервер при следующем экшне соответствующего компонента.
- С `v-model.live` изменение из дочернего компонента автоматически синхронизирует указанный путь с сервером родителя. В примере изменение количества оставит несохранённое название в черновике до нажатия «Сохранить».
- Для серверной привязки используйте поле или путь в состоянии, статическое имя модели и при необходимости `.live`. Модификаторы ввода вроде `.number` указывайте на самом поле. Заблокированные поля не поддерживают двустороннюю связь.

Для `lazy` и `defer` связь устанавливается после появления дочернего компонента. Оставьте на его корневом элементе унаследованные атрибуты Vue, включая `data-livewire-models`.

## Отложенная загрузка

Укажите на зарегистрированном серверном компоненте один атрибут без значения. Он работает в обычном `.vue` и в `.server.vue`. Без атрибута Nuxt сразу рендерит дочерний компонент.

| Пример | Когда начинается загрузка |
| --- | --- |
| `<ReportCard lazy />` | Когда место для карточки впервые попадает в область видимости браузера. |
| `<ReportCard defer />` | После первой отрисовки страницы, даже если карточка находится за пределами экрана. |

```vue
<template>
  <main>
    <ReportCard defer :days="7">
      <template #fallback>
        <p>Загружаем сводку за неделю…</p>
      </template>
    </ReportCard>

    <ReportCard lazy :days="365" ref="annual">
      <template #fallback>
        <div style="min-height: 12rem">Здесь будет отчёт за год</div>
      </template>
    </ReportCard>
  </main>
</template>
```

Сервер сначала выводит только заглушку. Когда наступает время загрузки, браузер запрашивает остров Nuxt с пропсами. Только тогда выполняются `<script setup>` и `onInit` дочернего компонента. Пропсы проходят через браузер, поэтому используйте JSON-совместимые публичные данные. Для загрузки конфиденциальных данных проверьте доступ внутри компонента.

- Можно записать `v-lazy` и `v-defer` вместо `lazy` и `defer`. Режимы взаимоисключающие.
- Поддерживается один необязательный слот `#fallback` без параметров. Заранее задайте высоту заглушки, чтобы содержимое страницы не сдвигалось при загрузке.
- Если `IntersectionObserver` недоступен, `lazy` срабатывает после отрисовки. При ошибке запроса появляется кнопка `Retry`.
- Серверные экшны и `$refs` доступны после загрузки. Обновление родителя с теми же пропсами сохраняет экземпляр. Изменение пропсов загружает новый экземпляр. В списках задайте стабильный `:key`.
- Оба режима требуют JavaScript. Для контента, который должен быть виден сразу в исходном HTML, оставьте обычный серверный рендер. Для фонового экшна уже отрисованного компонента используйте [`v-init`](directives.md#инициализация-в-браузере).

В playground на `/loading` можно проверить прокрутку, обновление пропсов и обращение к загруженному компоненту через `$refs`. На `/loading-vue` два одинаковых счётчика загружаются независимо в обычной Vue-странице.

## Вызов дочернего экшна через $refs

Добавьте уникальный `ref` на дочерний серверный остров Nuxt. В дочернем компоненте можно открыть именованную функцию через `defineExpose({ add })`, даже если у неё нет собственной кнопки.

```vue
<!-- ActionCounter.server.vue -->
<script setup lang="ts">
const count = state(0)

function add(amount: number) {
  count.value += amount
}

defineExpose({ add })
</script>

<template>
  <output>{{ count }}</output>
</template>
```

```vue
<!-- Parent.server.vue -->
<script setup lang="ts">
function record() {
  $refs.secondary.add(1)
}
</script>

<template>
  <section>
    <ActionCounter ref="primary" />
    <ActionCounter ref="secondary" />
    <button @click="$refs.primary.add(2)">Прибавить два к первому</button>
    <button @click="record">Прибавить один ко второму</button>
  </section>
</template>
```

В обработчике шаблона и внутри `js()` браузер сразу отправляет запрос дочернему экземпляру. В серверном экшне родителя вызов ставится в очередь и передаётся браузеру после успешного ответа. Получить результат дочернего экшна синхронно в родителе нельзя.

Поиск ограничен прямыми дочерними серверными островами текущего экземпляра. При отсутствии ссылки или дубликатах браузер выведет предупреждение и пропустит вызов. Для повторяющихся компонентов задайте уникальный `:ref`. Вызывать можно зарегистрированные серверные экшны. Проверяйте аргументы и авторизацию так же, как при обычном `@click`.

## Компонент только для браузера

Для рендера только в браузере добавьте `client-only` к тегу обычного компонента или используйте суффикс `.client.vue`. До монтирования компонента сервер может вывести содержимое слота `#fallback`, например текст или скелетон.

```vue
<EntryPreview client-only :entry="$state.entry">
  <template #fallback>
    <p>Загружаем превью…</p>
  </template>
</EntryPreview>
```

После монтирования компонент получает текущее значение из браузерного черновика. Для превью достаточно обычного `v-model` в родителе.
