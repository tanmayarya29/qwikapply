# Releasing

1. Set the new version in `package.json`, `apps/api`, `apps/web` and `packages/shared` `package.json`, and
   `apps/extension/manifest.json`, then run `npm install --package-lock-only`.
2. Add a `## <version>` section to `CHANGELOG.md`. It becomes the release notes.
3. Merge to `main`, then either tag that commit (`git tag v<version> && git push origin v<version>`), or on GitHub draft
   a new release, create the tag `v<version>` on `main` there and publish it. The workflow fills in the files and notes.

The tag starts `.github/workflows/release.yml`. It runs the tests, builds the extension and Docker bundle, builds the
`api`, `worker` and `web` images for amd64 and arm64, starts the bundle once to see that it works, and only then pushes
the images to `ghcr.io/tanmayarya29/qwikapply-*` and creates the GitHub release with checksums and a build attestation
(`gh attestation verify <file> -R tanmayarya29/qwikapply`).

A pull request that touches these files, or a manual run, does everything except publish.

A new image package on GitHub starts out private. After the first release, set each of the three to public under its
package settings, or nobody else can pull it.
