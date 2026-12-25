(() => {
  const cfg = window.PLAMO_CONFIG || {};
  const LOCAL_KEY = "plamo_compe_vote_store_v1";
  const PENDING_SYNC_KEY = "plamo_pending_votes_v1";
  const VOTER_COOKIE = "plamo_voter_id";
  const ADMIN_SESSION_KEY = "plamo_admin_authed";

  const hasSupabase = Boolean(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase);
  const sb = hasSupabase ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;

  let store = { events: [], competitions: [], entries: [], votes: [] };
  let selectedEntryIds = new Set();
  let qrScanner = null;

  function loadPendingVotes() {
    try { return JSON.parse(localStorage.getItem(PENDING_SYNC_KEY) || "[]"); } catch (_) { return []; }
  }
  function savePendingVotes(list) {
    localStorage.setItem(PENDING_SYNC_KEY, JSON.stringify(list));
  }
  function enqueuePendingVote(compId, entryIds) {
    const list = loadPendingVotes().filter((p) => p.compId !== compId);
    list.push({ voterId, compId, entryIds, ts: Date.now() });
    savePendingVotes(list);
  }
  async function flushPendingVotes() {
    if (!navigator.onLine || !sb) return 0;
    const list = loadPendingVotes();
    if (list.length === 0) return 0;
    const remaining = [];
    let synced = 0;
    for (const item of list) {
      try {
        await sb.from("votes").delete().eq("competition_id", item.compId).eq("voter_id", item.voterId);
        const { error } = await sb.from("votes").insert(
          item.entryIds.map((entry_id) => ({
            competition_id: item.compId,
            entry_id,
            voter_id: item.voterId,
            source: "offline_auto_sync",
          }))
        );
        if (error) throw error;
        synced++;
      } catch (_) {
        remaining.push(item);
      }
    }
    savePendingVotes(remaining);
    return synced;
  }

  // --- Voter ID (Cookie + localStorage) ---
  function getOrCreateVoterId() {
    const match = document.cookie.match(new RegExp("(^| )" + VOTER_COOKIE + "=([^;]+)"));
    let id = match ? decodeURIComponent(match[2]) : localStorage.getItem(VOTER_COOKIE);
    if (!id) {
      id = "v_" + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "_" + Math.random().toString(36).slice(2, 8));
    }
    localStorage.setItem(VOTER_COOKIE, id);
    document.cookie = `${VOTER_COOKIE}=${encodeURIComponent(id)}; path=/; max-age=31536000; SameSite=Lax`;
    return id;
  }
  const voterId = getOrCreateVoterId();

  // --- Local Storage Helpers ---
  function loadLocal() {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return { events: [], competitions: [], entries: [], votes: [] };
  }
  function saveLocal() {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(store));
  }

  // --- Data Sync ---
  async function syncData() {
    updateConnBadge();
    if (!sb) {
      store = loadLocal();
      return;
    }
    try {
      const [ev, co, en, vo] = await Promise.all([
        sb.from("events").select("*").order("created_at", { ascending: false }),
        sb.from("competitions").select("*").order("sort_order", { ascending: true }),
        sb.from("entries").select("*").order("created_at", { ascending: true }),
        sb.from("votes").select("*"),
      ]);
      if (ev.error || co.error || en.error || vo.error) throw new Error("Supabase fetch error");
      store = {
        events: ev.data || [],
        competitions: co.data || [],
        entries: en.data || [],
        votes: vo.data || [],
      };
      saveLocal();
    } catch (e) {
      store = loadLocal();
      updateConnBadge(true);
    }
  }

  function updateConnBadge(forceOffline = false) {
    const el = document.getElementById("connBadge");
    if (!navigator.onLine || forceOffline) {
      el.textContent = "オフライン（保険QRモード）";
      el.className = "badge offline";
    } else if (sb) {
      el.textContent = "オンライン（Supabase接続）";
      el.className = "badge online";
    } else {
      el.textContent = "ローカルデモモード";
      el.className = "badge";
    }
  }

  // --- Navigation ---
  window.showView = (name) => {
    document.getElementById("view-voter").classList.toggle("hidden", name !== "voter");
    document.getElementById("view-admin").classList.toggle("hidden", name !== "admin");
    if (name === "admin") renderAdmin();
    else renderVoter();
  };

  window.switchAdminTab = (tab) => {
    ["manage", "cards", "scanner", "tally"].forEach((t) => {
      document.getElementById(`admin-tab-${t}`).classList.toggle("hidden", t !== tab);
    });
    if (tab === "cards") renderPrintCards();
    if (tab === "tally") renderTally();
  };

  // --- Admin Auth ---
  window.loginAdmin = () => {
    const pw = document.getElementById("adminPasswordInput").value;
    if (pw === (cfg.ADMIN_PASSWORD || "pachi-admin")) {
      sessionStorage.setItem(ADMIN_SESSION_KEY, "1");
      renderAdmin();
    } else {
      alert("パスワードが違います");
    }
  };
  window.logoutAdmin = () => {
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
    renderAdmin();
  };

  // --- Voter UI ---
  function renderVoter() {
    const evSel = document.getElementById("voterEventSelect");
    const activeEvents = store.events.filter((e) => e.is_active !== false);
    if (activeEvents.length === 0) {
      evSel.innerHTML = `<option value="">（イベント未登録：管理者画面からデモデータを投入できます）</option>`;
      document.getElementById("voterCompSelect").innerHTML = "";
      document.getElementById("voterEntriesGrid").innerHTML = "";
      return;
    }
    const prevEv = evSel.value;
    evSel.innerHTML = activeEvents.map((e) => `<option value="${e.id}">${esc(e.name)}</option>`).join("");
    if (activeEvents.some((e) => e.id === prevEv)) evSel.value = prevEv;
    onVoterEventChange();
  }

  window.onVoterEventChange = () => {
    const evId = document.getElementById("voterEventSelect").value;
    const comps = store.competitions.filter((c) => c.event_id === evId && c.is_open !== false);
    const compSel = document.getElementById("voterCompSelect");
    const prevComp = compSel.value;
    compSel.innerHTML = comps.map((c) => `<option value="${c.id}">${esc(c.name)}（上限 ${c.max_votes_per_user} 票）</option>`).join("");
    if (comps.some((c) => c.id === prevComp)) compSel.value = prevComp;
    onVoterCompChange();
  };

  window.onVoterCompChange = () => {
    const compId = document.getElementById("voterCompSelect").value;
    const comp = store.competitions.find((c) => c.id === compId);
    const meta = document.getElementById("voterCompMeta");
    const dupBanner = document.getElementById("duplicateBanner");
    dupBanner.classList.add("hidden");
    document.getElementById("voterResultBanner").classList.add("hidden");
    document.getElementById("offlineQrBox").classList.add("hidden");

    if (!comp) {
      meta.textContent = "";
      document.getElementById("voterEntriesGrid").innerHTML = "";
      return;
    }
    meta.textContent = `1人あたり最大 ${comp.max_votes_per_user} 作品まで投票できます。`;

    // Check existing votes for this voter & competition
    const prevVotes = store.votes.filter((v) => v.competition_id === compId && v.voter_id === voterId);
    if (prevVotes.length > 0) {
      const prevTitles = prevVotes
        .map((v) => store.entries.find((e) => e.id === v.entry_id)?.title || v.entry_id)
        .join(" / ");
      dupBanner.innerHTML = `
        <strong>⚠️ この部門にはすでに投票済みです（重複防止）</strong><br/>
        前回の投票内容：<strong>${esc(prevTitles)}</strong><br/>
        <div style="margin-top:6px;">
          <button class="sm warn" onclick="submitVote(true)">🔄 現在の選択内容で投票を上書き更新する</button>
        </div>
      `;
      dupBanner.classList.remove("hidden");
    }

    const entries = store.entries.filter((e) => e.competition_id === compId);
    const grid = document.getElementById("voterEntriesGrid");
    grid.innerHTML = entries
      .map((e) => {
        const sel = selectedEntryIds.has(e.id);
        return `
          <div class="entry-card ${sel ? "selected" : ""}" onclick="toggleEntrySelect('${e.id}')">
            ${e.thumbnail_data ? `<img class="thumb" src="${e.thumbnail_data}" alt="${esc(e.title)}" />` : `<div class="thumb">NO IMAGE</div>`}
            <div>
              <div style="font-weight:700;">${esc(e.title)}</div>
              <div style="font-size:0.8rem; color:var(--muted);">作者: ${esc(e.author_name)} / コード: ${esc(e.entry_code)}</div>
            </div>
          </div>
        `;
      })
      .join("");
  };

  window.toggleEntrySelect = (entryId) => {
    const compId = document.getElementById("voterCompSelect").value;
    const comp = store.competitions.find((c) => c.id === compId);
    const max = comp ? comp.max_votes_per_user : 1;
    if (selectedEntryIds.has(entryId)) {
      selectedEntryIds.delete(entryId);
    } else {
      if (selectedEntryIds.size >= max) {
        if (max === 1) selectedEntryIds.clear();
        else return alert(`この部門は最大 ${max} 作品まで選択できます`);
      }
      selectedEntryIds.add(entryId);
    }
    onVoterCompChange();
  };

  window.submitVote = async (allowOverwrite) => {
    const compId = document.getElementById("voterCompSelect").value;
    if (!compId) return alert("部門を選択してください");
    if (selectedEntryIds.size === 0) return alert("投票する作品を選択してください");

    const prevVotes = store.votes.filter((v) => v.competition_id === compId && v.voter_id === voterId);
    if (prevVotes.length > 0 && !allowOverwrite) {
      onVoterCompChange();
      return alert("すでに投票済みです。上書きする場合は黄色い案内バナーの「投票を上書き更新する」を押してください。");
    }

    const entryIds = Array.from(selectedEntryIds);

    // Offline or Supabase error fallback -> show QR code
    if (!navigator.onLine) {
      showOfflineQr(compId, entryIds);
      return;
    }

    try {
      if (sb) {
        await sb.from("votes").delete().eq("competition_id", compId).eq("voter_id", voterId);
        const rows = entryIds.map((entry_id) => ({
          competition_id: compId,
          entry_id,
          voter_id: voterId,
          source: "online",
        }));
        const { error } = await sb.from("votes").insert(rows);
        if (error) throw error;
        await syncData();
      } else {
        store.votes = store.votes.filter((v) => !(v.competition_id === compId && v.voter_id === voterId));
        entryIds.forEach((entry_id) => {
          store.votes.push({
            id: "vo_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
            competition_id: compId,
            entry_id,
            voter_id: voterId,
            source: "online",
            created_at: new Date().toISOString(),
          });
        });
        saveLocal();
      }
      const resBanner = document.getElementById("voterResultBanner");
      resBanner.textContent = allowOverwrite ? "✅ 投票内容を上書き更新しました！" : "✅ 投票を受け付けました！";
      resBanner.classList.remove("hidden");
      onVoterCompChange();
    } catch (e) {
      showOfflineQr(compId, entryIds);
    }
  };

  function showOfflineQr(compId, entryIds) {
    enqueuePendingVote(compId, entryIds);
    const box = document.getElementById("offlineQrBox");
    box.classList.remove("hidden");
    const payload = JSON.stringify({ v: 1, voterId, compId, entryIds, ts: Date.now() });
    QRCode.toCanvas(document.getElementById("offlineQrCanvas"), payload, { width: 220 });
  }

  // --- Admin UI ---
  function renderAdmin() {
    const authed = sessionStorage.getItem(ADMIN_SESSION_KEY) === "1";
    document.getElementById("adminLoginCard").classList.toggle("hidden", authed);
    document.getElementById("adminPanel").classList.toggle("hidden", !authed);
    if (!authed) return;

    const evSel = document.getElementById("adminEventSelect");
    const prevEv = evSel.value;
    evSel.innerHTML = store.events.map((e) => `<option value="${e.id}">${esc(e.name)}</option>`).join("");
    if (store.events.some((e) => e.id === prevEv)) evSel.value = prevEv;

    const compSel = document.getElementById("adminCompSelect");
    const prevComp = compSel.value;
    compSel.innerHTML = store.competitions
      .map((c) => {
        const ev = store.events.find((e) => e.id === c.event_id);
        return `<option value="${c.id}">${esc(ev?.name || "")} / ${esc(c.name)}</option>`;
      })
      .join("");
    if (store.competitions.some((c) => c.id === prevComp)) compSel.value = prevComp;

    const compList = document.getElementById("adminCompList");
    compList.innerHTML = store.competitions
      .map(
        (c) => `
        <div class="row" style="justify-content:space-between; padding:6px 0; border-bottom:1px solid var(--border);">
          <span>${esc(c.name)}（現在の上限: ${c.max_votes_per_user} 票）</span>
          <div class="row">
            <button class="sm" onclick="updateCompLimit('${c.id}', ${c.max_votes_per_user + 1})">上限+1</button>
            <button class="sm" onclick="updateCompLimit('${c.id}', Math.max(1, ${c.max_votes_per_user - 1}))">上限-1</button>
          </div>
        </div>`
      )
      .join("");
  }

  window.createEvent = async () => {
    const name = document.getElementById("newEventName").value.trim();
    if (!name) return;
    const item = { id: crypto.randomUUID(), name, description: "", is_active: true };
    if (sb) await sb.from("events").insert(item);
    else { store.events.unshift(item); saveLocal(); }
    document.getElementById("newEventName").value = "";
    await syncData();
    renderAdmin();
  };

  window.createCompetition = async () => {
    const event_id = document.getElementById("adminEventSelect").value;
    const name = document.getElementById("newCompName").value.trim();
    const max_votes_per_user = Math.max(1, parseInt(document.getElementById("newCompMaxVotes").value || "1", 10));
    if (!event_id || !name) return alert("イベントと部門名を入力してください");
    const item = { id: crypto.randomUUID(), event_id, name, max_votes_per_user, is_open: true, sort_order: store.competitions.length };
    if (sb) await sb.from("competitions").insert(item);
    else { store.competitions.push(item); saveLocal(); }
    document.getElementById("newCompName").value = "";
    await syncData();
    renderAdmin();
  };

  window.updateCompLimit = async (compId, newLimit) => {
    if (sb) await sb.from("competitions").update({ max_votes_per_user: newLimit }).eq("id", compId);
    else {
      const c = store.competitions.find((x) => x.id === compId);
      if (c) c.max_votes_per_user = newLimit;
      saveLocal();
    }
    await syncData();
    renderAdmin();
  };

  async function compressThumbnail(file) {
    if (!file) return "";
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const maxW = 160;
        const scale = Math.min(1, maxW / img.width);
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.65));
      };
      img.src = URL.createObjectURL(file);
    });
  }

  window.createEntry = async () => {
    const competition_id = document.getElementById("adminCompSelect").value;
    const title = document.getElementById("newEntryTitle").value.trim();
    const author_name = document.getElementById("newEntryAuthor").value.trim();
    const file = document.getElementById("newEntryThumb").files[0];
    if (!competition_id || !title || !author_name) return alert("部門・作品名・作者名を入力してください");
    const entry_code = "P" + Math.random().toString(36).slice(2, 7).toUpperCase();
    const thumbnail_data = await compressThumbnail(file);
    const item = { id: crypto.randomUUID(), competition_id, entry_code, title, author_name, thumbnail_data };
    if (sb) await sb.from("entries").insert(item);
    else { store.entries.push(item); saveLocal(); }
    document.getElementById("newEntryTitle").value = "";
    document.getElementById("newEntryAuthor").value = "";
    document.getElementById("newEntryThumb").value = "";
    await syncData();
    renderAdmin();
  };

  function renderPrintCards() {
    const box = document.getElementById("printCardsContainer");
    const baseUrl = location.href.split("?")[0];
    box.innerHTML = store.entries
      .map((e, i) => {
        const comp = store.competitions.find((c) => c.id === e.competition_id);
        return `
          <div class="work-card-print">
            <canvas id="card_qr_${i}"></canvas>
            <div class="write-space">
              <div class="sub">${esc(comp?.name || "")} / コード: ${esc(e.entry_code)}</div>
              <div class="sub">作品名</div>
              <div class="line">${esc(e.title)}</div>
              <div class="sub">作者名</div>
              <div class="line">${esc(e.author_name)}</div>
            </div>
          </div>`;
      })
      .join("");
    store.entries.forEach((e, i) => {
      const url = `${baseUrl}?entry=${encodeURIComponent(e.entry_code)}`;
      QRCode.toCanvas(document.getElementById(`card_qr_${i}`), url, { width: 96, margin: 1 });
    });
  }

  // --- Offline QR Scanner ---
  window.startQrScanner = () => {
    if (!window.Html5Qrcode) return alert("QRスキャナーライブラリが読み込めません");
    qrScanner = new Html5Qrcode("qrReader");
    qrScanner.start({ facingMode: "environment" }, { fps: 10, qrbox: 220 }, (text) => {
      window.processOfflineQrPayload(text);
    });
  };
  window.stopQrScanner = () => {
    if (qrScanner) qrScanner.stop().catch(() => {});
  };
  window.processOfflineQrPayload = async (raw) => {
    try {
      const data = JSON.parse(raw);
      if (!data.voterId || !data.compId || !Array.isArray(data.entryIds)) throw new Error("形式エラー");
      const existing = store.votes.filter((v) => v.competition_id === data.compId && v.voter_id === data.voterId);
      if (existing.length > 0 && !confirm(`ユーザー ${data.voterId} は既に投票済みです。上書きしますか？`)) {
        return;
      }
      if (sb) {
        await sb.from("votes").delete().eq("competition_id", data.compId).eq("voter_id", data.voterId);
        await sb.from("votes").insert(
          data.entryIds.map((entry_id) => ({
            competition_id: data.compId,
            entry_id,
            voter_id: data.voterId,
            source: "offline_qr",
          }))
        );
      } else {
        store.votes = store.votes.filter((v) => !(v.competition_id === data.compId && v.voter_id === data.voterId));
        data.entryIds.forEach((entry_id) => {
          store.votes.push({ id: "qr_" + Date.now(), competition_id: data.compId, entry_id, voter_id: data.voterId, source: "offline_qr" });
        });
        saveLocal();
      }
      await syncData();
      const res = document.getElementById("scannerResult");
      res.textContent = `✅ オフライン投票を反映しました（ユーザーID: ${data.voterId} / ${data.entryIds.length}票）`;
      res.classList.remove("hidden");
    } catch (e) {
      alert("QRデータの読み取りに失敗しました: " + e.message);
    }
  };

  function renderTally() {
    const box = document.getElementById("tallyContainer");
    box.innerHTML = store.competitions
      .map((c) => {
        const entries = store.entries.filter((e) => e.competition_id === c.id);
        const rows = entries
          .map((e) => ({
            entry: e,
            count: store.votes.filter((v) => v.competition_id === c.id && v.entry_id === e.id).length,
          }))
          .sort((a, b) => b.count - a.count);
        return `
          <div style="margin-bottom:14px;">
            <strong>${esc(c.name)}</strong>
            ${rows.map((r, i) => `<div class="row" style="justify-content:space-between; padding:4px 0; border-bottom:1px solid var(--border);"><span>${i + 1}位: ${esc(r.entry.title)}（${esc(r.entry.author_name)}）</span><strong>${r.count} 票</strong></div>`).join("")}
          </div>`;
      })
      .join("");
  }

  window.seedDemoData = async () => {
    const evId = crypto.randomUUID();
    const compId = crypto.randomUUID();
    const ev = { id: evId, name: "2026冬 ぱち組展示会", description: "デモイベント", is_active: true };
    const comp = { id: compId, event_id: evId, name: "ガンプラ・ぱち組部門", max_votes_per_user: 2, is_open: true, sort_order: 0 };
    const entries = [
      { id: crypto.randomUUID(), competition_id: compId, entry_code: "P1001", title: "サンプル機体A", author_name: "制作者A", thumbnail_data: "" },
      { id: crypto.randomUUID(), competition_id: compId, entry_code: "P1002", title: "サンプル機体B", author_name: "制作者B", thumbnail_data: "" },
      { id: crypto.randomUUID(), competition_id: compId, entry_code: "P1003", title: "サンプル機体C", author_name: "制作者C", thumbnail_data: "" },
    ];
    if (sb) {
      await sb.from("events").insert(ev);
      await sb.from("competitions").insert(comp);
      await sb.from("entries").insert(entries);
    } else {
      store.events.unshift(ev);
      store.competitions.push(comp);
      store.entries.push(...entries);
      saveLocal();
    }
    await syncData();
    renderAdmin();
    alert("デモデータを投入しました");
  };

  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }

  window.addEventListener("online", async () => {
    updateConnBadge();
    const synced = await flushPendingVotes();
    if (synced > 0) {
      await syncData();
      renderVoter();
      const resBanner = document.getElementById("voterResultBanner");
      resBanner.textContent = `✅ 通信回復により未送信の投票（${synced}件）を自動同期しました！`;
      resBanner.classList.remove("hidden");
    }
  });
  window.addEventListener("offline", () => updateConnBadge());

  (async () => {
    await flushPendingVotes();
    await syncData();
    const params = new URLSearchParams(location.search);
    const entryCode = params.get("entry");
    if (entryCode) {
      const target = store.entries.find((e) => e.entry_code === entryCode);
      if (target) selectedEntryIds.add(target.id);
    }
    renderVoter();
  })();
})();
