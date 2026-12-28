# Host your own copy of the site

[Русский](HOSTING.ru.md)

`npm run build` puts plain files into `dist`. Any hosting can serve them: no database and no server of your own are needed.

## GitHub Pages

In the repository open Settings, Pages and choose Source: GitHub Actions. The site then updates after every change in the `main` branch.

Connecting your own domain takes five steps:

1. Prove that the domain is yours. In the settings of your GitHub profile open Pages, click Add a domain and add the `TXT` record GitHub shows you at your domain registrar. After that nobody else can open their site on your domain.
2. At the registrar, remove the records it has set up by itself and add your own. The domain itself needs four `A` records: `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`. Four more `AAAA` records are for IPv6: `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153`. For `www`, add one `CNAME` record that points to `name.github.io`.
3. In the repository open Settings, Pages and type the domain into Custom domain.
4. Once GitHub has checked the records and issued a certificate, turn on Enforce HTTPS on the same screen. It can take up to a day.
5. On the Actions tab, run the workflow named «Сайт» again: it rebuilds the pages with the new address for search engines.

The old address then leads to the new one. A browser keeps the files on the desk and the settings separately for each address, so the desk at the new one starts empty.

## Vercel and Netlify

Connect the repository, the output folder is `dist`. The headers are already described in [vercel.json](../vercel.json) and [public/_headers](../public/_headers).

## Cloudflare Pages

It does not accept files over 25 MB, and LibreOffice takes 47 and 27 MB. Everything else works there.

## Your own server

Serve the pages with these headers:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Word and Excel files need them. If you can’t change the headers, the app adds them itself, but then the site must be opened over HTTPS.

For a wrong address, answer with `404.html` and the code 404. GitHub Pages, Vercel and Netlify do this themselves. Build the site with its address in `SITE_URL`, otherwise that page loses its styles at addresses such as `/ru/old`.

## The address of the site in emails

Signature requests sent from the desktop app contain a link to the site. A release build takes the address from GitHub Pages. If the site is hosted elsewhere, add its address as a repository variable named `SITE_URL`: Settings, Secrets and variables, Actions, Variables.
