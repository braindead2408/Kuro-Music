(() => {
  const STORAGE_KEYS = {
    access: "kuro_access_token",
    refresh: "kuro_refresh_token",
    user: "kuro_user",
    theme: "kuro_theme",
  };

  function applyWebTheme(themeId) {
    const valid = ["obsidian", "slate", "crimson", "emerald"].includes(themeId) ? themeId : "obsidian";
    document.documentElement.setAttribute("data-theme", valid);
    localStorage.setItem(STORAGE_KEYS.theme, valid);
    const sel = document.getElementById("web-theme-select");
    if (sel) sel.value = valid;
  }
  applyWebTheme(localStorage.getItem(STORAGE_KEYS.theme) || "obsidian");

  const state = {
    accessToken: localStorage.getItem(STORAGE_KEYS.access),
    refreshToken: localStorage.getItem(STORAGE_KEYS.refresh),
    user: JSON.parse(localStorage.getItem(STORAGE_KEYS.user) || "null"),
    health: null,
    overview: null,
    authMode: "login",
    activeTab: "overview",
    libView: "tracks",
    libFilter: { artist: null, album: null },
    tracks: [],
    favorites: new Set(),
    queue: [],
    queueIndex: -1,
    quality: "original",
    jamWs: null,
    jamRoomCode: null,
    createdJamRooms: [],
    jobsTimer: null,
    logsTimer: null,
    analyticsWindow: "7d",
    analyticsTimer: null,
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    const val = bytes / Math.pow(1024, idx);
    return `${val.toFixed(val >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`;
  }

  function formatDuration(seconds) {
    if (!seconds || !Number.isFinite(seconds) || seconds < 0) return "0:00";
    const total = Math.floor(seconds);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function formatDate(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
  }

  function toast(msg, type = "info") {
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    $("toast-container").appendChild(el);
    setTimeout(() => el.remove(), 3600);
  }

  function saveSession(tokenPair) {
    state.accessToken = tokenPair.access_token;
    state.refreshToken = tokenPair.refresh_token;
    state.user = tokenPair.user;
    localStorage.setItem(STORAGE_KEYS.access, tokenPair.access_token);
    localStorage.setItem(STORAGE_KEYS.refresh, tokenPair.refresh_token);
    localStorage.setItem(STORAGE_KEYS.user, JSON.stringify(tokenPair.user));
  }

  function clearSession() {
    state.accessToken = null;
    state.refreshToken = null;
    state.user = null;
    localStorage.removeItem(STORAGE_KEYS.access);
    localStorage.removeItem(STORAGE_KEYS.refresh);
    localStorage.removeItem(STORAGE_KEYS.user);
    if (state.jamWs) {
      state.jamWs.close();
      state.jamWs = null;
    }
    if (state.jobsTimer) {
      clearInterval(state.jobsTimer);
      state.jobsTimer = null;
    }
    if (state.logsTimer) {
      clearInterval(state.logsTimer);
      state.logsTimer = null;
    }
    if (state.analyticsTimer) {
      clearInterval(state.analyticsTimer);
      state.analyticsTimer = null;
    }
    closePlayer();
  }

  async function tryRefreshToken() {
    if (!state.refreshToken) return false;
    try {
      const res = await fetch("/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: state.refreshToken }),
      });
      if (!res.ok) return false;
      const data = await res.json();
      saveSession(data);
      return true;
    } catch {
      return false;
    }
  }

  async function api(path, options = {}, retry = true) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    if (state.accessToken) {
      headers["Authorization"] = `Bearer ${state.accessToken}`;
    }
    const res = await fetch(path, { ...options, headers });
    if (res.status === 401 && retry && state.refreshToken) {
      const refreshed = await tryRefreshToken();
      if (refreshed) return api(path, options, false);
      clearSession();
      renderAuthState();
      throw new Error("Session expired. Please sign in again.");
    }
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const body = await res.json();
        detail = body.detail || detail;
      } catch {
        // ignore non-json error
      }
      throw new Error(detail);
    }
    if (res.status === 204) return null;
    return res.json();
  }

  // ---------------------------------------------------------------------------
  // Pre-auth & Authentication
  // ---------------------------------------------------------------------------
  async function loadHealth() {
    try {
      const res = await fetch("/api/health");
      if (!res.ok) throw new Error("Health check failed");
      const h = await res.json();
      state.health = h;

      $("preauth-dot").className = "dot dot-success";
      $("preauth-status").textContent = `Server Online · v${h.version}`;
      $("preauth-meta").textContent = `${h.library_track_count} tracks · ffmpeg:${h.ffmpeg_available ? "ok" : "no"} · yt-dlp:${h.yt_dlp_available ? "ok" : "no"}`;
      $("sidebar-version").textContent = `v${h.version}`;

      if (h.setup_required) {
        setAuthMode("register", true);
        $("setup-banner").classList.remove("hidden");
        $("auth-tabs").classList.add("hidden");
      } else {
        $("setup-banner").classList.add("hidden");
        $("auth-tabs").classList.remove("hidden");
      }
      return h;
    } catch {
      $("preauth-dot").className = "dot dot-danger";
      $("preauth-status").textContent = "Server Unreachable";
      return null;
    }
  }

  function setAuthMode(mode, isFirstRun = false) {
    state.authMode = mode;
    document.querySelectorAll("[data-auth-mode]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.authMode === mode);
    });
    const isReg = mode === "register";
    const needInvite = isReg && !isFirstRun && state.health && !state.health.registration_open;
    $("invite-field").classList.toggle("hidden", !needInvite);
    $("auth-invite").required = Boolean(needInvite);
    $("invite-hint").textContent = needInvite ? "(required)" : "";
    $("auth-password").autocomplete = isReg ? "new-password" : "current-password";
    $("auth-submit").textContent = isFirstRun
      ? "Create Admin Account"
      : isReg
        ? "Create Account"
        : "Sign In";
    $("auth-error").classList.add("hidden");
  }

  async function renderAuthState() {
    const h = await loadHealth();
    if (!state.accessToken) {
      $("auth-screen").classList.remove("hidden");
      $("app-shell").classList.add("hidden");
      return;
    }
    try {
      const me = await api("/auth/me");
      state.user = me;
      localStorage.setItem(STORAGE_KEYS.user, JSON.stringify(me));
    } catch {
      clearSession();
      $("auth-screen").classList.remove("hidden");
      $("app-shell").classList.add("hidden");
      return;
    }

    $("auth-screen").classList.add("hidden");
    $("app-shell").classList.remove("hidden");

    const isAdmin = state.user.role === "admin";
    document.querySelectorAll(".admin-only").forEach((el) => {
      el.classList.toggle("hidden", !isAdmin);
    });
    $("user-name").textContent = state.user.username;
    $("user-role").textContent = state.user.role;
    $("user-avatar").textContent = (state.user.username || "K")[0];

    if (h) {
      $("topbar-health-badge").innerHTML = `<span class="dot dot-success"></span> Online · v${escapeHtml(h.version)}`;
    }
    await refreshActiveTab();
  }

  // ---------------------------------------------------------------------------
  // Navigation & Tab Refresh
  // ---------------------------------------------------------------------------
  const TAB_META = {
    overview: ["Overview", "Server diagnostics, library status & active services"],
    analytics: ["Advanced Analytics", "Cloudflare Worker + KV Heartbeat radar, latency percentiles, cohorts & backend telemetry"],
    library: ["Library", "Browse local hi-res tracks, albums, artists & stream audio"],
    ytm: ["YouTube Music", "Search, stream, save tracks & manage YTM account auth"],
    playlists: ["Playlists & Activity", "Unified playlists, favorites & listening history"],
    jam: ["Jam Rooms", "Real-time listen-together WebSocket rooms"],
    logs: ["Logs", "Live server HTTP access and application logs"],
    admin: ["Users & Invites", "Manage user accounts and generate registration invites"],
  };

  function switchTab(tab) {
    if ((tab === "admin" || tab === "logs" || tab === "analytics") && state.user?.role !== "admin") tab = "overview";
    state.activeTab = tab;
    if (tab !== "logs" && state.logsTimer) {
      clearInterval(state.logsTimer);
      state.logsTimer = null;
    }
    if (tab !== "analytics" && state.analyticsTimer) {
      clearInterval(state.analyticsTimer);
      state.analyticsTimer = null;
    }
    document.querySelectorAll(".nav-item").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tab);
    });
    document.querySelectorAll(".tab-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `tab-${tab}`);
    });
    const [title, sub] = TAB_META[tab] || ["Console", ""];
    $("page-title").textContent = title;
    $("page-subtitle").textContent = sub;
    refreshActiveTab();
  }

  async function refreshActiveTab() {
    try {
      if (state.activeTab === "overview") await loadOverview();
      else if (state.activeTab === "analytics") await loadAnalyticsTab();
      else if (state.activeTab === "library") await loadLibrary();
      else if (state.activeTab === "ytm") await loadYTM();
      else if (state.activeTab === "playlists") await loadPlaylistsAndActivity();
      else if (state.activeTab === "jam") renderCreatedJamRooms();
      else if (state.activeTab === "logs") await loadLogsTab();
      else if (state.activeTab === "admin") await loadAdminTab();
    } catch (err) {
      toast(err.message || "Failed to load data", "error");
    }
  }

  // ---------------------------------------------------------------------------
  // Overview Tab
  // ---------------------------------------------------------------------------
  async function loadOverview() {
    const h = await loadHealth();
    let ov = null;
    if (state.user?.role === "admin") {
      try {
        ov = await api("/api/admin/overview");
        state.overview = ov;
      } catch {
        ov = null;
      }
    }

    if (h) {
      const usedPct = h.disk_total_bytes
        ? Math.min(100, Math.round((h.disk_used_bytes / h.disk_total_bytes) * 100))
        : 0;
      $("disk-percent-badge").textContent = `${usedPct}%`;
      $("disk-progress-fill").style.width = `${usedPct}%`;
      $("disk-used-label").textContent = `${formatBytes(h.disk_used_bytes)} used of ${formatBytes(h.disk_total_bytes)}`;
      $("disk-free-label").textContent = `${formatBytes(h.disk_free_bytes)} free`;

      $("capabilities-list").innerHTML = `
        <div class="kv-row"><span class="kv-key">ffmpeg Transcoder</span><span class="kv-val">${h.ffmpeg_available ? '<span class="badge badge-success">Available</span>' : '<span class="badge badge-danger">Missing</span>'}</span></div>
        <div class="kv-row"><span class="kv-key">yt-dlp Engine</span><span class="kv-val">${h.yt_dlp_available ? `<span class="badge badge-success">${escapeHtml(h.yt_dlp_version || "Available")}</span>` : '<span class="badge badge-danger">Missing</span>'}</span></div>
        <div class="kv-row"><span class="kv-key">Open Registration</span><span class="kv-val">${h.registration_open ? "Enabled" : "Invite Only"}</span></div>
      `;

      const stats = [
        { label: "Indexed Tracks", value: h.library_track_count, sub: ov ? `${ov.stats.tracks_local} local · ${ov.stats.tracks_ytm_saved} YTM saved` : "Local & saved library" },
        { label: "Free Storage", value: formatBytes(h.disk_free_bytes), sub: `${formatBytes(h.disk_total_bytes)} total` },
        { label: "Server Version", value: `v${h.version}`, sub: "FastAPI + SQLite WAL" },
      ];
      if (ov) {
        stats.push(
          { label: "Users", value: ov.users.length, sub: `${ov.stats.invites_unused} unused invites` },
          { label: "Playlists", value: ov.stats.playlists_total, sub: `${ov.stats.favorites_total} favorites · ${ov.stats.history_total} plays` },
          { label: "Active Jam Rooms", value: ov.stats.active_jam_rooms, sub: "WebSocket sync" }
        );
      }
      $("overview-stats").innerHTML = stats
        .map(
          (s) => `
          <div class="glass-card stat-card">
            <div class="stat-label">${escapeHtml(s.label)}</div>
            <div class="stat-value">${escapeHtml(s.value)}</div>
            <div class="stat-sub">${escapeHtml(s.sub)}</div>
          </div>`
        )
        .join("");
    }

    if (ov) {
      const c = ov.config;
      const t = ov.tunnel || {};
      const rows = [
        ["Listen Port", c.port],
        ["Max Transcode Bitrate", `${c.max_transcode_bitrate} kbps`],
        ["Access / Refresh TTL", `${c.access_token_expire_minutes}m / ${c.refresh_token_expire_days}d`],
        ["YTM URL Cache", `${c.ytm_cache_max_size} entries · ${c.ytm_cache_ttl_seconds}s`],
        ["Music Dir", c.music_dir],
        ["Config Dir", c.config_dir],
        ["Downloads Dir", c.downloads_dir],
      ];
      if (t.discovery_url) rows.unshift(["Discovery Worker", t.discovery_url]);
      if (t.active_url) rows.unshift(["Active Quick Tunnel", t.active_url]);
      renderServerUrlTiles($("overview-urls-grid"), t);
      $("config-list").innerHTML = rows
        .map(([k, v]) => `<div class="kv-row"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val">${escapeHtml(v)}</span></div>`)
        .join("");

      $("overview-jam-list").innerHTML = ov.jam_rooms.length
        ? ov.jam_rooms
            .map(
              (r) => `
            <div class="item-row">
              <div class="item-left">
                <div>
                  <div class="item-title">${escapeHtml(r.name)} <span class="badge badge-accent">${escapeHtml(r.room_code)}</span></div>
                  <div class="item-sub">Host: ${escapeHtml(r.host_username)} · ${r.participant_count} listeners</div>
                </div>
              </div>
              <button class="btn btn-ghost btn-xs" onclick="window.__kuroJoinJam('${escapeHtml(r.room_code)}')">Monitor</button>
            </div>`
            )
            .join("")
        : `<div class="empty-state">No active Jam rooms.</div>`;

      $("overview-jobs-list").innerHTML = ov.recent_jobs.length
        ? ov.recent_jobs.slice(0, 6).map(renderJobRow).join("")
        : `<div class="empty-state">No recent download jobs.</div>`;
    } else {
      const jobs = await api("/api/ytm/jobs");
      $("overview-jobs-list").innerHTML = jobs.length
        ? jobs.slice(0, 6).map(renderJobRow).join("")
        : `<div class="empty-state">No download jobs yet.</div>`;
      $("overview-jam-list").innerHTML = `<div class="empty-state">Create or join a Jam room in the Jam Rooms tab.</div>`;
    }
  }

  // ---------------------------------------------------------------------------
  // Library & Audio Player
  // ---------------------------------------------------------------------------
  async function loadLibrary() {
    const q = $("lib-search").value.trim();
    const sort = $("lib-sort").value;

    try {
      const favs = await api("/api/me/favorites");
      state.favorites = new Set(favs.map((f) => f.item_key));
    } catch {
      // ignore
    }

    const filterChip = $("lib-filter-chip");
    if (state.libFilter.artist || state.libFilter.album) {
      filterChip.classList.remove("hidden");
      $("lib-filter-label").textContent = state.libFilter.album
        ? `Album: ${state.libFilter.album}`
        : `Artist: ${state.libFilter.artist}`;
    } else {
      filterChip.classList.add("hidden");
    }

    const container = $("library-content");

    if (state.libView === "tracks") {
      const params = new URLSearchParams({ sort, limit: "100" });
      if (q) params.set("q", q);
      if (state.libFilter.artist) params.set("artist", state.libFilter.artist);
      if (state.libFilter.album) params.set("album", state.libFilter.album);

      const tracks = await api(`/api/library/tracks?${params.toString()}`);
      state.tracks = tracks;

      if (!tracks.length) {
        container.innerHTML = `<div class="empty-state">No tracks indexed yet. Place audio files in your music folder and run <strong>Scan Library</strong>, or save tracks from YouTube Music.</div>`;
        return;
      }

      container.innerHTML = `<div class="list-stack">${tracks
        .map((t, idx) => {
          const isFav = state.favorites.has(`local:${t.id}`);
          const cover = t.cover_thumb_url
            ? `<img class="thumb" src="${escapeHtml(t.cover_thumb_url)}" alt="" />`
            : `<div class="thumb">♫</div>`;
          return `
            <div class="item-row">
              <div class="item-left">
                ${cover}
                <div style="min-width:0">
                  <div class="item-title">${escapeHtml(t.title)}</div>
                  <div class="item-sub">${escapeHtml(t.artist)} · ${escapeHtml(t.album)}</div>
                </div>
              </div>
              <div class="item-actions">
                <span class="badge">${escapeHtml(t.quality_label)}</span>
                <span class="muted small">${formatDuration(t.duration)}</span>
                <button class="btn btn-primary btn-xs" data-play-idx="${idx}">Play</button>
                <button class="btn btn-ghost btn-xs" data-fav-idx="${idx}">${isFav ? "♥" : "♡"}</button>
                <button class="btn btn-ghost btn-xs" data-lyrics-id="${escapeHtml(t.id)}">Lyrics</button>
                <button class="btn btn-ghost btn-xs" data-hd-cover="${escapeHtml(t.id)}">HD Cover</button>
                <button class="btn btn-danger btn-xs" data-del-track="${escapeHtml(t.id)}">Remove</button>
              </div>
            </div>`;
        })
        .join("")}</div>`;

      container.querySelectorAll("[data-play-idx]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.dataset.playIdx);
          playLocalQueue(state.tracks, idx);
        });
      });
      container.querySelectorAll("[data-fav-idx]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const t = state.tracks[Number(btn.dataset.favIdx)];
          const res = await api("/api/me/favorites/toggle", {
            method: "POST",
            body: JSON.stringify({
              source_type: "local",
              track_id: t.id,
              title: t.title,
              artist: t.artist,
              album: t.album,
              duration: t.duration,
              cover_url: t.cover_thumb_url,
            }),
          });
          btn.textContent = res.favorited ? "♥" : "♡";
          toast(res.favorited ? "Added to favorites" : "Removed from favorites", "success");
        });
      });
      container.querySelectorAll("[data-lyrics-id]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const data = await api(`/api/library/tracks/${btn.dataset.lyricsId}/lyrics`);
          openModal("Synced Lyrics (.lrc)", data.synced_lrc || "No embedded or .lrc lyrics found for this track.");
        });
      });
      container.querySelectorAll("[data-hd-cover]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try {
            await api(`/api/library/tracks/${encodeURIComponent(btn.dataset.hdCover)}/hd-cover`, { method: "POST" });
            toast("Updated HD cover art", "success");
            loadLibrary();
          } catch (err) {
            toast(err.message, "error");
          } finally {
            btn.disabled = false;
          }
        });
      });
      container.querySelectorAll("[data-del-track]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            const res = await api(`/api/library/tracks/${encodeURIComponent(btn.dataset.delTrack)}`, { method: "DELETE" });
            toast(res.file_deleted ? "Removed track and deleted server file" : "Removed track for your account", "info");
            loadLibrary();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
    } else if (state.libView === "albums") {
      const albums = await api("/api/library/albums?limit=100");
      if (!albums.length) {
        container.innerHTML = `<div class="empty-state">No albums indexed yet.</div>`;
        return;
      }
      container.innerHTML = `<div class="media-grid">${albums
        .map(
          (a) => `
          <div class="media-card" data-album="${escapeHtml(a.album)}">
            ${a.cover_thumb_url ? `<img class="media-art" src="${escapeHtml(a.cover_thumb_url)}" alt="" />` : `<div class="media-art">♫</div>`}
            <div class="item-title">${escapeHtml(a.album)}</div>
            <div class="item-sub">${escapeHtml(a.artist)} · ${a.track_count} tracks</div>
          </div>`
        )
        .join("")}</div>`;
      container.querySelectorAll("[data-album]").forEach((card) => {
        card.addEventListener("click", () => {
          state.libFilter = { artist: null, album: card.dataset.album };
          setLibView("tracks");
        });
      });
    } else if (state.libView === "artists") {
      const artists = await api("/api/library/artists?limit=100");
      if (!artists.length) {
        container.innerHTML = `<div class="empty-state">No artists indexed yet.</div>`;
        return;
      }
      container.innerHTML = `<div class="media-grid">${artists
        .map(
          (a) => `
          <div class="media-card" data-artist="${escapeHtml(a.artist)}">
            ${a.cover_thumb_url ? `<img class="media-art" src="${escapeHtml(a.cover_thumb_url)}" alt="" />` : `<div class="media-art">♪</div>`}
            <div class="item-title">${escapeHtml(a.artist)}</div>
            <div class="item-sub">${a.album_count} albums · ${a.track_count} tracks</div>
          </div>`
        )
        .join("")}</div>`;
      container.querySelectorAll("[data-artist]").forEach((card) => {
        card.addEventListener("click", () => {
          state.libFilter = { artist: card.dataset.artist, album: null };
          setLibView("tracks");
        });
      });
    }
  }

  function setLibView(view) {
    state.libView = view;
    document.querySelectorAll("[data-lib-view]").forEach((b) => {
      b.classList.toggle("active", b.dataset.libView === view);
    });
    loadLibrary();
  }

  // Audio Player Controls
  const audioEl = $("audio-el");

  function playLocalQueue(tracks, idx) {
    state.queue = tracks.map((t) => ({
      source: "local",
      id: t.id,
      title: t.title,
      artist: t.artist,
      cover: t.cover_thumb_url || "",
      qualityLabel: t.quality_label,
      duration: t.duration,
    }));
    playQueueIndex(idx);
  }

  function playYtmTrack(t) {
    state.queue = [
      {
        source: "ytm",
        videoId: t.video_id,
        title: t.title,
        artist: t.artist,
        cover: t.cover_url || "",
        qualityLabel: "YTM STREAM",
        duration: t.duration || 0,
      },
    ];
    playQueueIndex(0);
  }

  function buildStreamUrl(item) {
    const token = encodeURIComponent(state.accessToken || "");
    if (item.source === "local") {
      return `/api/stream/local/${encodeURIComponent(item.id)}?quality=${encodeURIComponent(state.quality)}&token=${token}`;
    }
    return `/api/ytm/stream/${encodeURIComponent(item.videoId)}?token=${token}`;
  }

  function playQueueIndex(idx) {
    if (idx < 0 || idx >= state.queue.length) return;
    state.queueIndex = idx;
    const item = state.queue[idx];
    $("player-bar").classList.remove("hidden");
    $("player-title").textContent = item.title;
    $("player-artist").textContent = item.artist;
    $("player-quality-badge").textContent = item.source === "local" ? `${state.quality.toUpperCase()} · ${item.qualityLabel}` : "YTM";
    $("player-cover").src = item.cover || "";
    $("player-cover").style.visibility = item.cover ? "visible" : "hidden";

    audioEl.src = buildStreamUrl(item);
    audioEl.volume = Number($("player-volume").value);
    audioEl.play().catch((e) => toast(`Playback error: ${e.message}`, "error"));

    // Record history
    api("/api/me/history", {
      method: "POST",
      body: JSON.stringify({
        source_type: item.source,
        track_id: item.source === "local" ? item.id : null,
        ytm_video_id: item.source === "ytm" ? item.videoId : null,
        title: item.title,
        artist: item.artist,
        duration: item.duration || null,
        cover_url: item.cover || null,
      }),
    }).catch(() => {});
  }

  function closePlayer() {
    audioEl.pause();
    audioEl.removeAttribute("src");
    audioEl.load();
    state.queue = [];
    state.queueIndex = -1;
    $("player-seek-bar").value = "0";
    $("player-elapsed").textContent = "0:00";
    $("player-duration").textContent = "0:00";
    $("player-title").textContent = "Nothing playing";
    $("player-artist").textContent = "Select a track";
    $("player-bar").classList.add("hidden");
  }

  function updatePlayIcon() {
    $("play-icon").innerHTML = audioEl.paused
      ? '<polygon points="6 4 20 12 6 20 6 4"/>'
      : '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>';
  }

  audioEl.addEventListener("play", updatePlayIcon);
  audioEl.addEventListener("pause", updatePlayIcon);
  audioEl.addEventListener("ended", () => {
    if (state.queueIndex + 1 < state.queue.length) playQueueIndex(state.queueIndex + 1);
  });
  audioEl.addEventListener("timeupdate", () => {
    const dur = audioEl.duration || state.queue[state.queueIndex]?.duration || 0;
    $("player-elapsed").textContent = formatDuration(audioEl.currentTime);
    $("player-duration").textContent = formatDuration(dur);
    if (dur > 0) {
      $("player-seek-bar").value = String((audioEl.currentTime / dur) * 100);
    }
  });

  // ---------------------------------------------------------------------------
  // YouTube Music Tab
  // ---------------------------------------------------------------------------
  function renderJobRow(j) {
    const badgeCls =
      j.status === "completed"
        ? "badge-success"
        : j.status === "failed"
          ? "badge-danger"
          : "badge-warning";
    return `
      <div class="item-row">
        <div class="item-left">
          <div style="min-width:0">
            <div class="item-title">${escapeHtml(j.title || j.video_id)}</div>
            <div class="item-sub">${escapeHtml(j.artist || "YouTube Music")} ${j.error ? `· ${escapeHtml(j.error)}` : ""}</div>
          </div>
        </div>
        <span class="badge ${badgeCls}">${escapeHtml(j.status)}</span>
      </div>`;
  }

  async function loadYTM() {
    await Promise.all([loadJobs(), loadYTMAuthStatus()]);
  }

  async function loadJobs() {
    const jobs = await api("/api/ytm/jobs");
    $("ytm-jobs-list").innerHTML = jobs.length
      ? jobs.map(renderJobRow).join("")
      : `<div class="empty-state">No download jobs queued.</div>`;

    const hasActive = jobs.some((j) => ["queued", "downloading", "processing"].includes(j.status));
    if (hasActive && !state.jobsTimer) {
      state.jobsTimer = setInterval(() => {
        if (state.activeTab === "ytm") loadJobs().catch(() => {});
      }, 3000);
    } else if (!hasActive && state.jobsTimer) {
      clearInterval(state.jobsTimer);
      state.jobsTimer = null;
    }
  }

  async function loadYTMAuthStatus() {
    const st = await api("/api/user/ytm-auth");
    const badge = $("ytm-auth-badge");
    if (st.connected) {
      badge.textContent = st.account_label ? `Connected (${st.account_label})` : "Connected";
      badge.className = "badge badge-success";
      $("ytm-disconnect-btn").classList.remove("hidden");
      $("ytm-mirrors-wrap").classList.remove("hidden");
      const mirrors = await api("/api/ytm/mirrors");
      $("ytm-mirrors-list").innerHTML = mirrors.length
        ? mirrors
            .map(
              (m) => `
              <div class="item-row">
                <div>
                  <div class="item-title">${escapeHtml(m.title)}</div>
                  <div class="item-sub">ID: ${escapeHtml(m.ytm_playlist_id)} · Auto-mirror: ${m.auto_mirror ? "On" : "Off"}</div>
                </div>
              </div>`
            )
            .join("")
        : `<div class="muted small">No mirrored playlists configured.</div>`;
    } else {
      badge.textContent = "Disconnected";
      badge.className = "badge";
      $("ytm-disconnect-btn").classList.add("hidden");
      $("ytm-mirrors-wrap").classList.add("hidden");
    }
  }

  // ---------------------------------------------------------------------------
  // Playlists & Activity
  // ---------------------------------------------------------------------------
  async function loadPlaylistsAndActivity() {
    const [playlists, favs, history] = await Promise.all([
      api("/api/me/playlists"),
      api("/api/me/favorites"),
      api("/api/me/history?limit=25"),
    ]);

    $("playlists-list").innerHTML = playlists.length
      ? playlists
          .map(
            (p) => `
            <div class="item-row">
              <div class="item-left">
                <div style="min-width:0">
                  <div class="item-title">${escapeHtml(p.name)}</div>
                  <div class="item-sub">${p.item_count} tracks · ${p.is_public ? "Public" : "Private"}</div>
                </div>
              </div>
              <div class="item-actions">
                <button class="btn btn-ghost btn-xs" data-open-pl="${escapeHtml(p.id)}">Open</button>
                <button class="btn btn-danger btn-xs" data-del-pl="${escapeHtml(p.id)}">Delete</button>
              </div>
            </div>`
          )
          .join("")
      : `<div class="empty-state">No playlists yet. Create one above!</div>`;

    $("playlists-list").querySelectorAll("[data-open-pl]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const detail = await api(`/api/me/playlists/${btn.dataset.openPl}`);
        const el = $("playlist-detail");
        el.classList.remove("hidden");
        el.innerHTML = `
          <div class="sub-heading">${escapeHtml(detail.name)} (${detail.items.length} items)</div>
          <div class="list-stack">
            ${
              detail.items.length
                ? detail.items
                    .map(
                      (i) => `
                      <div class="item-row">
                        <div class="item-left">
                          <div style="min-width:0">
                            <div class="item-title">${escapeHtml(i.title)}</div>
                            <div class="item-sub">${escapeHtml(i.artist)} · <span class="badge">${escapeHtml(i.source_type)}</span></div>
                          </div>
                        </div>
                      </div>`
                    )
                    .join("")
                : `<div class="muted small">Playlist is empty.</div>`
            }
          </div>`;
      });
    });

    $("playlists-list").querySelectorAll("[data-del-pl]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await api(`/api/me/playlists/${btn.dataset.delPl}`, { method: "DELETE" });
        $("playlist-detail").classList.add("hidden");
        toast("Playlist deleted", "success");
        loadPlaylistsAndActivity();
      });
    });

    $("favorites-count").textContent = String(favs.length);
    $("favorites-list").innerHTML = favs.length
      ? favs
          .map(
            (f) => `
            <div class="item-row">
              <div class="item-left">
                <div style="min-width:0">
                  <div class="item-title">${escapeHtml(f.title)}</div>
                  <div class="item-sub">${escapeHtml(f.artist)} · ${escapeHtml(f.source_type)}</div>
                </div>
              </div>
            </div>`
          )
          .join("")
      : `<div class="empty-state">No favorites yet.</div>`;

    $("history-count").textContent = String(history.length);
    $("history-list").innerHTML = history.length
      ? history
          .map(
            (h) => `
            <div class="item-row">
              <div class="item-left">
                <div style="min-width:0">
                  <div class="item-title">${escapeHtml(h.title)}</div>
                  <div class="item-sub">${escapeHtml(h.artist)} · ${escapeHtml(formatDate(h.played_at))}</div>
                </div>
              </div>
            </div>`
          )
          .join("")
      : `<div class="empty-state">No play history recorded yet.</div>`;
  }

  // ---------------------------------------------------------------------------
  // Jam Rooms
  // ---------------------------------------------------------------------------
  function renderCreatedJamRooms() {
    $("jam-created-list").innerHTML = state.createdJamRooms.length
      ? state.createdJamRooms
          .map(
            (r) => `
            <div class="item-row">
              <div>
                <div class="item-title">${escapeHtml(r.name)} <span class="badge badge-accent">${escapeHtml(r.room_code)}</span></div>
                <div class="item-sub">Host: ${escapeHtml(r.host_username)}</div>
              </div>
              <button class="btn btn-secondary btn-xs" onclick="window.__kuroJoinJam('${escapeHtml(r.room_code)}')">Connect</button>
            </div>`
          )
          .join("")
      : `<div class="empty-state">Create a room or enter an existing room code to connect via WebSocket.</div>`;
  }

  function connectJamWs(code) {
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) return;
    if (state.jamWs) state.jamWs.close();

    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/ws/jam/${encodeURIComponent(cleanCode)}?token=${encodeURIComponent(state.accessToken || "")}`);
    state.jamWs = ws;
    state.jamRoomCode = cleanCode;

    $("jam-ws-badge").textContent = `Connecting (${cleanCode})...`;
    $("jam-ws-badge").className = "badge badge-warning";

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        $("jam-ws-badge").textContent = `Live · ${msg.room_code}`;
        $("jam-ws-badge").className = "badge badge-success";
        $("jam-live-panel").innerHTML = `
          <div class="kv-list">
            <div class="kv-row"><span class="kv-key">Room</span><span class="kv-val">${escapeHtml(msg.name)} (${escapeHtml(msg.room_code)})</span></div>
            <div class="kv-row"><span class="kv-key">Host</span><span class="kv-val">${escapeHtml(msg.host_username)}</span></div>
            <div class="kv-row"><span class="kv-key">Participants</span><span class="kv-val">${msg.participant_count}</span></div>
            <div class="kv-row"><span class="kv-key">Playback</span><span class="kv-val">${msg.is_playing ? "Playing" : "Paused"} @ ${formatDuration(msg.position_sec)}</span></div>
            <div class="kv-row"><span class="kv-key">Current Track</span><span class="kv-val">${escapeHtml(msg.current_track?.title || "None")}</span></div>
          </div>`;
      } catch {
        // ignore
      }
    };

    ws.onclose = (evt) => {
      $("jam-ws-badge").textContent = evt.code === 4404 ? "Room Not Found" : "Disconnected";
      $("jam-ws-badge").className = "badge badge-danger";
    };
  }

  window.__kuroJoinJam = (code) => {
    switchTab("jam");
    $("jam-code-input").value = code;
    connectJamWs(code);
  };

  // ---------------------------------------------------------------------------
  // Admin Tab
  // ---------------------------------------------------------------------------
  async function loadAdminTab() {
    const [invites, overview] = await Promise.all([
      api("/auth/invites"),
      api("/api/admin/overview"),
    ]);

    $("invites-list").innerHTML = invites.length
      ? invites
          .map((inv) => {
            const used = Boolean(inv.used_by);
            const expired = inv.expires_at && new Date(inv.expires_at) < new Date();
            const badge = used
              ? '<span class="badge">Used</span>'
              : expired
                ? '<span class="badge badge-danger">Expired</span>'
                : '<span class="badge badge-success">Available</span>';
            return `
              <div class="item-row">
                <div>
                  <div class="item-title"><code>${escapeHtml(inv.code)}</code></div>
                  <div class="item-sub">Expires: ${escapeHtml(formatDate(inv.expires_at))}</div>
                </div>
                <div class="item-actions">
                  ${badge}
                  <button class="btn btn-ghost btn-xs" data-copy="${escapeHtml(inv.code)}">Copy</button>
                </div>
              </div>`;
          })
          .join("")
      : `<div class="empty-state">No invite codes generated yet.</div>`;

    $("invites-list").querySelectorAll("[data-copy]").forEach((btn) => {
      btn.addEventListener("click", () => {
        navigator.clipboard?.writeText(btn.dataset.copy);
        toast(`Copied ${btn.dataset.copy}`, "success");
      });
    });

    $("users-count").textContent = String(overview.users.length);
    $("users-list").innerHTML = overview.users
      .map(
        (u) => `
        <div class="item-row">
          <div>
            <div class="item-title">${escapeHtml(u.username)}</div>
            <div class="item-sub">Joined ${escapeHtml(formatDate(u.created_at))}</div>
          </div>
          <span class="badge ${u.role === "admin" ? "badge-accent" : ""}">${escapeHtml(u.role)}</span>
        </div>`
      )
      .join("");
  }

  // ---------------------------------------------------------------------------
  // Logs Tab
  // ---------------------------------------------------------------------------
  function formatLogTime(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  async function loadLogs() {
    const level = $("logs-level").value;
    const q = $("logs-search").value.trim();
    const params = new URLSearchParams({ limit: "300" });
    if (level) params.set("level", level);
    if (q) params.set("q", q);

    const data = await api(`/api/admin/logs?${params.toString()}`);
    const viewer = $("logs-viewer");
    $("logs-count-badge").textContent = `${data.logs.length} shown (${data.buffer_size} buffered)`;

    if (!data.logs.length) {
      viewer.innerHTML = `<div class="empty-state">No log entries match the current filter.</div>`;
      return;
    }

    viewer.innerHTML = data.logs
      .map(
        (entry) => `
        <div class="log-line">
          <span class="log-ts">${escapeHtml(formatLogTime(entry.timestamp))}</span>
          <span class="log-lvl log-lvl-${escapeHtml(entry.level)}">${escapeHtml(entry.level)}</span>
          <span class="log-logger" title="${escapeHtml(entry.logger)}">${escapeHtml(entry.logger)}</span>
          <span class="log-msg">${escapeHtml(entry.message)}</span>
        </div>`
      )
      .join("");

    if ($("logs-autoscroll").checked) {
      viewer.scrollTop = viewer.scrollHeight;
    }
  }

  function syncLogsPolling() {
    if (state.logsTimer) {
      clearInterval(state.logsTimer);
      state.logsTimer = null;
    }
    if (state.activeTab === "logs" && $("logs-autorefresh").checked) {
      state.logsTimer = setInterval(() => {
        if (state.activeTab === "logs") loadLogs().catch(() => {});
      }, 2000);
    }
  }

  async function loadLogsTab() {
    await loadLogs();
    syncLogsPolling();
  }

  // ---------------------------------------------------------------------------
  // Server URL Hub & Advanced Analytics Tab
  // ---------------------------------------------------------------------------
  async function copyText(val, label = "Copied") {
    try {
      await navigator.clipboard.writeText(val);
      toast(`${label}: ${val}`, "success");
    } catch {
      toast("Clipboard copy unavailable", "error");
    }
  }

  function renderServerUrlTiles(container, urls) {
    if (!container) return;
    const u = urls || {};
    const tiles = [
      {
        title: "Permanent Discovery Worker",
        badge: u.discovery_url ? "Edge Router" : "Not Set",
        badgeCls: u.discovery_url ? "badge-accent" : "",
        value: u.discovery_url || "Set CF_DISCOVERY_URL in .env",
        copy: u.discovery_url || "",
      },
      {
        title: "Live Quick Tunnel URL",
        badge: u.active_url ? "Active" : "Offline",
        badgeCls: u.active_url ? "badge-success" : "badge-danger",
        value: u.active_url || "Waiting for cloudflared tunnel...",
        copy: u.active_url || "",
      },
      {
        title: "Local / LAN Endpoints",
        badge: `${(u.local_urls || []).length} hosts`,
        badgeCls: "",
        value: (u.local_urls || []).join("  ·  ") || window.location.origin,
        copy: (u.local_urls && u.local_urls[u.local_urls.length - 1]) || window.location.origin,
      },
    ];
    if (u.public_url) {
      tiles.splice(1, 0, {
        title: "Public Custom Domain",
        badge: "Static",
        badgeCls: "badge-success",
        value: u.public_url,
        copy: u.public_url,
      });
    }

    container.innerHTML = tiles
      .map(
        (t) => `
      <div class="url-tile">
        <div class="url-tile-head">
          <span>${escapeHtml(t.title)}</span>
          <span class="badge ${t.badgeCls}">${escapeHtml(t.badge)}</span>
        </div>
        <div class="url-tile-value">${escapeHtml(t.value)}</div>
        <div class="url-tile-actions">
          ${t.copy ? `<button type="button" class="btn btn-secondary btn-xs" data-copy-url="${escapeHtml(t.copy)}">Copy</button>` : ""}
          ${t.copy && t.copy.startsWith("http") ? `<a class="btn btn-ghost btn-xs" href="${escapeHtml(t.copy)}" target="_blank" rel="noopener">Open</a>` : ""}
        </div>
      </div>`
      )
      .join("");

    container.querySelectorAll("[data-copy-url]").forEach((btn) => {
      btn.addEventListener("click", () => copyText(btn.dataset.copyUrl, "URL copied"));
    });
  }

  async function triggerServerUrlWebhook() {
    try {
      const res = await api("/api/admin/server-url/notify", { method: "POST" });
      const active = res.urls?.active_url || res.urls?.discovery_url || window.location.origin;
      if (res.sent) {
        toast(`Server URL webhook pushed (${active})`, "success");
      } else {
        await copyText(active, "Webhook unset — Server URL copied");
        if (res.reason || res.error) toast(res.reason || res.error, "info");
      }
    } catch (err) {
      toast(err.message || "Failed to send server URL", "error");
    }
  }

  function renderBars(container, items, totalHint = 0, barClass = "") {
    if (!container) return;
    if (!items || !items.length) {
      container.innerHTML = `<div class="empty-state">No telemetry recorded in this window yet.</div>`;
      return;
    }
    const maxVal = totalHint || Math.max(1, ...items.map((i) => Number(i.count ?? i.value ?? 0)));
    container.innerHTML = items
      .map((item) => {
        const label = item.key ?? item.label ?? "Unknown";
        const val = Number(item.count ?? item.value ?? 0);
        const pct = Math.max(2, Math.min(100, Math.round((val / maxVal) * 100)));
        const rightText = item.text ?? String(val);
        return `
          <div class="bar-row">
            <div class="bar-label" title="${escapeHtml(label)}">${escapeHtml(label)}</div>
            <div class="bar-track"><div class="bar-fill ${barClass}" style="width:${pct}%"></div></div>
            <div class="bar-val">${escapeHtml(rightText)}</div>
          </div>`;
      })
      .join("");
  }

  function renderChips(title, items) {
    if (!items || !items.length) {
      return `<div><div class="sub-heading">${escapeHtml(title)}</div><div class="muted small">None active</div></div>`;
    }
    return `
      <div>
        <div class="sub-heading">${escapeHtml(title)}</div>
        <div class="chip-grid">
          ${items.map((i) => `<span class="metric-chip">${escapeHtml(i.key)} <strong>${escapeHtml(i.count)}</strong></span>`).join("")}
        </div>
      </div>`;
  }

  function renderTimeseriesSvg(series) {
    if (!series || !series.length) {
      return `<div class="empty-state">No time-series buckets yet.</div>`;
    }
    const w = 640;
    const h = 195;
    const padL = 28;
    const padR = 14;
    const padT = 16;
    const padB = 28;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const maxPlays = Math.max(1, ...series.map((s) => s.plays || 0));
    const maxUsers = Math.max(1, ...series.map((s) => s.active_devices || 0));
    const barSlot = plotW / series.length;
    const barW = Math.max(4, Math.min(26, barSlot * 0.58));

    const bars = series
      .map((s, idx) => {
        const bh = ((s.plays || 0) / maxPlays) * plotH;
        const x = padL + idx * barSlot + (barSlot - barW) / 2;
        const y = padT + plotH - bh;
        const showLabel = series.length <= 10 || idx % Math.ceil(series.length / 8) === 0 || idx === series.length - 1;
        return `
          <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, bh).toFixed(1)}" rx="3" fill="url(#kuroBarGrad)">
            <title>${escapeHtml(s.label)} · ${s.plays} plays · ${s.active_devices} users · ${s.listening_min}m · ${s.errors} err</title>
          </rect>
          ${showLabel ? `<text x="${(x + barW / 2).toFixed(1)}" y="${h - 8}" text-anchor="middle" fill="#71717a" font-size="10">${escapeHtml(s.label)}</text>` : ""}`;
      })
      .join("");

    const pts = series
      .map((s, idx) => {
        const cx = padL + idx * barSlot + barSlot / 2;
        const cy = padT + plotH - ((s.active_devices || 0) / maxUsers) * (plotH * 0.9);
        return `${cx.toFixed(1)},${cy.toFixed(1)}`;
      })
      .join(" ");

    const dots = series
      .map((s, idx) => {
        const cx = padL + idx * barSlot + barSlot / 2;
        const cy = padT + plotH - ((s.active_devices || 0) / maxUsers) * (plotH * 0.9);
        return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="2.8" fill="#38bdf8"><title>${escapeHtml(s.label)}: ${s.active_devices} active users</title></circle>`;
      })
      .join("");

    const totalPlays = series.reduce((a, b) => a + (b.plays || 0), 0);
    const totalMin = series.reduce((a, b) => a + (b.listening_min || 0), 0);
    const totalErr = series.reduce((a, b) => a + (b.errors || 0), 0);

    return `
      <svg class="chart-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
        <defs>
          <linearGradient id="kuroBarGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#8b5cf6" stop-opacity="0.9" />
            <stop offset="100%" stop-color="#8b5cf6" stop-opacity="0.22" />
          </linearGradient>
        </defs>
        <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.08)" />
        <line x1="${padL}" y1="${padT + plotH / 2}" x2="${w - padR}" y2="${padT + plotH / 2}" stroke="rgba(255,255,255,0.04)" stroke-dasharray="3 3" />
        ${bars}
        <polyline fill="none" stroke="#38bdf8" stroke-width="2" points="${pts}" />
        ${dots}
      </svg>
      <div class="chip-grid mt-sm">
        <span class="metric-chip">Bars: Plays <strong>${totalPlays}</strong></span>
        <span class="metric-chip">Line: Active Users <strong>${Math.max(...series.map((s) => s.active_devices || 0))} peak</strong></span>
        <span class="metric-chip">Listening <strong>${totalMin.toFixed(1)} min</strong></span>
        <span class="metric-chip">Errors <strong>${totalErr}</strong></span>
      </div>`;
  }

  function cohortCellStyle(pct) {
    const alpha = Math.max(0.06, Math.min(0.65, (pct / 100) * 0.65));
    return `background: rgba(139, 92, 246, ${alpha.toFixed(2)}); color: ${pct >= 35 ? "#fff" : "#d4d4d8"};`;
  }

  async function loadAnalytics(syncEdge = false) {
    const data = await api(
      `/api/admin/analytics?window=${encodeURIComponent(state.analyticsWindow)}&sync=${syncEdge ? "true" : "false"}`
    );

    const ws = data.worker_status || {};
    const badge = $("analytics-worker-badge");
    const banner = $("analytics-worker-banner");
    if (!ws.configured) {
      badge.className = "badge";
      badge.textContent = "Worker Not Configured";
      banner.classList.remove("hidden");
      banner.innerHTML = `<strong>Cloudflare Worker Telemetry Offline</strong><span>Set <code>CF_DISCOVERY_URL</code> and <code>CF_DISCOVERY_SECRET</code> in <code>.env</code> and deploy <code>cloudflare/worker.js</code> to receive edge KV heartbeats.</span>`;
    } else if (ws.telemetry_ready === false) {
      badge.className = "badge badge-danger";
      badge.textContent = "Worker Update Required";
      banner.classList.remove("hidden");
      banner.innerHTML = `<strong>Worker Needs Update</strong><span>${escapeHtml(ws.last_error || "Deploy the updated cloudflare/worker.js (with /_telemetry/snapshot & KURO_KV) to unlock live mobile analytics.")}</span>`;
    } else {
      badge.className = "badge badge-success";
      badge.textContent = `Edge KV Live · ${ws.online_kv_count || 0} active`;
      banner.classList.add("hidden");
    }

    $("analytics-sync-ts").textContent = ws.last_synced_at
      ? `Synced ${formatDate(ws.last_synced_at)}`
      : "Local telemetry active";

    renderServerUrlTiles($("analytics-urls-grid"), data.server_urls);

    const hist = data.server_urls?.history || [];
    $("analytics-tunnel-history").innerHTML = hist.length
      ? `<div class="sub-heading">Recent Quick Tunnel URL Rotations</div>
         <div class="chip-grid">${hist
           .slice(0, 6)
           .map(
             (h) =>
               `<span class="metric-chip">${escapeHtml(h.tunnel_url.replace("https://", ""))} <strong>${escapeHtml(formatDate(h.recorded_at))}</strong></span>`
           )
           .join("")}</div>`
      : "";

    const p = data.presence || {};
    const g = data.growth || {};
    const f = data.features || {};
    const lat = data.latency || {};
    const fun = data.funnel || {};
    const dl = data.downloads || {};

    $("analytics-kpis").innerHTML = [
      {
        label: "Live Online Now",
        value: `<span class="pulse-dot"></span>${p.online_now || 0}`,
        sub: `${p.playing_now || 0} playing · ${p.idle_now || 0} idle`,
      },
      {
        label: "DAU / WAU / MAU",
        value: `${g.dau || 0} / ${g.wau || 0} / ${g.mau || 0}`,
        sub: `Stickiness ${g.stickiness_pct || 0}% · ${g.new_today || 0} new today`,
      },
      {
        label: "Listening Hours",
        value: `${f.total_listening_hours || 0}h`,
        sub: `${fun.play_starts || 0} starts · ${fun.engagement_pct || 0}% engaged >=30s`,
      },
      {
        label: "Resolve Latency",
        value: `${lat.p50_ms || 0} ms`,
        sub: `p95 ${lat.p95_ms || 0}ms · p99 ${lat.p99_ms || 0}ms · ${fun.resolve_success_pct || 0}% ok`,
      },
      {
        label: "YTM Auth & Premium",
        value: `${g.ytm_signed_in_pct || 0}%`,
        sub: `${g.ytm_premium_pct || 0}% Premium (256kbps) · ${g.total_devices || 0} devices`,
      },
      {
        label: "Offline & Cache Hits",
        value: `${dl.total_mb || 0} MB`,
        sub: `Avg ${dl.avg_mbps || 0} MB/s (p95 ${dl.p95_mbps || 0}) · ${dl.cache_hit_pct || 0}% cache hit`,
      },
    ]
      .map(
        (k) => `
      <div class="glass-card stat-card">
        <div class="stat-label">${escapeHtml(k.label)}</div>
        <div class="stat-value">${k.value}</div>
        <div class="stat-sub">${escapeHtml(k.sub)}</div>
      </div>`
      )
      .join("");

    $("analytics-timeseries").innerHTML = renderTimeseriesSvg(data.timeseries || []);

    $("analytics-live-pill").textContent = `${p.online_now || 0} Online`;
    $("analytics-live-devices").innerHTML = (p.devices || []).length
      ? p.devices
          .map(
            (d) => `
        <div class="item-row">
          <div class="item-left">
            <div>
              <div class="item-title">
                <span class="badge ${d.is_playing ? "badge-success" : ""}">${d.is_playing ? "PLAYING" : "IDLE"}</span>
                <code>#${escapeHtml(d.id)}</code>
                <span>${escapeHtml(d.country)} · ${escapeHtml(d.colo)}</span>
              </div>
              <div class="item-sub">
                ${escapeHtml(d.variant)} · ${escapeHtml(d.platform)} v${escapeHtml(d.app_version)} · ${escapeHtml(d.screen)} · ${escapeHtml(d.net_type)}
                ${d.bitrate_kbps ? ` · ${d.bitrate_kbps}k ${escapeHtml(d.codec)}` : ""}
                ${d.client_used ? ` · ${escapeHtml(d.client_used)}` : ""}
                ${d.ytm_premium ? " · Premium" : d.ytm_signed_in ? " · YTM Auth" : ""}
              </div>
            </div>
          </div>
          <span class="muted small">${d.age_sec}s ago</span>
        </div>`
          )
          .join("")
      : `<div class="empty-state">No devices sending KV heartbeats in the last 4 minutes.</div>`;

    $("analytics-geo").innerHTML = [
      renderChips("Active Countries (Live)", p.countries?.length ? p.countries : g.geo_countries),
      renderChips("Cloudflare Edge PoPs (Colos)", p.colos),
      renderChips("Active Screens & Networks", [...(p.screens || []), ...(p.networks || [])]),
      renderChips("Variants & Platforms", [...(p.variants || []), ...(p.platforms || [])]),
    ].join("");

    const funnelSteps = [
      { key: "Searches", count: fun.searches || 0 },
      { key: "Play Attempts", count: fun.play_attempts || 0 },
      { key: "Stream Resolves OK", count: fun.stream_resolves || 0 },
      { key: "Playback Started", count: fun.play_starts || 0 },
      { key: "Engaged (>=30s)", count: fun.engaged_plays || 0 },
      { key: "Completed / Saved", count: fun.completes_or_downloads || 0 },
    ];
    $("analytics-funnel-meta").textContent = `${fun.resolve_success_pct || 0}% resolve · ${fun.engagement_pct || 0}% engage`;
    renderBars($("analytics-funnel"), funnelSteps, Math.max(1, ...funnelSteps.map((x) => x.count)), "ok");

    $("analytics-lat-pills").textContent = `${lat.samples_count || 0} resolves · avg ${lat.avg_ms || 0}ms`;
    const b = lat.buckets || {};
    renderBars($("analytics-latency-buckets"), [
      { key: "< 250 ms (Instant)", count: b.lt_250 || 0 },
      { key: "250 - 600 ms (Fast)", count: b["250_600"] || 0 },
      { key: "600 - 1200 ms (Normal)", count: b["600_1200"] || 0 },
      { key: "1.2 - 2.5 s (Slow)", count: b["1200_2500"] || 0 },
      { key: ">= 2.5 s (Degraded)", count: b.gte_2500 || 0 },
    ]);

    $("analytics-clients").innerHTML = (data.clients || []).length
      ? data.clients
          .map(
            (c) => `
        <div class="item-row">
          <div class="item-left">
            <div>
              <div class="item-title">${escapeHtml(c.client)} <span class="badge ${c.success_pct >= 90 ? "badge-success" : c.success_pct >= 70 ? "" : "badge-danger"}">${c.success_pct}% OK</span></div>
              <div class="item-sub">${c.attempts} attempts · ${c.cache_hits} cache hits · avg ${c.avg_ms}ms · p95 ${c.p95_ms}ms</div>
            </div>
          </div>
          <span class="muted small">${c.fail} fail</span>
        </div>`
          )
          .join("")
      : `<div class="empty-state">No stream engine samples yet.</div>`;

    $("analytics-dl-badge").textContent = `${dl.total_ok || 0} OK · ${dl.total_fail || 0} fail`;
    const aq = data.audio_quality || {};
    $("analytics-quality-dl").innerHTML = `
      <div><div class="sub-heading">Audio Bitrate Tiers</div><div id="aq-bitrates" class="stack-sm"></div></div>
      <div><div class="sub-heading">Codecs &amp; Download Engines</div><div class="chip-grid">${[...(aq.codecs || []), ...(dl.engines || [])].map((x) => `<span class="metric-chip">${escapeHtml(x.key)} <strong>${x.count}</strong></span>`).join("") || '<span class="muted small">No samples yet</span>'}</div></div>`;
    renderBars($("aq-bitrates"), aq.bitrates || []);

    const cohorts = data.cohorts || [];
    const cohortHtml = cohorts.length
      ? `<table class="cohort-table">
          <thead><tr><th>Cohort Day</th><th>Users</th><th>D0</th><th>D1</th><th>D2</th><th>D3</th><th>D7</th></tr></thead>
          <tbody>
            ${cohorts
              .map(
                (c) => `
              <tr>
                <td>${escapeHtml(c.day)}</td>
                <td>${c.size}</td>
                <td><span class="cohort-cell" style="${cohortCellStyle(c.d0)}">${c.d0}%</span></td>
                <td><span class="cohort-cell" style="${cohortCellStyle(c.d1)}">${c.d1}%</span></td>
                <td><span class="cohort-cell" style="${cohortCellStyle(c.d2)}">${c.d2}%</span></td>
                <td><span class="cohort-cell" style="${cohortCellStyle(c.d3)}">${c.d3}%</span></td>
                <td><span class="cohort-cell" style="${cohortCellStyle(c.d7)}">${c.d7}%</span></td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>`
      : `<div class="empty-state">Cohort retention builds automatically across UTC days.</div>`;

    $("analytics-cohorts-features").innerHTML = `
      ${cohortHtml}
      <div class="chip-grid">
        <span class="metric-chip">SponsorBlock Skips <strong>${f.sponsor_skips || 0} (${f.sponsor_min_saved || 0}m)</strong></span>
        <span class="metric-chip">Auto-Radio <strong>${f.auto_radio_triggers || 0}</strong></span>
        <span class="metric-chip">Lyrics Opens <strong>${f.lyrics_opens || 0}</strong></span>
        <span class="metric-chip">Share Cards <strong>${f.share_cards || 0}</strong></span>
        <span class="metric-chip">Spotify Imports <strong>${f.spotify_imports || 0}</strong></span>
        <span class="metric-chip">EQ Adoption <strong>${f.eq_adoption_pct || 0}%</strong></span>
      </div>
      ${renderChips("UI Themes", f.themes)}`;

    const tc = data.top_content || {};
    const topTracks = (tc.edge_top_tracks?.length ? tc.edge_top_tracks : tc.local_top_tracks) || [];
    $("analytics-top-content").innerHTML = `
      <div>
        <div class="sub-heading">${tc.edge_top_tracks?.length ? "Top Played Tracks (Edge)" : "Top Played Tracks (Local Server)"}</div>
        <div class="list-stack">${topTracks.length ? topTracks.slice(0, 6).map((t) => `<div class="kv-row"><span class="kv-key">${escapeHtml(t.title)} — ${escapeHtml(t.artist)}</span><span class="kv-val">${t.plays} plays</span></div>`).join("") : '<div class="muted small">No plays recorded yet.</div>'}</div>
      </div>
      ${renderChips("Top Artists", (tc.edge_top_artists || []).map((a) => ({ key: a.artist, count: a.plays })))}
      ${renderChips("Top Search Queries", (tc.top_queries || []).map((q) => ({ key: q.query, count: q.count })))}`;

    const srv = data.server_telemetry || {};
    const diag = data.diagnostics || {};
    $("analytics-srv-badge").textContent = `${srv.requests_per_min || 0} req/m · p95 ${srv.p95_ms || 0}ms`;
    const errRows = (diag.recent_errors || [])
      .slice(0, 6)
      .map(
        (e) =>
          `<div class="kv-row"><span class="kv-key">[${escapeHtml(e.event_type)}] ${escapeHtml(e.client || e.platform)} · ${escapeHtml(e.error || e.title || "Error")}</span><span class="kv-val">${escapeHtml(formatDate(e.ts))}</span></div>`
      )
      .join("");
    $("analytics-diagnostics").innerHTML = `
      <div class="chip-grid">
        <span class="metric-chip">HTTP Reqs <strong>${srv.total_requests || 0}</strong></span>
        <span class="metric-chip">API p50/p95/p99 <strong>${srv.p50_ms || 0}/${srv.p95_ms || 0}/${srv.p99_ms || 0}ms</strong></span>
        <span class="metric-chip">5xx Rate <strong>${srv.error_rate_pct || 0}%</strong></span>
        <span class="metric-chip">Served <strong>${formatBytes(srv.bytes_served || 0)}</strong></span>
        <span class="metric-chip">YTM Cache <strong>${srv.ytm_cache?.entries || 0}/${srv.ytm_cache?.max_size || 0}</strong></span>
        <span class="metric-chip">Resolve Fail <strong>${diag.resolve_fail_rate_pct || 0}%</strong></span>
      </div>
      <div>
        <div class="sub-heading">Recent Client / Resolve Errors</div>
        <div class="list-stack">${errRows || '<div class="muted small">Zero errors recorded in this window.</div>'}</div>
      </div>`;
  }

  function syncAnalyticsPolling() {
    if (state.analyticsTimer) {
      clearInterval(state.analyticsTimer);
      state.analyticsTimer = null;
    }
    if (state.activeTab === "analytics" && $("analytics-autorefresh").checked) {
      state.analyticsTimer = setInterval(() => {
        if (state.activeTab === "analytics") loadAnalytics(false).catch(() => {});
      }, 15000);
    }
  }

  async function loadAnalyticsTab() {
    await loadAnalytics(false);
    syncAnalyticsPolling();
  }

  function openModal(title, text) {
    $("modal-title").textContent = title;
    $("modal-body").textContent = text;
    $("modal-overlay").classList.remove("hidden");
  }

  // ---------------------------------------------------------------------------
  // Event Wiring
  // ---------------------------------------------------------------------------
  document.querySelectorAll("[data-auth-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setAuthMode(btn.dataset.authMode, state.health?.setup_required));
  });

  $("auth-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("auth-error").classList.add("hidden");
    const username = $("auth-username").value.trim();
    const password = $("auth-password").value;
    const inviteCode = $("auth-invite").value.trim();

    try {
      const endpoint = state.authMode === "register" ? "/auth/register" : "/auth/login";
      const payload =
        state.authMode === "register"
          ? { username, password, ...(inviteCode ? { invite_code: inviteCode } : {}) }
          : { username, password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.detail || "Authentication failed");
      saveSession(body);
      toast(`Welcome, ${body.user.username}!`, "success");
      await renderAuthState();
    } catch (err) {
      $("auth-error").textContent = err.message;
      $("auth-error").classList.remove("hidden");
    }
  });

  $("logout-btn").addEventListener("click", async () => {
    if (state.refreshToken) {
      fetch("/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: state.refreshToken }),
      }).catch(() => {});
    }
    clearSession();
    await renderAuthState();
  });

  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll("[data-goto]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.goto));
  });

  $("refresh-btn").addEventListener("click", () => refreshActiveTab());

  $("scan-btn").addEventListener("click", async () => {
    const btn = $("scan-btn");
    btn.disabled = true;
    try {
      const res = await api("/api/library/scan", { method: "POST" });
      toast(`Scan complete: ${res.added || 0} added, ${res.updated || 0} updated, ${res.removed || 0} removed`, "success");
      await refreshActiveTab();
    } catch (err) {
      toast(err.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  document.querySelectorAll("[data-lib-view]").forEach((btn) => {
    btn.addEventListener("click", () => setLibView(btn.dataset.libView));
  });

  let searchDebounce = null;
  $("lib-search").addEventListener("input", () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      if (state.libView !== "tracks") setLibView("tracks");
      else loadLibrary();
    }, 250);
  });
  $("lib-sort").addEventListener("change", () => loadLibrary());
  $("lib-filter-clear").addEventListener("click", () => {
    state.libFilter = { artist: null, album: null };
    loadLibrary();
  });

  // Player controls
  $("player-play").addEventListener("click", () => {
    if (audioEl.paused) audioEl.play();
    else audioEl.pause();
  });
  $("player-prev").addEventListener("click", () => playQueueIndex(state.queueIndex - 1));
  $("player-next").addEventListener("click", () => playQueueIndex(state.queueIndex + 1));
  $("player-seek-bar").addEventListener("input", (e) => {
    const dur = audioEl.duration || state.queue[state.queueIndex]?.duration || 0;
    if (dur > 0) audioEl.currentTime = (Number(e.target.value) / 100) * dur;
  });
  $("player-volume").addEventListener("input", (e) => {
    audioEl.volume = Number(e.target.value);
  });
  $("player-close").addEventListener("click", closePlayer);
  $("player-quality-select").addEventListener("change", (e) => {
    state.quality = e.target.value;
    if (state.queueIndex >= 0 && state.queue[state.queueIndex]?.source === "local") {
      const pos = audioEl.currentTime;
      playQueueIndex(state.queueIndex);
      audioEl.addEventListener(
        "loadedmetadata",
        () => {
          if (pos > 0 && Number.isFinite(audioEl.duration)) audioEl.currentTime = Math.min(pos, audioEl.duration);
        },
        { once: true }
      );
    }
  });

  // YTM search & save
  $("ytm-search-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = $("ytm-search-input").value.trim();
    if (!q) return;
    $("ytm-results").innerHTML = `<div class="empty-state">Searching YouTube Music...</div>`;
    try {
      const tracks = await api(`/api/ytm/search?q=${encodeURIComponent(q)}&limit=15`);
      if (!tracks.length) {
        $("ytm-results").innerHTML = `<div class="empty-state">No results found.</div>`;
        return;
      }
      $("ytm-results").innerHTML = tracks
        .map(
          (t, i) => `
          <div class="item-row">
            <div class="item-left">
              ${t.cover_url ? `<img class="thumb" src="${escapeHtml(t.cover_url)}" alt="" />` : `<div class="thumb">▶</div>`}
              <div style="min-width:0">
                <div class="item-title">${escapeHtml(t.title)}</div>
                <div class="item-sub">${escapeHtml(t.artist)}${t.album ? ` · ${escapeHtml(t.album)}` : ""}</div>
              </div>
            </div>
            <div class="item-actions">
              <button class="btn btn-primary btn-xs" data-ytm-play="${i}">Stream</button>
              <button class="btn btn-secondary btn-xs" data-ytm-save="${escapeHtml(t.video_id)}">Save</button>
            </div>
          </div>`
        )
        .join("");

      $("ytm-results").querySelectorAll("[data-ytm-play]").forEach((btn) => {
        btn.addEventListener("click", () => playYtmTrack(tracks[Number(btn.dataset.ytmPlay)]));
      });
      $("ytm-results").querySelectorAll("[data-ytm-save]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          await api(`/api/ytm/save/${encodeURIComponent(btn.dataset.ytmSave)}`, { method: "POST" });
          toast("Download job queued", "success");
          loadJobs();
        });
      });
    } catch (err) {
      $("ytm-results").innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
    }
  });

  $("refresh-jobs-btn").addEventListener("click", () => loadJobs());

  $("ytm-auth-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/user/ytm-auth", {
        method: "POST",
        body: JSON.stringify({ cookies: $("ytm-cookies").value.trim(), user_agent: navigator.userAgent }),
      });
      $("ytm-cookies").value = "";
      toast("YouTube Music account connected", "success");
      await loadYTMAuthStatus();
    } catch (err) {
      toast(err.message, "error");
    }
  });

  $("ytm-disconnect-btn").addEventListener("click", async () => {
    await api("/api/user/ytm-auth", { method: "DELETE" });
    toast("YouTube Music account disconnected", "info");
    await loadYTMAuthStatus();
  });

  // Playlists
  $("playlist-create-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("playlist-name-input").value.trim();
    if (!name) return;
    await api("/api/me/playlists", { method: "POST", body: JSON.stringify({ name }) });
    $("playlist-name-input").value = "";
    toast("Playlist created", "success");
    loadPlaylistsAndActivity();
  });

  // Jam rooms
  $("jam-create-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("jam-name-input").value.trim() || "Kuro Jam";
    const room = await api("/api/jam/rooms", { method: "POST", body: JSON.stringify({ name }) });
    state.createdJamRooms.unshift(room);
    renderCreatedJamRooms();
    connectJamWs(room.room_code);
    toast(`Jam room ${room.room_code} created`, "success");
  });

  $("jam-join-form").addEventListener("submit", (e) => {
    e.preventDefault();
    connectJamWs($("jam-code-input").value);
  });

  // Invites
  $("invite-create-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const hours = Number($("invite-hours-input").value) || 72;
    const inv = await api("/auth/invites", { method: "POST", body: JSON.stringify({ expires_hours: hours }) });
    toast(`Created invite ${inv.code}`, "success");
    loadAdminTab();
  });

  // Logs controls
  $("logs-level").addEventListener("change", () => loadLogs().catch(() => {}));
  let logsDebounce = null;
  $("logs-search").addEventListener("input", () => {
    clearTimeout(logsDebounce);
    logsDebounce = setTimeout(() => loadLogs().catch(() => {}), 200);
  });
  $("logs-autorefresh").addEventListener("change", syncLogsPolling);
  $("logs-refresh-btn").addEventListener("click", () => loadLogs().catch((err) => toast(err.message, "error")));
  $("logs-clear-btn").addEventListener("click", async () => {
    await api("/api/admin/logs", { method: "DELETE" });
    toast("Log buffer cleared", "info");
    loadLogs().catch(() => {});
  });

  // Analytics & Server URL hub controls
  document.querySelectorAll("[data-analytics-window]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.analyticsWindow = btn.dataset.analyticsWindow;
      document.querySelectorAll("[data-analytics-window]").forEach((b) => {
        b.classList.toggle("active", b.dataset.analyticsWindow === state.analyticsWindow);
      });
      loadAnalytics(false).catch((err) => toast(err.message, "error"));
    });
  });
  $("analytics-sync-btn").addEventListener("click", () => {
    loadAnalytics(true)
      .then(() => toast("Synced edge telemetry from Cloudflare Worker", "success"))
      .catch((err) => toast(err.message, "error"));
  });
  $("analytics-autorefresh").addEventListener("change", syncAnalyticsPolling);
  $("analytics-send-url-btn").addEventListener("click", triggerServerUrlWebhook);
  $("overview-send-url-btn").addEventListener("click", triggerServerUrlWebhook);

  $("modal-close").addEventListener("click", () => $("modal-overlay").classList.add("hidden"));
  $("modal-overlay").addEventListener("click", (e) => {
    if (e.target === $("modal-overlay")) $("modal-overlay").classList.add("hidden");
  });
  $("web-theme-select").addEventListener("change", (e) => applyWebTheme(e.target.value));

  renderAuthState();
})();
