# Megumi Frontend

Next.js App Router shell for the Eriri reader frontend. The runtime UI modules
from `/Users/xin/Developer/shiyu/eriri/src` are migrated directly into this
project:

- `components`
- `hooks`
- `store`
- `lib`
- `types`
- `styles`

The app loads the remote schema v5 `manifest.json` directly in the browser.
Comic, book, and video summaries are available immediately; comic page metadata and
book chapter metadata are fetched from `manifests/<resource-path>.json` when
opened. Images, thumbnails, and UTF-8 book files are then read from their
resolved object-storage URLs. Set `NEXT_PUBLIC_MEGUMI_MANIFEST_URL` at build
time to select the catalog.

Star/delete state is read and written through the tags Worker. Set
`NEXT_PUBLIC_MEGUMI_TAGS_API_URL` to the Worker origin, for example
`https://megumi-tags.<account>.workers.dev`. The Worker stores state in
`.megumi/tags.json` in R2.

The same Worker stores the ordered list of open tabs in `.megumi/tabs.json`.
The active tab remains device-local and is not written to R2. On first load
after this feature is deployed, an existing `megumi-tabs` local-storage value
is imported only when the remote tab state has not been initialized yet.

For local development against the isolated `megumi-dev` R2 bucket, switch both
URLs together:

- `NEXT_PUBLIC_MEGUMI_MANIFEST_URL` must point at the `megumi-dev`
  `manifest.json`.
- `NEXT_PUBLIC_MEGUMI_TAGS_API_URL` must point at the `megumi-tags-dev` Worker.

Do not switch only the manifest URL: that would load dev resources while still
reading and writing production tag state.

The remote origin must return an `Access-Control-Allow-Origin` header that
permits the frontend origin. This applies to the manifest and UTF-8 book files;
comic images use the same resolved object-storage base URL.

MP4 videos are streamed directly from the resolved object-storage URL. The
origin must support byte-range requests so seeking does not require downloading
the complete video first.

## Development

```sh
pnpm install
pnpm dev
```

The reader UI starts from `app/page.tsx`, which renders the
`components/app/app.tsx` client entry.

## Code layout

`components/` is grouped by feature: `app` (shell), `sidebar`, `tabs`, `book`,
`comic`, `video`, `favorites`, and `media-card` (the tagged cover card shared by
the libraries). A hook or helper used by one feature lives in that feature's
`hooks/` or `lib/` folder and is imported relatively. Only code shared across
features stays at the top level: `components/ui` for generic primitives,
`hooks/` for generic hooks, and `lib/`, `store/` and `types/` for domain logic
and state.
