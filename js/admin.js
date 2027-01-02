// 管理者画面（認証、イベント/部門/作品管理、QR作品カード印刷、オフラインQRスキャナー、リアルタイム集計）
window.PlamoApp = window.PlamoApp || {};

(() => {
  const { cfg, sb, getStore, saveLocal, syncData, esc } = window.PlamoApp.storage;
  const ADMIN_SESSION_KEY = "plamo_admin_authed";
  let qrScanner = null;

  const ADMIN_EMAIL = "admin@plamo-compe.local";

  window.loginAdmin = async () => {
    const password = document.getElementById("adminPasswordInput").value;
    if (sb) {
      if (!password) return alert("パスワードを入力してください");
      const { error } = await sb.auth.signInWithPassword({ email: ADMIN_EMAIL, password });
      if (error) return alert("ログインに失敗しました: " + error.message);
      await renderAdmin();
    } else {
      if (password === "demo-admin") {
        sessionStorage.setItem(ADMIN_SESSION_KEY, "1");
        await renderAdmin();
      } else {
        alert("ローカルデモモードのパスワードは demo-admin です");
      }
    }
  };

  window.logoutAdmin = async () => {
    if (sb) await sb.auth.signOut();
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
    await renderAdmin();
  };

  async function renderAdmin() {
    const store = getStore();
    let authed = false;
    if (sb) {
      const { data } = await sb.auth.getSession();
      authed = Boolean(data?.session);
    } else {
      authed = sessionStorage.getItem(ADMIN_SESSION_KEY) === "1";
    }
    document.getElementById("adminLoginCard").classList.toggle("hidden", authed);
    document.getElementById("adminPanel").classList.toggle("hidden", !authed);
    if (!authed) return;

    let warnEl = document.getElementById("demoModeAdminWarn");
    if (!sb && !warnEl) {
      warnEl = document.createElement("div");
      warnEl.id = "demoModeAdminWarn";
      warnEl.className = "alert warn no-print";
      warnEl.textContent = "⚠️ 現在はローカルデモモードです（config.js に Supabase を設定するまで、他端末の投票は集計されません）。";
      document.getElementById("adminPanel").prepend(warnEl);
    } else if (sb && warnEl) {
      warnEl.remove();
    }

    const evSel = document.getElementById("adminEventSelect");
    const prevEv = evSel.value;
    evSel.innerHTML = store.events.map((e) => `<option value="${e.id}">${esc(e.name)}</option>`).join("");
    if (store.events.some((e) => e.id === prevEv)) evSel.value = prevEv;

    const statusLabel = { draft: "準備中", active: "開催中", paused: "停止中", ended: "終了" };
    const curEv = store.events.find((e) => e.id === evSel.value) || store.events[0];
    const banner = document.getElementById("currentEventBanner");
    if (banner) {
      banner.textContent = curEv ? `📌 選択中: ${curEv.name}（${statusLabel[curEv.status || "active"] || "開催中"}）` : "📌 イベント未選択";
    }

    const evList = document.getElementById("adminEventList");
    if (evList) {
      evList.innerHTML = store.events.length === 0
        ? `<div style="font-size:0.84rem;color:var(--muted);">まだイベントがありません。上のフォームから作成してください。</div>`
        : store.events.map((e) => {
            const st = e.status || (e.is_active === false ? "ended" : "active");
            const period = (e.start_date || e.end_date) ? `${e.start_date || "未定"} 〜 ${e.end_date || "未定"}` : "期間未設定";
            return `
              <div class="row" style="justify-content:space-between; padding:8px 0; border-bottom:1px solid var(--border);">
                <div>
                  <strong>${esc(e.name)}</strong>
                  <span class="badge">${statusLabel[st] || st}</span>
                  <div style="font-size:0.78rem; color:var(--muted);">期間: ${esc(period)}</div>
                </div>
                <div class="row">
                  <button class="sm ok" onclick="setEventStatus('${e.id}', 'active')">▶ 開始</button>
                  <button class="sm warn" onclick="setEventStatus('${e.id}', 'paused')">⏸ 停止</button>
                  <button class="sm danger" onclick="setEventStatus('${e.id}', 'ended')">⏹ 終了</button>
                  <button class="sm danger" onclick="deleteEvent('${e.id}')">🗑 削除</button>
                  <button class="sm primary" onclick="selectEventForSetup('${e.id}')">⚙ このイベントの設定を行う</button>
                </div>
              </div>`;
          }).join("");
    }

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
            <button class="sm danger" onclick="deleteCompetition('${c.id}')">削除</button>
          </div>
        </div>`
      )
      .join("");

    const entryList = document.getElementById("adminEntryList");
    if (entryList) {
      const selectedCompId = compSel.value;
      const entries = selectedCompId ? store.entries.filter((e) => e.competition_id === selectedCompId) : store.entries;
      entryList.innerHTML = entries.length === 0
        ? `<div style="font-size:0.84rem;color:var(--muted);">この部門にはまだ作品が登録されていません。</div>`
        : entries.map((e) => `
            <div class="row" style="justify-content:space-between; padding:6px 0; border-bottom:1px solid var(--border);">
              <div>
                <strong>${esc(e.title)}</strong>（${esc(e.author_name)}）<span class="badge">${esc(e.entry_code)}</span>
                ${e.creator_comment ? `<div style="font-size:0.78rem; color:var(--muted);">💬 ${esc(e.creator_comment)}</div>` : ""}
              </div>
              <div class="row">
                <button class="sm" onclick="updateEntryPhoto('${e.id}')">📷 写真変更</button>
                <button class="sm" onclick="editEntry('${e.id}')">✏️ 編集</button>
                <button class="sm danger" onclick="deleteEntry('${e.id}')">🗑 削除</button>
              </div>
            </div>`).join("");
    }
  }

  window.setEventStatus = async (eventId, status) => {
    const store = getStore();
    const is_active = status === "active";
    if (sb) await sb.from("events").update({ status, is_active }).eq("id", eventId);
    else {
      const ev = store.events.find((e) => e.id === eventId);
      if (ev) { ev.status = status; ev.is_active = is_active; }
      saveLocal();
    }
    await syncData();
    renderAdmin();
  };

  window.deleteEvent = async (eventId) => {
    if (!confirm("このイベントと紐づく部門・作品・投票をすべて削除しますか？")) return;
    const store = getStore();
    if (sb) await sb.from("events").delete().eq("id", eventId);
    else {
      const compIds = new Set(store.competitions.filter((c) => c.event_id === eventId).map((c) => c.id));
      const entryIds = new Set(store.entries.filter((e) => compIds.has(e.competition_id)).map((e) => e.id));
      store.events = store.events.filter((e) => e.id !== eventId);
      store.competitions = store.competitions.filter((c) => c.event_id !== eventId);
      store.entries = store.entries.filter((e) => !compIds.has(e.competition_id));
      store.votes = store.votes.filter((v) => !compIds.has(v.competition_id) && !entryIds.has(v.entry_id));
      saveLocal();
    }
    await syncData();
    renderAdmin();
  };

  window.selectEventForSetup = (eventId) => {
    const evSel = document.getElementById("adminEventSelect");
    if (evSel) evSel.value = eventId;
    renderAdmin();
    window.switchAdminTab("competitions");
  };

  window.handleCreateEvent = async () => {
    const store = getStore();
    const name = document.getElementById("newEventName").value.trim();
    const start_date = document.getElementById("newEventStart")?.value || null;
    const end_date = document.getElementById("newEventEnd")?.value || null;
    if (!name) return alert("イベント名を入力してください");
    const item = { id: crypto.randomUUID(), name, description: "", start_date, end_date, status: "active", is_active: true };
    if (sb) await sb.from("events").insert(item);
    else { store.events.unshift(item); saveLocal(); }
    document.getElementById("newEventName").value = "";
    if (document.getElementById("newEventStart")) document.getElementById("newEventStart").value = "";
    if (document.getElementById("newEventEnd")) document.getElementById("newEventEnd").value = "";
    await syncData();
    renderAdmin();
  };

  window.createCompetition = async () => {
    const store = getStore();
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
    const store = getStore();
    if (sb) await sb.from("competitions").update({ max_votes_per_user: newLimit }).eq("id", compId);
    else {
      const c = store.competitions.find((x) => x.id === compId);
      if (c) c.max_votes_per_user = newLimit;
      saveLocal();
    }
    await syncData();
    renderAdmin();
  };

  window.deleteCompetition = async (compId) => {
    if (!confirm("この部門と紐づく作品・投票を削除しますか？")) return;
    const store = getStore();
    if (sb) await sb.from("competitions").delete().eq("id", compId);
    else {
      store.competitions = store.competitions.filter((c) => c.id !== compId);
      const removedIds = new Set(store.entries.filter((e) => e.competition_id === compId).map((e) => e.id));
      store.entries = store.entries.filter((e) => e.competition_id !== compId);
      store.votes = store.votes.filter((v) => v.competition_id !== compId && !removedIds.has(v.entry_id));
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
    const store = getStore();
    const competition_id = document.getElementById("adminCompSelect").value;
    const title = document.getElementById("newEntryTitle").value.trim();
    const author_name = document.getElementById("newEntryAuthor").value.trim();
    const creator_comment = document.getElementById("newEntryComment")?.value.trim() || "";
    const file = document.getElementById("newEntryThumb").files[0];
    if (!competition_id || !title || !author_name) return alert("部門・作品名・作者名を入力してください");
    const entry_code = "P" + Math.random().toString(36).slice(2, 7).toUpperCase();
    const thumbnail_data = await compressThumbnail(file);
    const item = { id: crypto.randomUUID(), competition_id, entry_code, title, author_name, creator_comment, thumbnail_data };
    if (sb) await sb.from("entries").insert(item);
    else { store.entries.push(item); saveLocal(); }
    document.getElementById("newEntryTitle").value = "";
    document.getElementById("newEntryAuthor").value = "";
    if (document.getElementById("newEntryComment")) document.getElementById("newEntryComment").value = "";
    document.getElementById("newEntryThumb").value = "";
    await syncData();
    renderAdmin();
  };

  window.updateEntryPhoto = (entryId) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      const thumbnail_data = await compressThumbnail(file);
      const store = getStore();
      const e = store.entries.find((x) => x.id === entryId);
      if (!e) return;
      if (sb) {
        const { error } = await sb.from("entries").update({ thumbnail_data }).eq("id", entryId);
        if (error) return alert("写真の更新に失敗しました: " + error.message);
      } else {
        e.thumbnail_data = thumbnail_data;
        saveLocal();
      }
      await syncData();
      renderAdmin();
      alert("写真を更新しました");
    };
    input.click();
  };

  window.editEntry = async (entryId) => {
    const store = getStore();
    const e = store.entries.find((x) => x.id === entryId);
    if (!e) return;
    const title = prompt("作品名を編集", e.title);
    if (title === null) return;
    const author_name = prompt("作者名を編集", e.author_name);
    if (author_name === null) return;
    const creator_comment = prompt("製作者コメントを編集", e.creator_comment || "");
    if (creator_comment === null) return;
    const updated = { title: title.trim() || e.title, author_name: author_name.trim() || e.author_name, creator_comment: creator_comment.trim() };
    if (sb) await sb.from("entries").update(updated).eq("id", entryId);
    else { Object.assign(e, updated); saveLocal(); }
    await syncData();
    renderAdmin();
  };

  window.deleteEntry = async (entryId) => {
    if (!confirm("この作品と紐づく投票を削除しますか？")) return;
    const store = getStore();
    if (sb) await sb.from("entries").delete().eq("id", entryId);
    else {
      store.entries = store.entries.filter((e) => e.id !== entryId);
      store.votes = store.votes.filter((v) => v.entry_id !== entryId);
      saveLocal();
    }
    await syncData();
    renderAdmin();
  };

  function renderPrintCards() {
    const store = getStore();
    const box = document.getElementById("printCardsContainer");
    const baseUrl = location.href.split("?")[0];
    box.innerHTML = store.entries
      .map((e, i) => {
        const comp = store.competitions.find((c) => c.id === e.competition_id);
        return `
          <div class="work-card-print">
            <img id="card_qr_${i}" width="96" height="96" style="width:96px;height:96px;flex-shrink:0;background:#fff;" alt="QR" />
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
      const imgEl = document.getElementById(`card_qr_${i}`);
      if (window.QRCode && typeof window.QRCode.toDataURL === "function") {
        window.QRCode.toDataURL(url, { width: 96, margin: 1 }, (err, dataUrl) => {
          if (!err && dataUrl) imgEl.src = dataUrl;
        });
      } else {
        imgEl.src = `https://api.qrserver.com/v1/create-qr-code/?size=96x96&data=${encodeURIComponent(url)}`;
      }
    });
  }

  let scannerCooldown = false;
  window.startQrScanner = () => {
    if (!window.Html5Qrcode) return alert("QRスキャナーライブラリが読み込めません");
    qrScanner = new Html5Qrcode("qrReader");
    qrScanner.start({ facingMode: "environment" }, { fps: 10, qrbox: 220 }, (text) => {
      if (scannerCooldown) return;
      scannerCooldown = true;
      setTimeout(() => { scannerCooldown = false; }, 2500);
      window.processOfflineQrPayload(text);
    });
  };

  window.stopQrScanner = () => {
    if (qrScanner) qrScanner.stop().catch(() => {});
  };

  window.processOfflineQrPayload = async (raw) => {
    const store = getStore();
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
    const store = getStore();
    const box = document.getElementById("tallyContainer");
    box.innerHTML = store.competitions
      .map((c) => {
        const entries = store.entries.filter((e) => e.competition_id === c.id);
        const rows = entries
          .map((e) => {
            const entryVotes = store.votes.filter((v) => v.competition_id === c.id && v.entry_id === e.id);
            const comments = entryVotes.map((v) => v.support_comment).filter(Boolean);
            return { entry: e, count: entryVotes.length, comments };
          })
          .sort((a, b) => b.count - a.count);
        return `
          <div style="margin-bottom:14px;">
            <strong>${esc(c.name)}</strong>
            ${rows.map((r, i) => `
              <div style="padding:6px 0; border-bottom:1px solid var(--border);">
                <div class="row" style="justify-content:space-between;">
                  <span>${i + 1}位: ${esc(r.entry.title)}（${esc(r.entry.author_name)}）</span>
                  <strong>${r.count} 票</strong>
                </div>
                ${r.comments.length > 0 ? `<div style="font-size:0.78rem; color:var(--muted); margin-top:4px;">💬 ${r.comments.map((cm) => esc(cm)).join(" / ")}</div>` : ""}
              </div>`).join("")}
          </div>`;
      })
      .join("");
  }

  window.seedDemoData = async () => {
    const store = getStore();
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

  window.PlamoApp.admin = {
    renderAdmin,
    renderPrintCards,
    renderTally,
  };
})();
