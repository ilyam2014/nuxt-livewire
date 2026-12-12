# Тестирование серверных компонентов

`mountServerComponent()` из `nuxt-livewire/testing` рендерит серверный компонент в Node.js. Каждый вызов создаёт отдельный экземпляр. Экшны проходят через тот же обработчик Nitro, что и в браузере. Тесты работают без сетевого порта и без Playwright.

## Первый тест

Предположим, что в приложении есть `app/components/Counter.server.vue`.

```vue
<script setup lang="ts">
const count = state(0)

function increment(amount: number) {
  count.value += amount
}
</script>

<template>
  <button @click="increment(1)">Счётчик: {{ count }}</button>
</template>
```

Создайте файл `tests/counter.test.mjs`.

```js
import test from 'node:test'
import { mountServerComponent } from 'nuxt-livewire/testing'

test('счётчик сохраняет значение между запросами', async () => {
  const counter = await mountServerComponent('Counter')
  counter.assertState('count', 0)
  await counter.call('increment', 2)
  await counter.call('increment', 3)
  counter.assertState('count', 5).assertSee('Счётчик: 5')
})
```

В корне приложения соберите Nuxt с целью `standard` и запустите тест.

```sh
npx nuxt build --target standard
node --test tests/counter.test.mjs
```

Тест загружает сборку из `.output`. Повторяйте сборку после изменений приложения. Перед деплоем соберите проект снова с обычной целью развёртывания.

## Параметры монтирования

Используйте имя зарегистрированного компонента Nuxt. Для серверных страниц укажите `page_` перед именем маршрута и передайте соответствующий URL.

```js
const page = await mountServerComponent('page_data', {
  rootDir: 'playground',
  url: '/data?page=4&q=Alice',
})
page.assertState('page', 4).assertState('search', 'Alice')
await page.set('search', 'Bob').call('filterUsers')
page.assertState('page', 1)
```

| Параметр | Назначение |
| --- | --- |
| `rootDir` | Корень приложения Nuxt. По умолчанию используется текущий каталог. |
| `props` | Входные данные `defineProps()` в формате JSON. |
| `url` | Путь страницы с query-параметрами для `urlState()`. |
| `baseURL` | Префикс маршрутов приложения, если задан `app.baseURL`. |
| `cookies` | `Map<string, string>` для передачи cookie между запросами и повторными монтированиями. |
| `headers` | Заголовки для каждого запроса, например тестовый cookie. |

Тесты выполняют настоящий серверный код. Подключайте тестовую базу и подменяйте внешние сервисы до первого монтирования. Экземпляры хранят разные снимки, но используют одну базу в пределах приложения.

## Формы, файлы и события

```js
const form = await mountServerComponent('page_activity', {
  rootDir: 'playground',
  url: '/activity',
})
await form.set('message', '  ').call('publish')
form.assertStatus(422).assertHasErrors('message').assertNotDispatched('message-published')

await form.set('message', '  Привет  ').call('publish')
form.assertHasNoErrors().assertDispatched('message-published', 'Привет')

const summary = await mountServerComponent('ActivitySummary', { rootDir: 'playground' })
await summary.dispatch('message-published', 'Привет')
summary.assertState('received', 1).assertSee('Привет')
```

| Метод | Поведение |
| --- | --- |
| `set(path, value)` | Меняет черновик. Вложенные поля задаются через точку, например `editForm.name` и `items.0.title`. |
| `attach(name, ...files)` | Прикрепляет объекты `File` к полю `upload()` для следующего экшна. |
| `await call(action, ...args)` | Отправляет правки и файлы, выполняет именованный экшн и обновляет результат. |
| `await sync(path, value)` | Синхронизирует поле `v-model.live`, сохраняя остальные правки в черновике. |
| `await dispatch(name, ...args)` | Вызывает обработчики входящего события текущего экземпляра. |
| `get(path)`, `assertState(path, expected)` | Читают и проверяют подтверждённое серверное состояние. |
| `assertSee(text)`, `assertDontSee(text)` | Проверяют текст серверного HTML с декодированными сущностями и нормализованными пробелами. |
| [`await callInIsland(name, action, ...args)`](islands.md) | Вызывает экшн в именованном фрагменте. Для проверки доступны HTML фрагмента и общее состояние компонента. |
| `assertIsland(name)` | Проверяет имя острова в ответе. Свойство `component.island` содержит это имя только при частичном рендере. |
| `assertStreamed(name, chunks?)` | Проверяет отправку в канал и при указании массива сравнивает строки в порядке отправки. В `component.streams` доступны все фрагменты последнего вызова с полями `name`, `content`, `replace`. |
| `assertRedirect(url?)` | Проверяет переход. В `component.redirect` доступны `url`, `replace` и `external`. |
| `assertFileDownloaded(name, content?, type?)` | Сравнивает имя, содержимое и MIME-тип. В `component.download.bytes` доступен `Buffer`. |
| `assertRenderless()` | Проверяет отсутствие HTML в последнем ответе. `html` и `text` сохраняют предыдущую разметку. |
| `assertStatus(code)` | Проверяет статус ответа. Ошибки валидации возвращают 422. Другие неуспешные запросы выбрасывают исключение. |
| `assertHasErrors(...fields)`, `assertHasNoErrors()` | Проверяют наличие ошибок для полей или отсутствие ошибок. |
| `assertDispatched(name, ...args)`, `assertNotDispatched(name)` | Проверяют исходящие события последнего ответа. Без аргументов события проверяется только имя. |

Для собственных проверок доступны `html`, `text`, `status`, `errors` и `events`. Методы проверок возвращают экземпляр, поэтому их можно объединять в цепочки.

Состояние считывается из контекста запроса внутри процесса. Даже если поле доступно только на сервере, тест может проверить его через `assertState()`. Метод `set()` принимает только поля, открытые для правок из браузера. Для статического компонента без интерактивных привязок доступны проверки HTML.

## Сессия между монтированиями

Передайте один `Map` через `cookies`, чтобы имитировать повторное открытие компонента в том же браузере. Без этого параметра каждое монтирование получает отдельный набор cookie. Метод `set()` отклоняет изменения заблокированных полей. Читать их можно через `assertState()`.

```js
const cookies = new Map()
const page = await mountServerComponent('page_session', { url: '/session', cookies })
await page.set('note', 'Проверка').call('save')
page.assertState('saves', 1)

const other = await mountServerComponent('page_preferences', { url: '/preferences', cookies })
other.assertState('note', 'Проверка').assertState('saves', 1)
```

## Что проверять в браузере

В Node.js можно проверить, что отправитель создал событие, и отдельно вызвать подписчика. Вызовы через `$refs`, автоматическую доставку между экземплярами, колбэки `js()`, обновление DOM, таймеры `v-poll` и прокрутку с `v-intersect` проверяйте в браузере.

В репозитории модуля `npm run test:server` собирает playground и запускает серверные тесты. Команда `npm run test:browser` запускает браузерные тесты, а `npm test` выполняет обе группы последовательно.

Чтобы проверить [хранилище снимков](storage.md) с Redis, задайте `LIVEWIRE_TEST_REDIS_URL` перед запуском `npm run test:server`. Используйте отдельный тестовый Redis. Тесты проверяют блокировку через два независимых подключения, обработку исключений и запрет записи после потери блокировки. После проверки снимите переменную и пересоберите playground.
