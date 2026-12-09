# TON618 Discord Worker (Development)

This folder is a separate Cloudflare Worker project for the TON618 Discord bot.
It is intentionally isolated from the website and is intended to deploy only
from the Git branch `update/ton618studio-refresh`.

## Current status

This is a secure scaffold only:
- Validates Discord Ed25519 request signatures.
- Responds to Discord endpoint PING verification.
- Rejects unsigned requests.
- Returns a temporary private reply for other interactions.

Order dispatch, claiming, quotes, payment notifications, and scheduled sync are
not enabled yet. Do not configure the production Discord application's
Interactions Endpoint URL to this Worker.

## Cloudflare secrets and variables

Configure these only after confirming a dedicated development Discord application:
- `DISCORD_PUBLIC_KEY` (variable; public key from the development Discord app)
- `DISCORD_BOT_TOKEN` (secret; development bot token)
- `SUPABASE_URL` = `https://sdkcfhlmwdkmubseruih.supabase.co`
- `SUPABASE_SERVICE_ROLE_KEY` (secret; development project only)

Never add tokens or keys to Git.
