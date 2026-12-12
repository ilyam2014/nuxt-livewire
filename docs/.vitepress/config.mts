import { defineConfig } from 'vitepress'

export default defineConfig({
  lang: 'ru',
  title: 'nuxt-livewire',
  description: 'Документация по интерактивным серверным компонентам и страницам Nuxt',
  base: '/nuxt-livewire/',
  rewrites: { 'README.md': 'index.md' },
  themeConfig: {
    nav: [
      { text: 'Обзор', link: '/' },
      { text: 'Быстрый старт', link: '/quickstart' },
    ],
    sidebar: [
      {
        text: 'Начало работы',
        items: [
          { text: 'Обзор', link: '/' },
          { text: 'Быстрый старт', link: '/quickstart' },
          { text: 'Компоненты и страницы', link: '/components' },
        ],
      },
      {
        text: 'Основы',
        items: [
          { text: 'Состояние', link: '/state' },
          { text: 'Экшны и события', link: '/actions' },
          { text: 'Формы', link: '/forms' },
          { text: 'Загрузка файлов', link: '/uploads' },
          { text: 'Пагинация', link: '/pagination' },
          { text: 'Частичный рендер', link: '/islands' },
          { text: 'Вложенные компоненты', link: '/nesting' },
          { text: 'Отложенная загрузка', link: '/nesting#отложенная-загрузка' },
          { text: 'Тестирование', link: '/testing' },
        ],
      },
      {
        text: 'Справочник',
        items: [
          { text: 'Директивы шаблона', link: '/directives' },
          { text: 'Цикл обновления', link: '/lifecycle' },
          { text: 'Хранилище снимков', link: '/storage' },
        ],
      },
    ],
    outline: { label: 'На этой странице' },
    sidebarMenuLabel: 'Разделы',
    returnToTopLabel: 'Наверх',
    darkModeSwitchLabel: 'Тема',
    skipToContentLabel: 'К содержимому',
    notFound: {
      title: 'Страница не найдена',
      quote: '',
      linkText: 'К обзору',
      linkLabel: 'Вернуться к обзору документации',
    },
    docFooter: { prev: 'Назад', next: 'Далее' },
    search: {
      provider: 'local',
      options: {
        translations: {
          button: { buttonText: 'Поиск', buttonAriaLabel: 'Поиск по документации' },
          modal: {
            displayDetails: 'Показать подробности',
            resetButtonTitle: 'Очистить поиск',
            backButtonTitle: 'Назад',
            noResultsText: 'Результаты не найдены',
            footer: { selectText: 'выбрать', navigateText: 'перейти', closeText: 'закрыть' },
          },
        },
      },
    },
  },
})
