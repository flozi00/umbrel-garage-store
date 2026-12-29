# Florian's Umbrel Community App Store

Add this store in Umbrel via **App Store → ⋯ → Community App Stores**:
https://github.com/flozi00/umbrel-garage-store

## Available apps

- **Garage** — distributed S3-compatible storage; S3 API on port `3900`, web UI with an **Add peer** wizard.
- **RustFS** — S3-compatible object storage; S3 API on port `3902`, Console via Umbrel tile (port `3903`). See [RustFS setup](florian-rustfs/README.md).
- **NetBird** — NetBird client in host mode (like the Tailscale app): puts the Umbrel itself on your NetBird network.
- **EOS (Akkudoktor)** — energy optimization for PV, battery and EV charging; EOSdash on the app tile (port `8504`), REST API on port `8503` for Home Assistant. See [EOS setup](florian-eos/README.md).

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

### Adding a plain Docker host (no Umbrel)

Any Docker host can join the cluster. It needs the same `GARAGE_RPC_SECRET`,
`replication_factor = 3`, and a route to the other nodes (NetBird client
installed, or the same LAN).

```bash
# 1. Values from the Umbrel (identical on every node)
ssh umbrel@umbrel.local "sudo docker inspect florian-garage_garage_1 \
  --format '{{range .Config.Env}}{{println .}}{{end}}' | grep GARAGE_"

# 2. On the new host: its reachable address (NetBird wt0, else LAN IP)
NB_IP=$(ip -4 -o addr show wt0 2>/dev/null | awk '{print $4}' | cut -d/ -f1)
[ -z "$NB_IP" ] && NB_IP=$(hostname -I | awk '{print $1}')
echo "rpc_public_addr = $NB_IP:3901"

# 3. Config + persistent dirs
sudo mkdir -p /srv/garage/meta /srv/garage/data
sudo tee /srv/garage/garage.toml >/dev/null <<EOF
metadata_dir = "/var/lib/garage/meta"
data_dir = "/var/lib/garage/data"
db_engine = "sqlite"
replication_factor = 3
consistency_mode = "consistent"

rpc_bind_addr = "[::]:3901"
rpc_public_addr = "$NB_IP:3901"

[s3_api]
s3_region = "garage"
api_bind_addr = "[::]:3900"

[admin]
api_bind_addr = "[::]:3903"
EOF

# 4. Run (secrets come from the env, same as the Umbrel app)
docker run -d --name garage --restart unless-stopped \
  -p 3900:3900 -p 3901:3901 -p 127.0.0.1:3903:3903 \
  -e GARAGE_RPC_SECRET='<RPC_SECRET>' \
  -e GARAGE_ADMIN_TOKEN='<ADMIN_TOKEN>' \
  -v /srv/garage/garage.toml:/etc/garage.toml:ro \
  -v /srv/garage/meta:/var/lib/garage/meta \
  -v /srv/garage/data:/var/lib/garage/data \
  dxflrs/garage:v2.4.1@sha256:9c96caa2612d3411acc5b0e6701fb238dbfba33e533a6d7d3d811a4b12d0d020 \
  /garage server

# 5. Node ID for the "Add peer" wizard (the part before @)
docker exec garage /garage node id -q | cut -d@ -f1
```

Then on the Umbrel: **＋ Add peer** → that node ID + `$NB_IP:3901` + zone
(`dc2` / `dc3`) → Apply.

Windows notes (PowerShell + Docker Desktop):

- Use `"${NB_IP}:3901"`, not `"$NB_IP:3901"` — PowerShell parses `$NB_IP:3901` as a
  drive-qualified variable name and interpolates an empty string.
- Docker Desktop's `credsStore: desktop` fails inside an SSH session
  (`A specified logon session does not exist`). Pull with a config that has no
  `credsStore` and point `DOCKER_HOST` at the pipe:
  `$env:DOCKER_CONFIG="C:\Users\<u>\.docker-nocreds"; $env:DOCKER_HOST="npipe:////./pipe/dockerDesktopLinuxEngine"`.
- Docker Desktop started from an SSH session dies with it — launch it detached
  (`Invoke-CimMethod -ClassName Win32_Process -MethodName Create`).

Multiple disks on one node (Garage >= v0.9): list them in `data_dir` with a
capacity each — Garage spreads blocks proportionally to those capacities:

```toml
data_dir = [
    { path = "/var/lib/garage/data",   capacity = "400G" },
    { path = "/var/lib/garage/data-a", capacity = "1200G" },
    { path = "/var/lib/garage/data-y", capacity = "350G" },
]
```

Mount each disk at its own container path (`-v A:\garage\data:/var/lib/garage/data-a`).
The node's layout capacity (`garage layout assign -c`) should equal the sum.
Note: on Docker Desktop all Windows drives share one filesystem id inside the
VM, so `garage status` shows `DataAvail` for only one of them — cosmetic; the
per-dir `capacity` values drive the block distribution.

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
