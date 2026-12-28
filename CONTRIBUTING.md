# Contributing

Thanks for helping. Small, focused pull requests are the easiest to review.

## Set up

Follow [First-time setup](README.md#first-time-setup) in the README. You need Node 22+ and Docker.

## Before you open a pull request

These are the checks CI runs:

```bash
npm run db:generate
npx tsc --noEmit -p apps/api/tsconfig.json
npx tsc --noEmit -p apps/extension/tsconfig.json
npm run lint
npm test
npm run build --workspace=apps/web
```

The form-filling tests drive a real browser: run `npx playwright install chromium` in `apps/api` once.
If you change the API, run `npm run gen:types` and commit the updated spec and types.

## Keep private data out

Never put real resumes, names, emails, passwords, keys or screenshots of a real account in code, tests,
issues or pull requests. Test fixtures use made-up people.

## Security

Report security problems privately, as [SECURITY.md](SECURITY.md) describes.

## Licence

Contributions are licensed under the [AGPL-3.0](LICENSE), the same as the project.
