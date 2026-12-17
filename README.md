# Florian's Umbrel Community App Store

Add this store in Umbrel via **App Store → ⋯ → Community App Stores**:
https://github.com/flozi00/umbrel-garage-store

## Available apps

- **Garage** — distributed S3-compatible storage; S3 API on port `3900`, web UI with an **Add peer** wizard.
- **RustFS** — S3-compatible object storage; S3 API on port `3902`, Console via Umbrel tile (port `3903`). See [RustFS setup](florian-rustfs/README.md).
- **NetBird** — NetBird client in host mode (like the Tailscale app): puts the Umbrel itself on your NetBird network.

## Garage S3

Garage's web UI opens via Umbrel (port `8080`). Its S3 API listens on port `3900`
(region `garage`). Persistent data lives under `~/umbrel/app-data/florian-garage/data/`.

The UI is [genebit/s3-garagehq-webui](https://github.com/genebit/s3-garagehq-webui)
(buckets, keys, objects, users, cluster layout). On first start it asks you to
create the owner account.

### Endpoints (with Tailscale)

| Endpoint | URL | Auth |
|---|---|---|
| S3 API (LAN, plain HTTP) | `http://umbrel.local:3900` | S3 keys |
| S3 API (VPN) | `http://<tailscale-or-netbird-ip>:3900` | S3 keys (+ VPN membership) |
| S3 API (Tailscale HTTPS) | `https://<umbrel>.<tailnet>.ts.net:10000` | S3 keys (+ tailnet membership) |
| Garage UI | App tile (port 8080) | UI login |
| Inter-node RPC | `<tailscale-or-netbird-ip>:3901` (TCP) | shared `GARAGE_RPC_SECRET` |

`rpc_public_addr` is set by the app's `hooks/pre-start` to the Tailscale IP if the
Tailscale app is installed, else the NetBird IP (`wt0`), else the LAN IP. The
Tailscale HTTPS endpoint on `:10000` is only created when Tailscale is present;
with NetBird, use `http://<netbird-ip>:3900` directly (traffic is inside the
WireGuard tunnel).

### Clustering multiple Umbrel Garage instances

Garage is a geo-distributed store: nodes cluster over the RPC port (3901, TCP),
encrypted/authenticated by the cluster-wide `rpc_secret`. On a tailnet this needs
no VPN extra — WireGuard is already the transport.

1. Generate a cluster secret: `openssl rand -hex 32`
2. On **every** Garage instance (Umbrel app page → ⚙ settings): set
   `GARAGE_RPC_SECRET` to that same value, restart the app once.
3. Open the Garage UI on the node you want to add the peer to and click
   **＋ Add peer** (bottom right). The dialog shows this node's ID (copy it to
   the other node) and asks for:
   - the **peer node ID** (64 hex chars — shown in the other node's Add-peer
     dialog, or `docker exec florian-garage_garage_1 /garage node id -q`),
   - the **peer address** (its tailnet IP or hostname; port `3901` is added
     automatically),
   - **zone** (e.g. `dc2`), **capacity** in GB (`0` = gateway), optional tags.
4. Click **Add peer**: the wizard connects the peer over RPC, stages its role in
   the layout and applies the new layout version. The cluster table below shows
   every node, its state and any staged changes (with Apply / Revert buttons).
5. Verify: `docker exec florian-garage_garage_1 /garage status` lists all nodes.
   Data is then replicated per the layout regardless of which node a client hits.

The wizard is a small script injected into the UI (`florian-garage/ui/custom.js`,
mounted at `/data/ui` via `UI_OVERRIDE_PATH`); it only calls the Garage admin v2
API through the UI's own `/api` proxy, so it uses your UI session.

### High availability (3 nodes, replication factor 3)

`GARAGE_REPLICATION_FACTOR` (app settings ⚙) sets how many copies of every
partition exist. `1` = single node (default), `3` = 3-node HA: every partition
lives on all three nodes, so the cluster keeps serving if one node dies.

Rules that bite if ignored:

- Set `GARAGE_REPLICATION_FACTOR=3` on **all three** nodes **before** the first
  `layout apply`. Garage refuses to apply a layout when fewer nodes have
  capacity than the replication factor ("The number of nodes with positive
  capacity (1) is smaller than the replication factor (3)").
- Changing the replication factor later requires purging the cluster layout
  (`rm data/meta/cluster_layout` with Garage stopped) — that resets all roles.
- Give each node its own zone (`dc1`, `dc2`, `dc3`) so Garage spreads
  partitions across failure domains.

Steps:

1. Install the Garage app on three machines, set the **same**
   `GARAGE_RPC_SECRET` and `GARAGE_REPLICATION_FACTOR=3` on all three, restart.
2. On node 1: **＋ Add peer** → paste node 2's ID + address (zone `dc2`).
   The wizard connects it and stages its role; the layout apply will fail with
   "smaller than the replication factor (3)" — that is expected until node 3
   exists. Leave the staged changes in place.
3. **＋ Add peer** again → node 3's ID + address (zone `dc3`). Now the apply
   succeeds: layout v1 with 3 nodes, rf=3.
4. Verify: `docker exec florian-garage_garage_1 /garage status` lists three
   healthy nodes; `garage layout show` shows `replication_factor: 3`.

Notes
- Peers must be in the same tailnet (Tailscale ACLs permitting 3901) and use
  Garage >= v2.0 (TCP RPC; pre-2.0 used QUIC/UDP 3901 and cannot inter-operate).
- Replication factor is per-cluster layout: this app ships
  `replication_factor = 1` (single node works out of the box). For 2-node
  redundancy set `replication_factor = 2` on all nodes **before** the first
  `layout apply` — Garage refuses to apply a layout when fewer nodes have
  capacity than the replication factor, and changing it later requires purging
  the cluster layout.
- The Umbrel LAN hostname (`umbrel.local:3900`) is plain HTTP — fine inside the
  LAN, use the tailnet HTTPS endpoint for anything leaving it.

## NetBird (client)

`florian-netbird` runs the official NetBird client (`ghcr.io/netbirdio/netbird`)
in kernel mode with `network_mode: host` — the same pattern as Umbrel's Tailscale
app. The Umbrel gets a real `wt0` interface, so it can reach your other NetBird
devices and they can reach services on the Umbrel.

Settings (app page → ⚙):

| Setting | Meaning |
|---|---|
| `NB_MANAGEMENT_URL` | Management server. Default `https://api.netbird.io` (NetBird Cloud); set your self-hosted URL otherwise. |
| `NB_SETUP_KEY` | Setup key from the NetBird dashboard. Empty = browser login. |
| `NB_HOSTNAME` | Device name in NetBird. Empty = the Umbrel's hostname. |

Two ways to register:

- **Setup key** — paste a setup key into `NB_SETUP_KEY`, restart the app. The
  device joins unattended.
- **Browser login** — leave `NB_SETUP_KEY` empty. The app tile shows a login
  link (printed by `netbird up`); open it, sign in, and the Umbrel joins.

The app tile shows the live `netbird status` output (refreshed every 10 s).

Notes
- The client runs with `NB_DISABLE_DNS=true` so it does not rewrite the
  container's resolver; NetBird peer names are reachable by IP.
- State lives in `~/umbrel/app-data/florian-netbird/data/netbird/`.
- The container needs `NET_ADMIN` and `/dev/net/tun` (both granted in the
  compose), which is why this is a host-mode app and not the rootless variant.
