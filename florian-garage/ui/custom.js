/*
 * Garage peer wizard — injected into genebit/garage-webui via UI_OVERRIDE_PATH
 * (custom.js is loaded on every page by the webui's override mechanism).
 *
 * Adds a floating "Add peer" button that walks the whole Garage cluster-join
 * flow in one dialog: connect the peer over RPC, assign its zone/capacity in
 * the layout, and apply the new layout version. Also shows this node's ID (to
 * copy onto the other node) and the cluster's nodes / staged layout changes.
 */
(() => {
  "use strict";
  if (window.__garagePeerWizard) return;
  window.__garagePeerWizard = true;

  const API = "/api";
  const RPC_PORT = 3901;

  // ---------- API helpers ---------------------------------------------------
  async function api(path, options = {}) {
    const res = await fetch(API + path, {
      credentials: "include",
      headers: options.body ? { "Content-Type": "application/json" } : undefined,
      ...options,
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (res.status === 401) {
      throw new Error("Not signed in — sign in to the Garage UI first.");
    }
    if (!res.ok) {
      const msg = (data && (data.message || data.error)) || res.statusText;
      throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
    }
    return data;
  }

  // Garage v2 returns the node info flat; older builds wrapped it in {success:{id:{...}}}.
  function unwrapNodeInfo(data) {
    if (!data) return {};
    if (data.nodeId) return data;
    if (data.success && typeof data.success === "object") {
      return Object.values(data.success)[0] || {};
    }
    return data;
  }

  const getNodeInfo = () => api("/v2/GetNodeInfo?node=self").then(unwrapNodeInfo);
  const getStatus = () => api("/v2/GetClusterStatus");
  const getLayout = () => api("/v2/GetClusterLayout");
  const connectNodes = (idAtAddr) =>
    api("/v2/ConnectClusterNodes", { method: "POST", body: JSON.stringify([idAtAddr]) });
  const updateLayout = (roles) =>
    api("/v2/UpdateClusterLayout", {
      method: "POST",
      body: JSON.stringify({ parameters: null, roles }),
    });
  const applyLayout = (version) =>
    api("/v2/ApplyClusterLayout", { method: "POST", body: JSON.stringify({ version }) });
  const revertLayout = () => api("/v2/RevertClusterLayout", { method: "POST" });

  // Apply the staged layout. With a replication factor higher than the number
  // of nodes that have capacity, Garage refuses to apply — that is expected
  // while a 3-node cluster is still being assembled, so report it as "staged".
  async function applyOrStage(version) {
    try {
      const applied = await applyLayout(version);
      return { applied: true, message: (applied && applied.message) || [] };
    } catch (e) {
      if (/replication factor/i.test(e.message)) {
        return { applied: false, message: e.message };
      }
      throw e;
    }
  }

  // ---------- formatting ----------------------------------------------------
  const shortId = (id) => (id ? id.slice(0, 8) + "…" : "?");
  const fmtBytes = (b) => {
    if (b === null || b === undefined) return "gateway";
    const units = ["B", "kB", "MB", "GB", "TB", "PB"];
    let i = 0;
    let v = Number(b);
    while (v >= 1000 && i < units.length - 1) {
      v /= 1000;
      i++;
    }
    return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
  };
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- styles --------------------------------------------------------
  const style = document.createElement("style");
  style.textContent = `
    #gpw-fab{position:fixed;right:20px;bottom:20px;z-index:2147483000;display:flex;align-items:center;gap:8px;
      padding:12px 18px;border-radius:999px;border:0;cursor:pointer;font:600 14px/1 system-ui,sans-serif;
      color:#fff;background:#2563eb;box-shadow:0 6px 20px rgba(0,0,0,.35)}
    #gpw-fab:hover{background:#1d4ed8}
    #gpw-backdrop{position:fixed;inset:0;z-index:2147483001;background:rgba(0,0,0,.55);display:flex;
      align-items:flex-start;justify-content:center;overflow:auto;padding:32px 16px}
    #gpw-modal{width:min(760px,100%);background:#111827;color:#e5e7eb;border:1px solid #374151;border-radius:14px;
      padding:22px 24px;font:14px/1.5 system-ui,sans-serif;box-shadow:0 20px 60px rgba(0,0,0,.5)}
    #gpw-modal h2{margin:0 0 4px;font-size:20px;color:#f9fafb}
    #gpw-modal h3{margin:22px 0 8px;font-size:14px;text-transform:uppercase;letter-spacing:.04em;color:#9ca3af}
    #gpw-modal p{margin:4px 0}
    #gpw-modal code,#gpw-modal .gpw-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px}
    #gpw-modal .gpw-row{display:flex;gap:10px;flex-wrap:wrap}
    #gpw-modal .gpw-field{display:flex;flex-direction:column;gap:4px;flex:1 1 180px}
    #gpw-modal label{font-size:12px;color:#9ca3af}
    #gpw-modal input{background:#0b1220;border:1px solid #374151;border-radius:8px;color:#f3f4f6;padding:8px 10px;
      font:13px ui-monospace,SFMono-Regular,Menlo,monospace;width:100%;box-sizing:border-box}
    #gpw-modal input:focus{outline:2px solid #2563eb;border-color:#2563eb}
    #gpw-modal button{cursor:pointer;border-radius:8px;border:1px solid #374151;background:#1f2937;color:#e5e7eb;
      padding:8px 14px;font:600 13px system-ui,sans-serif}
    #gpw-modal button:hover{background:#374151}
    #gpw-modal button.gpw-primary{background:#2563eb;border-color:#2563eb;color:#fff}
    #gpw-modal button.gpw-primary:hover{background:#1d4ed8}
    #gpw-modal button:disabled{opacity:.5;cursor:default}
    #gpw-modal .gpw-card{background:#0b1220;border:1px solid #1f2937;border-radius:10px;padding:12px 14px}
    #gpw-modal .gpw-steps{margin:10px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px}
    #gpw-modal .gpw-steps li{padding:6px 10px;border-radius:8px;background:#0b1220;border:1px solid #1f2937}
    #gpw-modal .gpw-ok{border-color:#166534!important;color:#86efac}
    #gpw-modal .gpw-err{border-color:#991b1b!important;color:#fca5a5}
    #gpw-modal table{width:100%;border-collapse:collapse;font-size:12.5px}
    #gpw-modal th,#gpw-modal td{text-align:left;padding:6px 8px;border-bottom:1px solid #1f2937;vertical-align:top}
    #gpw-modal th{color:#9ca3af;font-weight:600}
    #gpw-modal .gpw-badge{display:inline-block;padding:1px 7px;border-radius:999px;font-size:11px;border:1px solid #374151}
    #gpw-modal .gpw-up{color:#86efac;border-color:#166534}
    #gpw-modal .gpw-down{color:#fca5a5;border-color:#991b1b}
    #gpw-modal .gpw-staged{color:#fcd34d;border-color:#92400e}
    #gpw-close{float:right}
  `;
  document.head.appendChild(style);

  // ---------- state ---------------------------------------------------------
  let nodeInfo = {};
  let status = null;
  let layout = null;

  // ---------- render --------------------------------------------------------
  function modalHtml() {
    const id = nodeInfo.nodeId || "";
    const addr = nodeInfo.addr || "";
    const nodes = (status && status.nodes) || [];
    const roles = (layout && layout.roles) || [];
    const staged = (layout && layout.stagedRoleChanges) || [];
    const roleById = Object.fromEntries(roles.map((r) => [r.id, r]));
    const stagedById = Object.fromEntries(staged.map((r) => [r.id, r]));

    const rows = nodes
      .map((n) => {
        const role = stagedById[n.id] || roleById[n.id] || n.role || {};
        const isStaged = !!stagedById[n.id];
        const up = n.isUp
          ? '<span class="gpw-badge gpw-up">up</span>'
          : '<span class="gpw-badge gpw-down">down</span>';
        const zone = role.remove ? "— (remove)" : role.zone || "—";
        const cap = role.remove ? "—" : fmtBytes(role.capacity);
        return `<tr>
          <td class="gpw-mono" title="${esc(n.id)}">${esc(shortId(n.id))}</td>
          <td>${esc(n.hostname || "?")}</td>
          <td class="gpw-mono">${esc(n.addr || "—")}</td>
          <td>${up}</td>
          <td>${esc(zone)} ${isStaged ? '<span class="gpw-badge gpw-staged">staged</span>' : ""}</td>
          <td>${esc(cap)}</td>
        </tr>`;
      })
      .join("");

    const selfNode = nodes.find((n) => n.id === id);
    const selfRole = selfNode && (stagedById[id] || roleById[id] || selfNode.role);
    const selfAssign = selfRole
      ? ""
      : `<div class="gpw-card" style="margin-top:8px">
           <p style="color:#fcd34d">This node has no role in the cluster layout yet.</p>
           <div class="gpw-row" style="margin-top:8px">
             <div class="gpw-field"><label for="gpw-self-zone">Zone</label><input id="gpw-self-zone" value="dc1" autocomplete="off"></div>
             <div class="gpw-field"><label for="gpw-self-cap">Capacity (GB, 0 = gateway)</label><input id="gpw-self-cap" value="100" inputmode="decimal" autocomplete="off"></div>
             <div class="gpw-field" style="flex:0 0 auto;justify-content:flex-end"><button id="gpw-self-assign" class="gpw-primary">Assign this node</button></div>
           </div>
         </div>`;

    return `
      <button id="gpw-close" title="Close">✕</button>
      <h2>Add Garage peer</h2>
      <p style="color:#9ca3af">Join another Garage node to this cluster in one step.</p>

      <h3>1 · This node</h3>
      <div class="gpw-card">
        <p><strong>Node ID</strong> <span class="gpw-mono" id="gpw-nodeid">${esc(id || "—")}</span>
          ${id ? '<button id="gpw-copy" style="margin-left:8px;padding:3px 10px">Copy</button>' : ""}</p>
        <p><strong>RPC address</strong> <span class="gpw-mono">${esc(addr || "—")}</span></p>
        <p style="color:#9ca3af">On the other Umbrel, open this same app and copy its Node ID here.</p>
      </div>
      ${selfAssign}

      <h3>2 · New peer</h3>
      <div class="gpw-card">
        <div class="gpw-row">
          <div class="gpw-field" style="flex:2 1 320px">
            <label for="gpw-peer-id">Peer node ID (64 hex chars, or full id@host:port)</label>
            <input id="gpw-peer-id" placeholder="e2ee7984…  or  e2ee7984…@100.64.0.5:3901" autocomplete="off" spellcheck="false">
          </div>
          <div class="gpw-field">
            <label for="gpw-peer-addr">Peer address (host or host:port)</label>
            <input id="gpw-peer-addr" placeholder="100.64.0.5" autocomplete="off" spellcheck="false">
          </div>
        </div>
        <div class="gpw-row" style="margin-top:10px">
          <div class="gpw-field">
            <label for="gpw-zone">Zone</label>
            <input id="gpw-zone" value="dc2" autocomplete="off">
          </div>
          <div class="gpw-field">
            <label for="gpw-cap">Capacity (GB, 0 = gateway)</label>
            <input id="gpw-cap" value="100" inputmode="decimal" autocomplete="off">
          </div>
          <div class="gpw-field">
            <label for="gpw-tags">Tags (comma separated, optional)</label>
            <input id="gpw-tags" placeholder="" autocomplete="off">
          </div>
        </div>
        <div style="margin-top:12px;display:flex;gap:10px;align-items:center">
          <button id="gpw-add" class="gpw-primary">Add peer</button>
          <span id="gpw-hint" style="color:#9ca3af">Connects over RPC, assigns the role and applies the layout.</span>
        </div>
        <ul class="gpw-steps" id="gpw-steps"></ul>
      </div>

      <h3>3 · Cluster nodes ${staged.length ? `<span class="gpw-badge gpw-staged">${staged.length} staged change(s)</span>` : ""}</h3>
      <div class="gpw-card" style="padding:0;overflow:auto">
        <table>
          <thead><tr><th>ID</th><th>Host</th><th>RPC address</th><th>State</th><th>Zone</th><th>Capacity</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="6" style="color:#9ca3af">No nodes reported yet.</td></tr>'}</tbody>
        </table>
      </div>
      ${
        staged.length
          ? `<div style="margin-top:10px;display:flex;gap:10px">
               <button id="gpw-apply" class="gpw-primary">Apply staged changes (v${(layout.version || 0) + 1})</button>
               <button id="gpw-revert">Revert staged changes</button>
             </div>`
          : ""
      }
    `;
  }

  function step(text, cls) {
    const ul = document.getElementById("gpw-steps");
    if (!ul) return;
    const li = document.createElement("li");
    li.textContent = text;
    if (cls) li.className = cls;
    ul.appendChild(li);
  }

  async function refresh() {
    const [st, lay] = await Promise.all([getStatus(), getLayout()]);
    status = st || {};
    layout = lay || {};
    let info = {};
    try {
      info = (await getNodeInfo()) || {};
    } catch {
      info = {};
    }
    // GetClusterStatus.node is the local node's ID — fallback if GetNodeInfo fails.
    if (!info.nodeId && status.node) info = { ...info, nodeId: status.node };
    nodeInfo = info;
  }

  function renderModal() {
    const modal = document.getElementById("gpw-modal");
    if (!modal) return;
    modal.innerHTML = modalHtml();
    bindModal();
  }

  function bindModal() {
    const close = document.getElementById("gpw-close");
    if (close) close.onclick = closeModal;
    const copy = document.getElementById("gpw-copy");
    if (copy)
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(nodeInfo.nodeId || "");
          copy.textContent = "Copied";
          setTimeout(() => (copy.textContent = "Copy"), 1500);
        } catch {
          copy.textContent = "Copy failed";
        }
      };
    const add = document.getElementById("gpw-add");
    if (add) add.onclick = addPeer;
    const selfAssignBtn = document.getElementById("gpw-self-assign");
    if (selfAssignBtn) selfAssignBtn.onclick = assignSelf;
    const apply = document.getElementById("gpw-apply");
    if (apply)
      apply.onclick = async () => {
        apply.disabled = true;
        try {
          const res = await applyOrStage((layout.version || 0) + 1);
          if (!res.applied) {
            alert("Still staged: " + res.message);
            apply.disabled = false;
            return;
          }
          await refresh();
          renderModal();
        } catch (e) {
          alert("Apply failed: " + e.message);
          apply.disabled = false;
        }
      };
    const revert = document.getElementById("gpw-revert");
    if (revert)
      revert.onclick = async () => {
        revert.disabled = true;
        try {
          await revertLayout();
          await refresh();
          renderModal();
        } catch (e) {
          alert("Revert failed: " + e.message);
          revert.disabled = false;
        }
      };
  }

  async function assignSelf() {
    const zoneInput = document.getElementById("gpw-self-zone");
    const capInput = document.getElementById("gpw-self-cap");
    const btn = document.getElementById("gpw-self-assign");
    const zone = (zoneInput.value || "").trim() || "dc1";
    const gb = Number((capInput.value || "0").trim());
    if (!Number.isFinite(gb) || gb < 0) {
      alert("Capacity must be a number of GB (0 = gateway).");
      return;
    }
    const capacity = gb === 0 ? null : Math.round(gb * 1e9);
    btn.disabled = true;
    try {
      const updated = await updateLayout([{ id: nodeInfo.nodeId, zone, capacity, tags: [] }]);
      const res = await applyOrStage((updated.version || 0) + 1);
      await refresh();
      renderModal();
      const ul = document.getElementById("gpw-steps");
      if (ul) {
        ul.innerHTML = "";
        const li = document.createElement("li");
        li.className = res.applied ? "gpw-ok" : "gpw-staged";
        li.textContent = res.applied
          ? `This node assigned to zone ${zone} (layout v${(updated.version || 0) + 1}).`
          : `This node staged in zone ${zone} — waiting for more nodes before the layout can be applied.`;
        ul.appendChild(li);
      }
    } catch (e) {
      alert("Assign failed: " + e.message);
      btn.disabled = false;
    }
  }

  async function addPeer() {
    const idInput = document.getElementById("gpw-peer-id");
    const addrInput = document.getElementById("gpw-peer-addr");
    const zoneInput = document.getElementById("gpw-zone");
    const capInput = document.getElementById("gpw-cap");
    const tagsInput = document.getElementById("gpw-tags");
    const btn = document.getElementById("gpw-add");
    const steps = document.getElementById("gpw-steps");
    steps.innerHTML = "";

    let nodeId = (idInput.value || "").trim();
    let addr = (addrInput.value || "").trim();

    // Accept a full "id@host:port" pasted into the ID field.
    if (nodeId.includes("@")) {
      const [idPart, addrPart] = nodeId.split("@");
      nodeId = idPart.trim();
      if (!addr) addr = addrPart.trim();
    }
    if (!/^[0-9a-fA-F]{64}$/.test(nodeId)) {
      step("Node ID must be 64 hex characters (copy it from the other node's app).", "gpw-err");
      return;
    }
    if (!addr) {
      step("Enter the peer's address (its Tailscale IP or hostname).", "gpw-err");
      return;
    }
    if (!addr.includes(":")) addr = `${addr}:${RPC_PORT}`;

    const zone = (zoneInput.value || "").trim() || "dc2";
    const gb = Number((capInput.value || "0").trim());
    if (!Number.isFinite(gb) || gb < 0) {
      step("Capacity must be a number of GB (0 = gateway).", "gpw-err");
      return;
    }
    const capacity = gb === 0 ? null : Math.round(gb * 1e9);
    const tags = (tagsInput.value || "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);

    btn.disabled = true;
    try {
      step(`Connecting ${shortId(nodeId)} @ ${addr} …`);
      const conn = await connectNodes(`${nodeId}@${addr}`);
      const first = Array.isArray(conn) ? conn[0] : conn;
      if (!first || first.success === false) {
        throw new Error((first && first.error) || "connection failed");
      }
      step("Peer connected over RPC.", "gpw-ok");

      step(`Assigning zone ${zone}, capacity ${capacity === null ? "gateway" : fmtBytes(capacity)} …`);
      const updated = await updateLayout([{ id: nodeId, zone, capacity, tags }]);
      step("Role staged in the cluster layout.", "gpw-ok");

      const nextVersion = (updated.version || 0) + 1;
      step(`Applying layout version ${nextVersion} …`);
      const res = await applyOrStage(nextVersion);
      if (res.applied) {
        const msg = Array.isArray(res.message) ? res.message.join(" ") : "";
        step(`Layout v${nextVersion} applied. ${msg}`.trim(), "gpw-ok");
      } else {
        step(
          `Role staged — not applied yet: ${res.message} Add the remaining nodes, then press Apply.`,
          "gpw-staged"
        );
      }

      await refresh();
      renderModal();
      const ul = document.getElementById("gpw-steps");
      if (ul) {
        ul.innerHTML = "";
        const li = document.createElement("li");
        li.className = res.applied ? "gpw-ok" : "gpw-staged";
        li.textContent = res.applied
          ? `Peer ${shortId(nodeId)} added to the cluster (layout v${nextVersion}).`
          : `Peer ${shortId(nodeId)} connected and staged — waiting for more nodes before the layout can be applied.`;
        ul.appendChild(li);
      }
    } catch (e) {
      step("Failed: " + e.message, "gpw-err");
      btn.disabled = false;
    }
  }

  function closeModal() {
    const b = document.getElementById("gpw-backdrop");
    if (b) b.remove();
  }

  async function openModal() {
    closeModal();
    const backdrop = document.createElement("div");
    backdrop.id = "gpw-backdrop";
    backdrop.innerHTML = '<div id="gpw-modal"><p style="color:#9ca3af">Loading cluster state…</p></div>';
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeModal();
    });
    document.body.appendChild(backdrop);
    try {
      await refresh();
      renderModal();
    } catch (e) {
      const modal = document.getElementById("gpw-modal");
      if (modal) {
        modal.innerHTML = `<button id="gpw-close">✕</button><h2>Add Garage peer</h2>
          <p class="gpw-err" style="padding:8px 10px;border:1px solid #991b1b;border-radius:8px">${esc(e.message)}</p>`;
        const c = document.getElementById("gpw-close");
        if (c) c.onclick = closeModal;
      }
    }
  }

  // ---------- mount ---------------------------------------------------------
  function mount() {
    if (document.getElementById("gpw-fab")) return;
    const fab = document.createElement("button");
    fab.id = "gpw-fab";
    fab.type = "button";
    fab.textContent = "＋ Add peer";
    fab.title = "Add a Garage peer to this cluster";
    fab.onclick = openModal;
    document.body.appendChild(fab);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
})();
