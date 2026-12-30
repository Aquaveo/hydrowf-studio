# hydrowf-studio

A Tethys app for building pipelines from registered tools and running them on hydrowf. The studio is
only a client. It keeps no state and runs nothing. Pipelines run where the backend runs them: Argo now,
an HPC adapter later.

```
browser ── studio page (plain JS) ──► studio api/ (Tethys, as the logged-in user)
                                         ├─► hydrowf-registry   tools, data, publish a pipeline
                                         └─► hydrowf-ogc /ogc   describe, run, jobs, steps, results
                                                └─► Argo (or HPC): runs every step of the pipeline
```

- **Steps and links.** A pipeline is a hydrowf-core `Pipeline`. Each node is a step: one tool at a
  pinned version. A link passes a step's file or directory output to a later step's input.
- **Step inputs.** Each step input is set to one of:
  - a constant;
  - an input asked when the pipeline runs;
  - a registered data source;
  - a link.
- **Publish and run.** Publish stores the pipeline in hydrowf-registry as the user's own (owner
  visibility). /ogc then offers it to that user alone, as `<id>@<version>`, within a minute. Run starts
  it as one job.
- **Keep and publish.** The run dialog lists every step's file and directory outputs; the ones checked are kept
  past the job (hydrowf-ogc's `keep`, at most 64). A finished job lists what it kept (from `/ogc`'s steps
  answer), and each kept output can be published as a data source of the user's: id `<namespace>/<name>`,
  version, title, visibility, and an optional period (public data says when it is; without one, /ogc reads it
  from the output's manifest), or deleted. A kept output outlives its job: dismissing the job leaves it, counting
  against the user's storage, and the studio then has no way to reach it, so the job panel warns first. What
  was published or deleted is remembered while the page is open (/ogc keeps listing it under the job's `kept`).
- **Data.** Build's list, on its Data tab, holds the user's own data sources (Yours) and the public ones, with the
  user's storage against the quota at its foot (left out when /ogc can't say it). Picked, a data source shows in the
  right panel with its files, linked
  through the studio (`api/data/.../file/?path=`: a redirect to a presigned address, found as the user, so private
  files open too), its STAC Item when it is public, and a link to a STAC Browser when the optional
  `stac_browser_url` setting names one. The user's own data can be deleted: withdrawn (runs naming it are
  refused) and its files deleted, unless other data of theirs still uses them. A delete whose answer was lost
  after the withdraw leaves the files, and the data is no longer listed to delete again: ask an operator.
- **Upload.** Files or a folder go straight from the browser to S3 with the short-lived keys /ogc hands out for one
  upload (signed in the page by aws4fetch; files above 64 MiB in parts), then /ogc publishes them as the user's
  data of the chosen stac datatype: one file is published as that file, a folder whole. Names are checked first as
  /ogc checks them (letters, digits, `-_./`, no empty, `.` or `..` part). The bucket must answer this portal's
  CORS preflights: hydrowf-deploy's `s3-writer.sh` sets the rule (`STUDIO_ORIGINS`). The keys expire (15 minutes
  by default, /ogc's `uploads.duration`), so a very large upload may need another try. Once the files are written,
  a publish /ogc refuses (a field to fix, a version that exists) is tried again with the same files without
  writing them again; an upload never published goes after a day or two. The dialog can't be closed while it
  writes.
- **Drafts.** Drafts live in the browser (localStorage). Export and Import move them between browsers as
  JSON. Import also opens a published pipeline's JSON.

## Settings

| Setting | Default | What it is |
|---|---|---|
| `ogc_url` | `http://localhost:8000/ogc` | hydrowf-ogc's `/ogc` |
| `registry_url` | `http://localhost:8002` | hydrowf-registry (8001 is /ogc's step-key vendor port) |
| `poll_seconds` | `10` | How often the page reads a running job's steps |
| `stac_browser_url` | (none) | A STAC Browser pointed at /ogc's catalog (`/ogc/stac`), linked from the data panel |

Every call to the two services carries the user's Keycloak access token. Over an `http://` URL that token
crosses the network unencrypted. Use `https://`, or keep the services on a private cluster network.

## Login: Keycloak through social-auth

The user's token comes from the portal's social login (`social_django`), so the portal needs the Keycloak
backend. In `portal_config.yml`:

```yaml
settings:
  AUTHENTICATION_BACKENDS: [social_core.backends.keycloak.KeycloakOAuth2]
  OAUTH_CONFIG:
    SOCIAL_AUTH_KEYCLOAK_KEY: hydrowf-studio                      # the confidential client's id
    SOCIAL_AUTH_KEYCLOAK_SECRET: <the client's secret>
    SOCIAL_AUTH_KEYCLOAK_PUBLIC_KEY: <the realm's public key>
    SOCIAL_AUTH_KEYCLOAK_AUTHORIZATION_URL: https://<keycloak>/realms/hydrowf/protocol/openid-connect/auth
    SOCIAL_AUTH_KEYCLOAK_ACCESS_TOKEN_URL: https://<keycloak>/realms/hydrowf/protocol/openid-connect/token
    SOCIAL_AUTH_KEYCLOAK_ID_KEY: sub                               # the default ("username") isn't in the token
    SOCIAL_AUTH_KEYCLOAK_EXTRA_DATA: [[refresh_token, refresh_token], [expires_in, expires]]   # to refresh
```

In Keycloak, give the `hydrowf-studio` client audience mappers for `hydrowf-studio` (social-auth checks
`aud` against its client id) and `hydrowf-api` (/ogc and the registry check `aud` against it).

- **Refresh-token rotation.** Keep the realm's "Revoke Refresh Token" off. Two studio requests near a
  token's expiry can both refresh with the same refresh token. With rotation on, the second refresh
  would log the user out.
- **Error reports.** hydrowf-py's clients keep the token out of the frames an error carries, and
  `tokens.refreshed` is marked sensitive, so Django's error reports show neither. An error the SDK passes
  through as it is (an interrupt) may still carry the HTTP library's frames with the header, so don't run a
  portal with `DEBUG=True` where real tokens are used.

## Develop

Install the app into a Tethys portal, then build the page. The bundle goes to
`tethysapp/hydrowf_studio/public/frontend/`, which git ignores, so build before `tethys install` or packaging.

```
tethys install -d
npm install
npm run build          # or: npm run watch
tethys manage start
```

## Test

```
uv run --python 3.12 --no-project --with pytest --with requests --with social-auth-core \
  --with "hydrowf-py @ git+https://github.com/Aquaveo/hydrowf-py@acff5d3c1129e55a85022170facc4931bc8263bd" \
  python -m pytest -q
npm test               # node --test frontend/test/*.test.js
flake8 --max-line-length 120 tethysapp/hydrowf_studio tests
```

The Python tests run without a portal: `api.py` and `tokens.refreshed` on their own. The HTTP clients are
[hydrowf-py](https://github.com/Aquaveo/hydrowf-py)'s (`hydrowf.ogc`, `hydrowf.registry`, `hydrowf.service`),
tested there; use the same commit in the test command as `pyproject.toml` pins.

`controllers.py` and `tokens.token_for` are the Tethys glue around them. The JavaScript tests cover the
pipeline model, the step form's logic and the API client.
