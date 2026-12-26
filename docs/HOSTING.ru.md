# Как выложить свой сайт

[English](HOSTING.md)

`npm run build` складывает в `dist` обычные файлы. Их можно отдать любому хостингу: базы данных и своего сервера не нужно.

## GitHub Pages

Откройте в репозитории Settings, Pages и выберите Source: GitHub Actions. После каждого изменения в ветке `main` сайт обновится сам.

## Vercel и Netlify

Подключите репозиторий, папка для публикации `dist`. Заголовки уже описаны в [vercel.json](../vercel.json) и [public/_headers](../public/_headers).

## Cloudflare Pages

Не принимает файлы больше 25 МБ, а LibreOffice весит 47 и 27 МБ. Всё остальное там работает.

## Свой сервер

Отдавайте страницы с такими заголовками:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Они нужны, чтобы открывались Word и Excel. Если менять заголовки нельзя, программа подставит их сама. Для этого сайт должен открываться по HTTPS.

## Адрес сайта в письмах

В письмах с просьбой подписать, отправленных из программы для Windows, есть ссылка на сайт. При сборке выпуска его адрес берётся из GitHub Pages. Если сайт лежит в другом месте, добавьте адрес в переменную репозитория `SITE_URL`: Settings, Secrets and variables, Actions, Variables.
