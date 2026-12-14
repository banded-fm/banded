# Contributing to Banded

Contributions are welcome: bug fixes, new features, data fixes, docs and design.
If you're planning something big, open an issue first so we can agree on the
approach before you put in the work.

## Getting started

```bash
npm install
npm run dev
# open http://localhost:5173/
```

The app loads the graph database from the CDN (`https://cdn.banded.fm/graph.db.gz`),
so it works without running the data pipeline; the file isn't in the repo. A
local build in `public/graph.db.gz` takes precedence (`npm run fetch-graph`
downloads the published one). [`SUMMARY.md`](SUMMARY.md) explains the
architecture, files and design decisions; [`scripts/README.md`](scripts/README.md)
covers the Python data pipeline.

## Making a change

1. Fork the repository and create a branch from `main`.
2. Make your change. If it changes something `SUMMARY.md` or the `README.md`
   describes (features, files, schema, deploy setup), update them too.
3. Check that everything passes:
   ```bash
   npx tsc -b
   npm test
   npm run build
   ```
4. If you changed the UI, check it at phone width (320px and 390px) as well as
   on a wide screen: no horizontal scrolling. Phone styles live in the
   `@media (max-width: 640px)` block in `src/index.css`.
5. Open a pull request into `main`. Keep each pull request to one kind of
   change; it's merged as a single squashed commit.

Cloudflare builds a preview of every pull request and posts the link as a
comment, so you and reviewers can try the change in a browser and on a phone.

## Contributor License Agreement

On your first pull request, the CLA Assistant bot asks you to sign Banded's
[Contributor License Agreement](CLA.md). It takes one click and covers all your
future contributions, here and to [banded-data](https://github.com/banded-fm/banded-data). You keep the copyright in your work; the agreement lets
the project's owner license and use contributions as part of Banded, including
commercially and under a different license in the future. Pull requests can be
merged only once it's signed.

## License

Banded is licensed under the [Functional Source License, Version 1.1, MIT Future
License](LICENSE.md) (FSL-1.1-MIT): you can use, change and share the code for
anything except a competing product or service, and each version becomes MIT
licensed two years after its release. See the README's License section for the
details.

## Reporting bugs and ideas

Open an issue at
[github.com/banded-fm/banded/issues](https://github.com/banded-fm/banded/issues).
For a wrong or missing connection between artists, include the artists and, if
you can, their MusicBrainz pages: most of Banded's data comes from
[MusicBrainz](https://musicbrainz.org), and fixing it there fixes it here at the
next rebuild.
