# Dagpi

[![test](https://github.com/dagpi/dagpi/actions/workflows/test.yml/badge.svg)](https://github.com/dagpi/dagpi/actions/workflows/test.yml)

Give Dagpi an image URL or a GitHub username, and it returns a petpet, a wanted poster or a high five between two people. It has 77 effects for Discord bots, READMEs and chats. The API is free and needs no key.

<p>
  <a href="https://dagpi.xyz/image/petpet"><img src="https://api.dagpi.xyz/image/petpet/github/octocat.gif" width="128" alt="A gloved hand pats Octocat"></a>
  <a href="https://dagpi.xyz/image/highfive"><img src="https://api.dagpi.xyz/image/highfive.gif?github=octocat&amp;github2=hubot" width="128" alt="Octocat and Hubot give each other a high five"></a>
  <a href="https://dagpi.xyz/image/burn"><img src="https://api.dagpi.xyz/image/burn/github/octocat.gif" width="128" alt="Octocat behind flames"></a>
  <a href="https://dagpi.xyz/image/wanted"><img src="https://api.dagpi.xyz/image/wanted/github/octocat.png" width="128" alt="Octocat on a wanted poster"></a>
  <a href="https://dagpi.xyz/image/neon"><img src="https://api.dagpi.xyz/image/neon/github/octocat.png" width="128" alt="Octocat as a neon sign"></a>
  <a href="https://dagpi.xyz/image/cube"><img src="https://api.dagpi.xyz/image/cube/github/octocat.gif" width="128" alt="Octocat on every side of a turning cube"></a>
</p>

[Try it in your browser](https://dagpi.xyz/playground) | [All effects](https://dagpi.xyz/image) | [API docs](https://dagpi.xyz/docs)

## Your avatar in a README

```markdown
![petpet](https://api.dagpi.xyz/image/petpet/github/octocat.gif)
```

Replace `octocat` with your GitHub username. Any other [effect](https://dagpi.xyz/image) can take the place of `petpet`. The ending decides what you get: `.gif` can move, `.png` is a still picture.

Some effects need two people, and a few need a text:

```markdown
![High five](https://api.dagpi.xyz/image/highfive.gif?github=octocat&github2=hubot)
![Caption](https://api.dagpi.xyz/image/caption/github/octocat.png?text=Works+on+my+machine)
```

## In a bot

Send the image URL as `url`. The reply is the finished picture, so a bot can pass it on as a file. With discord.js:

```js
const avatar = user.displayAvatarURL({ extension: 'png', size: 256 });
const reply = await fetch('https://api.dagpi.xyz/image/petpet/?' + new URLSearchParams({ url: avatar }));
const file = Buffer.from(await reply.arrayBuffer());
await interaction.reply({ files: [{ attachment: file, name: 'petpet.gif' }] });
```

When something goes wrong, the reply is JSON with a `message` instead of a picture, so a real bot should check `reply.ok` first. The [docs](https://dagpi.xyz/docs) have two complete bots that do, one for discord.js and one for discord.py, and samples in Go, Rust and PHP.

### If you had a bot on the old Dagpi

Most of the old paths work again at `api.dagpi.xyz`, whatever token your bot still sends. This is a new service, written from scratch. It has no connection to the original developer. [How to fix an old bot](https://dagpi.xyz/tokens)

## Limits

- 120 requests a minute for each IP address. Above that you get a 429 with a `Retry-After` header. All users together share about 100,000 requests a day.
- PNG, APNG, JPEG and GIF files, up to 2 MB and 1024 pixels on a side.
- Image URLs have to be on Discord, GitHub, Gravatar, Twitch, X, Imgur, Wikimedia or Picsum. Any other picture can be sent as a file with [`POST`](https://dagpi.xyz/docs).

If that is too tight, run your own copy.

## Run your own copy

You need [Node.js](https://nodejs.org) 22.19 or newer.

```sh
git clone https://github.com/dagpi/dagpi.git
cd dagpi
npm install
npm run dev
```

Then open http://localhost:8787/image/petpet/github/octocat.gif in your browser. Ctrl+C stops the server.

To put your copy on the internet you need a [Cloudflare](https://dash.cloudflare.com/sign-up) account. The free plan is enough.

```sh
npx cf auth login
npm run deploy
```

The last lines show the address of your copy, which ends in `workers.dev`. Give it a minute, then use it instead of `api.dagpi.xyz` in your bot or README.

Everything below is optional. Run `npm run deploy` again after a change.

- **Your own domain:** write it into `HOST` in `api/cloudflare.config.ts`. The domain has to be in the same Cloudflare account.
- **Limits:** edit `content/limits.json`.
- **Statistics:** `/stats` works once its database tables exist. The first deploy creates a database called `my-dagpi`. Find its ID with `npx cf d1 list`, then run `npx cf d1 migrations apply <id> --dir api`.

The pictures of the four guessing games (`/data/flag`, `/data/wtp`, `/data/captcha` and `/data/typeracer`) keep coming from `cdn.dagpi.xyz`. Everything else runs in your own account.

## What is in here

| Folder | Contents |
|---|---|
| `engine` | The effects and the code that reads, draws and writes pictures. No dependencies, runs in browsers too. [How to write an effect](engine/README.md) |
| `engine/kernel` | The slow loops rewritten in C and compiled to WebAssembly. `npm test` checks that the JavaScript and the C version draw the same picture |
| `api` | The server. A Cloudflare Worker takes the request and a Durable Object does the drawing, because the free plan gives a Worker only 10 ms of computing time and a Durable Object 30 seconds |
| `art-src`, `assets` | The drawings as SVG, and the packed files made from them |
| `content` | Limits and the texts of the data endpoints |
| `test` | `npm test` runs them all in a few minutes. Some also need Python with Pillow and are skipped without it |

The website itself is not in here.

## Found a bug?

Open an [issue](https://github.com/dagpi/dagpi/issues) with the full address you requested and what came back. Please leave out bot tokens.

## License

The code and the drawings are under the [MIT license](LICENSE). The [letters](assets/glyphs/LICENSE) and the [emoji](assets/emoji/LICENSE) come from fonts under the SIL Open Font License. Flags and animal silhouettes are in the public domain or CC0. [SOURCES.md](content/data/SOURCES.md) lists where each one comes from.
