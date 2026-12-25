# Hamur Playground

[![Hamur Playground: an editor with a Hamur page, its preview and the output of hamur dev, in the browser](.github/social-preview.png)](https://play.hamur.dev)

Run a [Hamur](https://hamur.dev) app in your browser, edit it live and share it with a link: https://play.hamur.dev

## Features

- **Nothing to install.** `bun install` and `hamur dev` run inside the tab.
- **Live preview.** Save a file and the preview shows the change.
- **Types in the editor.** Errors, completions and types on hover, with your routes and handlers typed as `hamur typecheck` sees them.
- **A command line.** `bun add`, `bunx hamur add` and `bunx hamur module add` run under Output; Ctrl+C stops a command.
- **Share with a link.** Your files are in the link itself; no server stores them.
- **Open a GitHub repository.** Any public Hamur app has its own playground address.
- **Monorepos.** A Bun workspace opens with a menu of its apps.
- **Drafts.** Your edits are still there after a reload, kept in your browser.

## Start with a framework

[HTML](https://play.hamur.dev) · [React](https://play.hamur.dev/?framework=react) · [Preact](https://play.hamur.dev/?framework=preact) · [Vue](https://play.hamur.dev/?framework=vue) · [Svelte](https://play.hamur.dev/?framework=svelte) · [Solid](https://play.hamur.dev/?framework=solid) · [Angular](https://play.hamur.dev/?framework=angular) · [Qwik](https://play.hamur.dev/?framework=qwik)

## Open a GitHub repository

```
https://play.hamur.dev/github/<owner>/<repo>/<folder>
https://play.hamur.dev/github/<owner>/<repo>/tree/<branch, tag or commit>/<folder>
```

For example, [a Bun monorepo with two apps](https://play.hamur.dev/github/productdevbook/hamur/tree/v0.3.0/examples/monorepo).

## Built with

The playground is a Hamur app itself, with no UI framework:

- [Hamur](https://github.com/productdevbook/hamur) with its HTML adapter, and its icon, font, SEO and Tailwind modules
- `@hamur/ui-web`, Hamur's web components
- [Tailwind CSS](https://tailwindcss.com)
- [CodeMirror](https://codemirror.net), the editor
- [Vivari](https://www.npmjs.com/package/@vivari/core), the runtime that runs the app in the browser

## Development

```sh
bun install
bun run snapshot
bun run dev
```

`bun run snapshot` makes the starter apps and their packages; it needs Chrome. `bun run check` checks the format and the types and runs the unit tests, and `bun test ./tests` runs the browser tests.

## Credits

Inspired by the [Nuxt Playground](https://play.nuxt.com) ([source](https://github.com/nuxt/play.nuxt.com)). Thanks to the Nuxt team.

## License

[MIT](LICENSE)
