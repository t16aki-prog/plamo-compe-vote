// 投票者画面（イベント・部門・作品選択、重複防止、上書き更新、オフラインQR生成）
window.PlamoApp = window.PlamoApp || {};

(() => {
  const { sb, getVoterId, resetVoterId, getStore, saveLocal, enqueuePendingVote, syncData, esc } = window.PlamoApp.storage;
  const selectedEntryIds = new Set();
  let lockedEntryId = null;
  const proxyMode = new URLSearchParams(location.search).get("proxy") === "1";

  function renderVoter() {
    const store = getStore();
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
    const store = getStore();
    const evId = document.getElementById("voterEventSelect").value;
    const ev = store.events.find((e) => e.id === evId);
    const banner = document.getElementById("currentEventBanner");
    if (banner) banner.textContent = ev ? `📌 イベント: ${ev.name}` : "📌 イベント未選択";
    const comps = store.competitions.filter((c) => c.event_id === evId && c.is_open !== false);
    const compSel = document.getElementById("voterCompSelect");
    const prevComp = compSel.value;
    compSel.innerHTML = comps.map((c) => `<option value="${c.id}">${esc(c.name)}（上限 ${c.max_votes_per_user} 票）</option>`).join("");
    if (comps.some((c) => c.id === prevComp)) compSel.value = prevComp;
    onVoterCompChange();
  };

  window.onVoterCompChange = () => {
    const store = getStore();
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

    const entries = lockedEntryId
      ? store.entries.filter((e) => e.id === lockedEntryId)
      : store.entries.filter((e) => e.competition_id === compId);
    const activeEvents = store.events.filter((e) => e.is_active !== false);
    const openComps = store.competitions.filter((c) => c.event_id === comp.event_id && c.is_open !== false);
    const hideSelector = Boolean(lockedEntryId) || (activeEvents.length <= 1 && openComps.length <= 1);
    const selectorCard = document.getElementById("voterEventSelect")?.closest(".card");
    if (selectorCard) selectorCard.classList.toggle("hidden", hideSelector);
    const submitBtn = document.getElementById("submitVoteBtn");
    if (submitBtn) submitBtn.textContent = lockedEntryId ? "🗳 この作品に投票する" : "🗳 投票を送信する";
    if (lockedEntryId) selectedEntryIds.add(lockedEntryId);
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
              ${e.creator_comment ? `<div style="font-size:0.78rem; color:#cbd5e1; margin-top:4px;">💬 ${esc(e.creator_comment)}</div>` : ""}
            </div>
          </div>
        `;
      })
      .join("");
  };

  window.toggleEntrySelect = (entryId) => {
    const store = getStore();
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

  function showOfflineQr(compId, entryIds) {
    enqueuePendingVote(compId, entryIds);
    const box = document.getElementById("offlineQrBox");
    box.classList.remove("hidden");
    const payload = JSON.stringify({ v: 1, voterId, compId, entryIds, ts: Date.now() });
    QRCode.toCanvas(document.getElementById("offlineQrCanvas"), payload, { width: 220 });
  }

  window.submitVote = async (allowOverwrite) => {
    const store = getStore();
    const compId = document.getElementById("voterCompSelect").value;
    if (!compId) return alert("部門を選択してください");
    if (selectedEntryIds.size === 0) return alert("投票する作品を選択してください");

    const voterId = getVoterId();
    const prevVotes = store.votes.filter((v) => v.competition_id === compId && v.voter_id === voterId);
    const comp = store.competitions.find((c) => c.id === compId);
    const maxVotes = comp ? comp.max_votes_per_user : 1;
    let isOverwrite = Boolean(allowOverwrite || prevVotes.length > 0);

    let entryIds = Array.from(selectedEntryIds);
    if (lockedEntryId && maxVotes >= 2 && prevVotes.length > 0) {
      const prevIds = prevVotes.map((v) => v.entry_id);
      if (prevIds.includes(lockedEntryId)) {
        entryIds = prevIds;
      } else if (prevIds.length < maxVotes) {
        entryIds = [...prevIds, lockedEntryId];
        isOverwrite = false;
      } else {
        if (!confirm(`この部門は最大 ${maxVotes} 票までです。最初の1票をこの作品に入れ替えますか？`)) return;
        entryIds = [...prevIds.slice(1), lockedEntryId];
      }
    }
    const support_comment = document.getElementById("voterSupportComment")?.value.trim() || "";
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
          support_comment,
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
            support_comment,
            source: "online",
            created_at: new Date().toISOString(),
          });
        });
        saveLocal();
      }
      if (document.getElementById("voterSupportComment")) document.getElementById("voterSupportComment").value = "";
      if (proxyMode) {
        resetVoterId();
        selectedEntryIds.clear();
      }
      onVoterCompChange();
      const resBanner = document.getElementById("voterResultBanner");
      resBanner.textContent = proxyMode
        ? "✅ 代理投票を受け付けました！（次の人のためにIDをリセットしました）"
        : (isOverwrite ? "✅ 投票内容を上書き更新しました！（投票しました）" : "✅ 投票しました！");
      resBanner.classList.remove("hidden");
    } catch (_) {
      showOfflineQr(compId, entryIds);
    }
  };

  window.PlamoApp.voter = {
    renderVoter,
    selectedEntryIds,
    setLockedEntryId: (id) => { lockedEntryId = id; },
  };
})();
