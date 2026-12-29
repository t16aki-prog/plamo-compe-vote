// 永続化・Supabase同期・オフライン未送信キュー管理
window.PlamoApp = window.PlamoApp || {};

(() => {
  const cfg = window.PLAMO_CONFIG || {};
  const LOCAL_KEY = "plamo_compe_vote_store_v1";
  const PENDING_SYNC_KEY = "plamo_pending_votes_v1";
  const VOTER_COOKIE = "plamo_voter_id";

  const hasSupabase = Boolean(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase);
  const sb = hasSupabase ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;

  let store = { events: [], competitions: [], entries: [], votes: [] };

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

  let voterId = getOrCreateVoterId();

  function resetVoterId() {
    voterId = "v_" + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "_" + Math.random().toString(36).slice(2, 8));
    localStorage.setItem(VOTER_COOKIE, voterId);
    document.cookie = `${VOTER_COOKIE}=${encodeURIComponent(voterId)}; path=/; max-age=31536000; SameSite=Lax`;
    return voterId;
  }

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

  function updateConnBadge(forceOffline = false) {
    const el = document.getElementById("connBadge");
    if (!el) return;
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
    } catch (_) {
      store = loadLocal();
      updateConnBadge(true);
    }
  }

  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }

  window.PlamoApp.storage = {
    cfg,
    sb,
    voterId,
    getVoterId: () => voterId,
    resetVoterId,
    getStore: () => store,
    saveLocal,
    enqueuePendingVote,
    flushPendingVotes,
    updateConnBadge,
    syncData,
    esc,
  };
})();
