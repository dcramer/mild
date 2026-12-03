# Docker

The image keeps its home directory in the `sift-data` volume, which must stay writable: refresh tokens rotate.

```bash
docker compose -f docker/compose.yaml build
```

```bash
docker compose -f docker/compose.yaml run --rm -it mild init
```

The container cannot write the encryption key anywhere but the volume, so `init` prints it: put it in `docker/.env` as `MILD_KEY=…`, where compose passes it in, and run `init` again. The model is connected later, on the dashboard's setting-up page.

```bash
docker compose -f docker/compose.yaml up
```

The dashboard is then at http://localhost:8787, on this machine only. [docker/compose.yaml](../docker/compose.yaml) says how to publish it to other devices.

Not yet tried end to end: `init` in the container works out addresses from the container, not the host, so the redirect URIs it prints may be wrong ([TODO.md](../TODO.md)).

## The image

Next.js builds a standalone server (`output: 'standalone'`) with only the packages it loads, plus the command line's (`docker/cli-modules.ts`). No build tools or dev packages: 486 MB on disk, 100 MB to pull.

```bash
sh docker/smoke.sh
```

builds the image, runs it as `compose.yaml` does, and checks it answers `/api/session` and stops cleanly. Not part of `pnpm check`.

