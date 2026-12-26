# Contributing

[Русский](CONTRIBUTING.ru.md)

Found a bug, or is a tool missing? [Open an issue](../../../issues): what you did, what you expected and what happened instead. Issues are public, so please don't attach documents with personal data.

## Commands

You need [Node.js](https://nodejs.org/) 22 or newer. After `npm install`:

| Command | What it does |
| --- | --- |
| `npm run dev` | the app in the browser with live reload |
| `npm run desktop:dev` | the same in the window of the Windows app |
| `npm run desktop:build` | builds the installer and the archive into `release` |
| `npm run typecheck`, `npm test` | types and engine tests |
| `npm run test:e2e` | the app in the browser: editor, every tool, workflows. Needs Chrome |
| `npm run test:build` | the built site without the internet. Run `npm run build` first |
| `npm run test:desktop` | the Windows app. Run `npm run build` first |
| `npm run i18n -- --check` | finds interface texts without an English translation |
| `npm run features` | updates the lists of features in `docs` |
| `npm run shots` | takes new pictures for the site and the README. `npm run shots chain` measures the sample scans again |

## Before you send a change

GitHub runs all these checks on every pull request. A few rules save time:

- Every text exists in both languages: [Two languages](ARCHITECTURE.md#two-languages).
- A new tool takes six steps: [Add a tool](ARCHITECTURE.md#add-a-tool).
- A new library needs a license that goes together with MIT: [Licenses](ARCHITECTURE.md#licenses).
- Comments in the code are in Russian, names of files and functions are in English.

## Release a new version

1. Change `version` in `package.json`.
2. Push a tag with the same number, for example `v1.2.0`. If the tag has a text, the release notes start with it:

   ```sh
   git tag -a v1.2.0 -m "What is new"
   git push origin v1.2.0
   ```

3. GitHub builds the installer and the archive, installs the app over the previous version on a clean Windows, removes it, and only then puts both files into Releases.
