# Contributing

[Русский](CONTRIBUTING.ru.md)

Found a bug, or is a tool missing? [Open an issue](../../../issues): what you did, what you expected and what happened instead. Issues are public, so please don't attach documents with personal data.

## Commands

You need [Node.js](https://nodejs.org/) 22 or newer. After `npm install`:

| Command | What it does |
| --- | --- |
| `npm run dev` | the app in the browser with live reload |
| `npm run desktop:dev` | the same in a window of its own, as the desktop app |
| `npm run desktop:build` | builds the app for your system into `release` |
| `npm run store` | puts the finished app into a package for Microsoft Store. Needs Windows and its SDK. Run `npm run desktop:build` first |
| `npm run typecheck`, `npm test` | types and engine tests |
| `npm run test:e2e` | the app in the browser: editor, every tool, workflows. Needs Chrome. `BROWSER=firefox` and `BROWSER=webkit` check the engines of Firefox and Safari, `PORT=5180` helps when port 5173 is taken |
| `npm run test:build` | the built site without the internet. Run `npm run build` first |
| `npm run test:desktop` | the desktop app. Run `npm run build` first |
| `npm run i18n -- --check` | finds interface texts without a translation |
| `npm run features` | updates the lists of features in `docs` |
| `npm run shots` | takes new pictures for the site and the README. `npm run shots chain` measures the sample scans again, `npm run shots store` takes the pictures for Microsoft Store |
| `npm run film` | makes the promo films, their covers and the pictures for social media in `media`. `npm run film story en` makes just the long film in English. `npm run film site` puts the film with the voice on the site: light copies, covers and subtitles, after `npm run film promo,promo-phone en`. First `node scripts/film/takes.mjs` films the app frame by frame. Needs Chrome and ffmpeg, and a graphics card for the long film |

## Before you send a change

GitHub runs all these checks on every pull request. A few rules save time:

- Every text exists in all six languages: [Six languages](ARCHITECTURE.md#six-languages). If you don’t know one of them, put the English text there and say so in the pull request.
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

3. GitHub builds the app on Windows, macOS and Linux. On each system it installs the app from the finished file, starts it, opens a document with it, runs a command in the terminal and removes it, and on Windows and Linux it also updates it. The six files get into Releases only if all of this worked.

   To go through the same steps in advance, push a branch with a name like `next-1.4`: the files stay in the run itself, and nothing is released.

   On macOS, `npm run test:desktop` runs here too, not on every pull request: GitHub often has no Mac to spare. If the build stopped because there was no Mac, open it in Actions and click Re-run failed jobs.

### Microsoft Store

The package `Listo-Store.msix` is in the run itself, under Artifacts, named `store`. GitHub has already installed it next to Listo from the site, opened a document with it and removed it. Upload it to [Partner Center](https://partner.microsoft.com/dashboard): the Store signs the package itself, so there will be no warning about an unknown publisher.

The name Listo is taken in the Store, so there and in the lists of Windows itself the app is called OpenListo. The package name, the publisher and this name are in `desktop/store/AppxManifest.xml`. They come from Product identity in Partner Center, and the Store won’t accept a package with any others.

The texts of the Store page are in `desktop/store/listing.json`, in all six languages. To send them together with the pictures:

1. Run `npm run shots store`. The pictures go to `media/store`.
2. In Partner Center, click Export listings and pass the file to `node scripts/listing.mjs`. The filled table goes to the same folder.
3. Click Import listings, then Import folder, and choose `media/store`.

### File names

The files have the same names in every release: the site links to them, and so does the app when a new version comes out. If you change a name, also change `desktop/latest.mjs`, `index.html`, `README.md` and `README.ru.md`.
