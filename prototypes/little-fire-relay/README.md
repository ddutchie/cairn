# A Little Fire: the meeting place for browsers

A small server for a Raspberry Pi that lets people play A Little Fire together in a
browser. It introduces players, lists open games, and passes messages along.

- **By link** (`INVITE FRIENDS`): browsers connect to each other directly where their
  networks allow it, and through the server where they do not.
- **Open games** (`FIND PLAYERS`, and the list on the website): always through the
  server, so strangers never learn each other's address.

It needs no account. For each game it writes down the heroes, days, foes, score, length
and how it ended, and for each hero the kind of device and the graphics it started with,
never who played or their address. (The website's privacy page says the same: keep them in step.) See the figures at
`http://homebridge.local:4393` on the home network, or read the log:

```bash
ssh pi@homebridge.local 'journalctl -u little-fire-relay -n 50 --no-pager -o short'
```

 The rules are in
`shared/arcade/little-fire/net/relay.ts`, the sockets and limits in `server.ts`, and the
browser's side in `scripts/arcade-play/web-link.ts`.

## Try it on this computer

```bash
npm run arcade:relay
npm run arcade:export-little-fire -- --out ./dist-little-fire --relay ws://localhost:4392
```

## On the Pi

It listens on the Pi itself only. Tailscale Funnel gives it a public `https` address,
so nothing is opened on the router.

```bash
npm run arcade:relay:build -- --outfile=/tmp/relay.cjs
scp /tmp/relay.cjs prototypes/little-fire-relay/little-fire-relay.service pi@homebridge.local:/tmp/
ssh pi@homebridge.local 'sudo install -D -m 644 /tmp/relay.cjs /opt/little-fire-relay/relay.cjs && sudo install -m 644 /tmp/little-fire-relay.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable little-fire-relay && sudo systemctl restart little-fire-relay'
ssh pi@homebridge.local 'sudo tailscale funnel --bg 4392'
```

Then export the game with `--relay wss://<the Funnel address>`, and put the same address,
with `https`, in `MEETING_PLACE` in the website's `a-little-fire.html`.
