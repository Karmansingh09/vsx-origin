# VSX Origin

**Who actually uploaded that extension?**

Cursor, Windsurf, VSCodium, Kiro and other editors install extensions from the
[Open VSX](https://open-vsx.org) registry. Every listing names the source
repository it was built from, but nothing stops an unrelated account from
naming someone else's. VSX Origin takes the list of extensions you have
installed and shows, for each one, whether the account that uploaded it has any
visible connection to the code it claims.

Live site: https://karmansingh09.github.io/vsx-origin/

It reads public listing data only. It never downloads or opens an extension
package, and it makes no claim about what an extension does.

## Use it

**In the browser.** Open the site, copy the one-line command it shows (it lists
the extensions of every supported editor you have), run it in a terminal and
paste the output. The list
stays in your tab; lookups go straight from your browser to `open-vsx.org` and
`github.com`.

**From the command line.** Needs Node 18 or newer and nothing else. There is
nothing to install or clone:

```sh
npx vsx-origin                         # find every editor on this machine and check it
npx vsx-origin --demo                  # try it on a few well-known extensions
npx vsx-origin redhat.java some.other-extension --all
npx vsx-origin --json > report.json
cursor --list-extensions | npx vsx-origin -
```

The package is [vsx-origin on npm](https://www.npmjs.com/package/vsx-origin).
From a clone of this repository, `node bin/vsx-origin.js` does the same.

The command exits with status `2` when anything is on the blocklist or flagged
for a closer look, so it can gate a build or a machine check.

## What it checks

For each extension ID:

1. **Is it on the registry's blocklist?** Open VSX publishes the IDs it has
   blocked, without dates. A daily job in this repository records when each ID
   joined or left that list.
2. **Who uploaded it, under which namespace?** The registry records the account
   behind each upload and whether the namespace owner has been verified. A
   verified namespace ends the check.
3. **Is the uploader connected to the claimed source?** Yes when the repository
   belongs to the namespace or to the uploader, when the uploader has commits in
   it, when the release came through trusted publishing, or when the registry's
   own publishing service uploaded it.
4. **If not, what else is true?** A single upload from an account created days
   earlier, a namespace a letter or two away from the real owner, a namesake
   already on the blocklist. Each is reported as a fact.

| Result | Meaning |
|---|---|
| Verified | Open VSX has verified who owns the namespace. |
| Linked | Not verified, but the uploader is visibly connected to the claimed source. |
| No link found | The uploader neither owns nor has commits in the claimed source. Common for community republishes and forks. |
| Worth a look | No link, plus at least one of the unusual details in step 4. |
| Blocklisted | The registry has blocked this ID. |
| Not assessed | No source named, a host this tool does not query, or a request limit was reached. |
| Not on Open VSX | From another marketplace, built into the editor, or removed. |

## What it cannot tell you

- **It does not read code.** A linked uploader can still ship harmful code, and
  an unlinked one is usually a harmless republish.
- **A link is easy to fake.** One small merged commit, or a fork under the
  uploader's own name, counts as linked. Read "linked" as the absence of one
  warning sign, not as a guarantee.
- **Some listings cannot be assessed**: those that name no repository, or one
  that is private, deleted or outside GitHub.
- **Open VSX only.** The Microsoft marketplace and browser extension stores are
  not covered.
- **GitHub allows 60 anonymous requests an hour.** Only unverified listings
  that point at someone else's repository need one, so most lists fit. A token
  with no permissions (`--token` or `GITHUB_TOKEN`, or the field on the site)
  raises the limit to 5,000.

## How it is built

No framework, no build step, no server.

```
site/            the static site (GitHub Pages serves this folder)
  lib/core.js    the checking engine, shared by the site and the CLI
  lib/sig.js     handle comparison and repository URL parsing
  data/          dated copy of the registry blocklist
bin/             the command-line tool
scripts/         the daily blocklist update
test/            unit tests with a mocked network (node --test)
```

The page sets a strict Content Security Policy and writes everything it
fetches as text, never as HTML, because listing metadata is controlled by
whoever uploaded the listing.

```sh
node --test          # run the tests
npm run serve        # preview the site at http://localhost:4173
```

## Corrections

Results state what public listing data showed at the time of the check. If a
result about your extension is wrong or out of date, please open an issue and
it will be corrected.

This is an independent project and is not affiliated with Open VSX or the
Eclipse Foundation.

## Licence

MIT. Fonts (Instrument Serif, IBM Plex) are under the SIL Open Font License.
