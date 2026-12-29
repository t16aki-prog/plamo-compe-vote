// 画面ルーティング・オンライン復帰時同期・初期化
(() => {
  const { storage, voter, admin } = window.PlamoApp;

  window.showView = (name) => {
    document.getElementById("view-voter").classList.toggle("hidden", name !== "voter");
    document.getElementById("view-admin").classList.toggle("hidden", name !== "admin");
    if (name === "admin") admin.renderAdmin();
    else voter.renderVoter();
  };

  window.switchAdminTab = (tab) => {
    ["events", "competitions", "entries", "cards", "scanner", "tally"].forEach((t) => {
      document.getElementById(`admin-tab-${t}`).classList.toggle("hidden", t !== tab);
    });
    if (tab === "cards") admin.renderPrintCards();
    if (tab === "tally") admin.renderTally();
  };

  window.addEventListener("online", async () => {
    storage.updateConnBadge();
    const synced = await storage.flushPendingVotes();
    if (synced > 0) {
      await storage.syncData();
      voter.renderVoter();
      const resBanner = document.getElementById("voterResultBanner");
      resBanner.textContent = `✅ 通信回復により未送信の投票（${synced}件）を自動同期しました！`;
      resBanner.classList.remove("hidden");
    }
  });

  window.addEventListener("offline", () => storage.updateConnBadge());

  (async () => {
    const synced = await storage.flushPendingVotes();
    await storage.syncData();
    const params = new URLSearchParams(location.search);
    if (params.get("admin") === "1") {
      document.getElementById("adminNavBtn")?.classList.remove("hidden");
    }
    const entryCode = params.get("entry");
    let targetComp = null;
    if (entryCode) {
      const store = storage.getStore();
      const target = store.entries.find((e) => e.entry_code === entryCode);
      if (target) {
        voter.setLockedEntryId(target.id);
        voter.selectedEntryIds.add(target.id);
        targetComp = store.competitions.find((c) => c.id === target.competition_id) || null;
      }
    }
    voter.renderVoter();
    if (targetComp) {
      const evSel = document.getElementById("voterEventSelect");
      const compSel = document.getElementById("voterCompSelect");
      if (evSel && compSel) {
        evSel.value = targetComp.event_id;
        window.onVoterEventChange();
        compSel.value = targetComp.id;
        window.onVoterCompChange();
      }
    }
    if (synced > 0) {
      const resBanner = document.getElementById("voterResultBanner");
      resBanner.textContent = `✅ 起動時に未送信の投票（${synced}件）を自動同期しました！`;
      resBanner.classList.remove("hidden");
    }
  })();
})();
