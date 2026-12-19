# Milo

A terminal-first AI bot for WhatsApp and Telegram DMs.

I wanted to ask a local model a question in the middle of a conversation without switching apps or having it jump into every message. Milo waits for a tag, replies in the same chat, and keeps a separate memory for each conversation.

```text
You      @Milo split 750 between three people
Milo     250 each.
Sam      @Milo leave a message Call me after class
Milo     Saved a note for them.
```

## Run it

Install Bash, Node.js 22 or newer and npm. Start an Ollama or llama.cpp server, then run the following commands.

```bash
git clone https://github.com/00vld/milo.git
cd milo
bash milo.sh
```

The first run installs the locked Node dependencies under `app/`. Bash launches the app. Node handles messaging, the queue and model requests. The model can run on another trusted machine.

| Platform | How to run |
| --- | --- |
| Linux | Use the commands above. On Arch, install `git nodejs npm` or use an existing Node 22+ installation. |
| Android | In Termux run `pkg install git nodejs-lts npm`. Clone under `$HOME` and keep Termux running. |
| macOS | Use Terminal with Bash and a recent Node.js installation. |
| Windows | Run the Linux commands inside WSL 2. Use an address reachable from WSL for your model. |
| Docker | On Linux with Docker Engine and Compose, run `bash milo.sh docker`. No host Node installation needed. |

## First run

1. Pick WhatsApp or Telegram. Only one service runs at a time.
2. Paste your model URL. Common defaults are `http://127.0.0.1:8080/v1` for llama.cpp and `http://127.0.0.1:11434` for Ollama. Leave the key blank if your server doesn't require one. Milo tests the model before linking a chat.
3. Choose a name, tone and reply layout. Pair your account and approve individual DMs.
4. Send a tagged question in preview. The question is visible in the chat. The preview answer stays in your terminal. Type `LIVE` to send future replies. Native mode stays in the foreground. Docker can run in the background.

**WhatsApp** uses the unofficial Baileys client. Linking may put your account at risk of restrictions. The linked device can receive other chats. Milo filters messages locally and sends labeled replies from your account. Use Linked devices → Link with phone number and keep the code private.

**Telegram** uses a dedicated bot from [@BotFather](https://t.me/BotFather). Open the first pairing link yourself. Verify each friend's account before approving it. For shared DMs enable [Guest Mode](https://core.telegram.org/bots/features#guest-bots) and use the actual bot username. Milo skips shared messages when it cannot identify both participants. Direct bot chats work separately.

## Controls

| Command | Purpose |
| --- | --- |
| `bash milo.sh` | Setup, people, model and platform menu |
| `bash milo.sh app` | Optional browser controls on the same machine. Open the private link printed in the terminal. |
| `bash milo.sh away 2h` | Offer to take tagged notes for two hours |
| `bash milo.sh inbox` | Read messages locally |
| `bash milo.sh back` | End away mode |
| `bash milo.sh reset` | Reset the AI, one service, or all local data after confirmation |
| `bash milo.sh docker search-on` | Enable SearXNG for explicit searches in Docker |
| `bash milo.sh docker stop` | Stop Docker services while keeping their data |

For Docker, place `docker` before each command, including `inbox` and `reset`. Existing Docker installs use the same `botphone_state` volume. Rebuild with `bash milo.sh docker build` after pulling code changes. Avoid running both modes against one account.

## Personalization and privacy

- **4** controls nicknames, notes, greetings and who can tag Milo. **5** changes the voice and message layout. Edit `persona/character.md` after first launch for the full character prompt.
- Tell your contacts before enabling AI. The configured model receives tagged prompts, quotes and relevant chat memory. Both participants can see the response. WhatsApp can optionally include up to five recent ordinary messages with consent.
- `@Milo search …` sends the query to external search engines when enabled. The optional foreground cloud command sends the owner's explicit question and quote to the chosen provider. A local model still needs an internet connection to the messaging service.
- Native data lives in `~/.local/share/milo`. Docker uses its own volume. Credentials, messages and memory are stored locally without application-level encryption. Never publish those folders, pairing links or dashboard URLs.
- A local reset cannot revoke remote credentials. Remove old WhatsApp devices and revoke unused Telegram tokens and API keys at their providers.

## Development

```bash
bash milo.sh test
python3 tools/bundle.py
```

The tests use fixtures and local mock servers. Linux is the primary test platform. The bundle command creates a single self-extracting Bash release in `dist/` from tracked source. It does not include dependencies or model weights.

The launcher is in `milo.sh`. The main loop is in `app/main.mjs`. Chat routing and queued replies live in `app/chat.mjs`, with separate modules for transports, inference, memory, the inbox and search.
