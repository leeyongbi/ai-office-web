/* AI 비서실 대시보드
 * - Google 로그인 게이트 (세션 토큰은 sessionStorage에만)
 * - 탭 2개: 비서실 지시 / 에이전트 채팅방
 * - 401 이면 즉시 로그아웃
 */
(function () {
  "use strict";

  var CFG = window.AI_OFFICE_CONFIG || {};
  var RELAY = String(CFG.RELAY_URL || "").trim().replace(/\/+$/, "");
  var CLIENT_ID = String(CFG.GOOGLE_CLIENT_ID || "").trim();

  var KEY_SESSION = "ai-office.session";
  var KEY_MODE = "ai-office.mode";
  var KEY_TURNS = "ai-office.turns";
  var KEY_CLEARED = "ai-office.roomClearedAt";

  var POLL_INSTRUCTIONS = 2000;
  var POLL_ROOM = 28000;
  var MAX_TURNS_OPTIONS = [4, 6, 8];

  var state = {
    tab: "instructions",
    items: new Map(),
    session: null,
    mode: readString(KEY_MODE) === "meeting" ? "meeting" : "single",
    turns: pickTurns(readString(KEY_TURNS)),
    sending: false,
    timer: null,
    undo: null
  };

  function $(id) { return document.getElementById(id); }

  // ---------------------------------------------------------------- 저장소
  function readString(key) {
    try { return sessionStorage.getItem(key) || ""; } catch (e) { return ""; }
  }
  function writeString(key, value) {
    try {
      if (value == null || value === "") sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, String(value));
    } catch (e) { /* 사생활 보호 모드 등 */ }
  }
  function pickTurns(raw) {
    var n = parseInt(raw || "", 10);
    return MAX_TURNS_OPTIONS.indexOf(n) >= 0 ? n : 4;
  }

  function currentSession() {
    var raw = readString(KEY_SESSION);
    if (!raw) return null;
    var parsed;
    try { parsed = JSON.parse(raw); } catch (e) { return null; }
    if (!parsed || !parsed.token) return null;
    if (parsed.expires_at && Date.now() / 1000 > parsed.expires_at - 5) {
      writeString(KEY_SESSION, "");
      return null;
    }
    return parsed;
  }
  function saveSession(data) {
    var session = {
      token: data.token,
      email: data.email || "",
      expires_at: data.expires_at || Math.floor(Date.now() / 1000) + 86400
    };
    writeString(KEY_SESSION, JSON.stringify(session));
    state.session = session;
    return session;
  }

  // ------------------------------------------------------------------ API
  function describe(detail, status) {
    if (typeof detail === "string" && detail) return detail;
    if (Array.isArray(detail)) {
      var parts = detail.map(function (d) { return (d && d.msg) || ""; }).filter(Boolean);
      if (parts.length) return parts.join(", ");
    }
    if (status === 429) return "요청이 너무 많아요. 잠시 뒤에 다시 시도해 주세요.";
    return "요청을 처리하지 못했어요 (HTTP " + status + ")";
  }

  function api(path, options) {
    options = options || {};
    var method = options.method || "GET";
    var headers = { Accept: "application/json" };
    var init = { method: method, headers: headers, cache: "no-store" };

    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    if (options.auth !== false) {
      var session = currentSession();
      if (session) headers.Authorization = "Bearer " + session.token;
    }

    return fetch(RELAY + path, init).then(function (response) {
      if (response.status === 401) {
        signOut("세션이 만료됐어요. 다시 로그인해 주세요.");
        var err401 = new Error("로그인이 필요해요");
        err401.code = 401;
        throw err401;
      }
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok) {
          var error = new Error(describe(data && data.detail, response.status));
          error.status = response.status;
          throw error;
        }
        return data;
      });
    });
  }

  // ---------------------------------------------------------------- 화면
  function toast(message, isError) {
    var node = $("toast");
    if (!node) return;
    node.textContent = message;
    node.className = "toast show" + (isError ? " error" : "");
    node.hidden = false;
    clearTimeout(toast._timer);
    toast._timer = setTimeout(function () {
      node.className = "toast";
      setTimeout(function () { node.hidden = true; }, 250);
    }, isError ? 4200 : 2400);
  }

  function setConn(kind) {
    var chip = $("conn");
    var text = $("conn-text");
    if (!chip || !text) return;
    chip.setAttribute("data-state", kind);
    text.textContent = kind === "ok" ? "연결됨" : kind === "down" ? "연결 끊김" : kind === "warn" ? "확인 필요" : "연결 확인 중";
  }

  function setLoginStatus(message) {
    var node = $("login-status");
    if (node) node.textContent = message || "";
  }

  function showLogin(message) {
    $("app").hidden = true;
    $("login").hidden = false;
    $("signout").hidden = true;
    setLoginStatus(message || "");
    mountGoogleButton();
  }

  function enterApp() {
    $("setup").hidden = true;
    $("login").hidden = true;
    $("app").hidden = false;
    $("signout").hidden = false;
    setLoginStatus("");
    switchTab(state.tab, true);
    updateComposer();
    refresh(true).catch(function () {});
    schedule();
  }

  function signOut(message) {
    writeString(KEY_SESSION, "");
    state.session = null;
    state.items.clear();
    clearTimeout(state.timer);
    state.timer = null;
    if (!RELAY || !CLIENT_ID) { $("app").hidden = true; $("setup").hidden = false; return; }
    showLogin(message || "");
    setConn("idle");
  }

  // ------------------------------------------------------------- Google 로그인
  function loadGoogle(onReady, onFail) {
    if (window.google && window.google.accounts && window.google.accounts.id) {
      onReady();
      return;
    }
    var existing = document.querySelector("script[data-gsi]");
    if (existing) {
      existing.addEventListener("load", onReady);
      existing.addEventListener("error", onFail);
      return;
    }
    var script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.setAttribute("data-gsi", "1");
    script.addEventListener("load", onReady);
    script.addEventListener("error", onFail);
    document.head.appendChild(script);
  }

  function mountGoogleButton() {
    if (!CLIENT_ID) return;
    loadGoogle(function () {
      var slot = $("google-button");
      if (!slot || !window.google || !window.google.accounts) return;
      slot.textContent = "";
      window.google.accounts.id.initialize({
        client_id: CLIENT_ID,
        callback: onGoogleCredential,
        ux_mode: "popup",
        auto_select: false,
        cancel_on_tap_outside: true
      });
      window.google.accounts.id.renderButton(slot, {
        type: "standard",
        theme: "filled_black",
        size: "large",
        shape: "pill",
        text: "signin_with",
        logo_alignment: "left",
        locale: "ko",
        width: 300
      });
    }, function () {
      setLoginStatus("구글 로그인 스크립트를 불러오지 못했어요. 네트워크를 확인해 주세요.");
    });
  }

  function onGoogleCredential(response) {
    if (!response || !response.credential) return;
    setLoginStatus("확인 중…");
    api("/api/auth/google", {
      method: "POST",
      auth: false,
      body: { id_token: response.credential }
    }).then(function (data) {
      saveSession(data);
      setLoginStatus("");
      enterApp();
      toast("들어왔어요");
    }).catch(function (error) {
      if (error && error.code === 401) return;
      setLoginStatus(error.message || "로그인하지 못했어요");
    });
  }

  // ------------------------------------------------------------- 데이터 병합
  function merge(incoming) {
    (incoming || []).forEach(function (item) {
      if (!item || !item.id) return;
      var previous = state.items.get(item.id) || {};
      state.items.set(item.id, Object.assign({}, previous, item));
    });
  }

  function sortedItems() {
    return Array.from(state.items.values()).sort(function (a, b) {
      return String(a.created_at || "").localeCompare(String(b.created_at || ""));
    });
  }

  function firstLine(text) {
    var lines = String(text || "").split("\n");
    for (var i = 0; i < lines.length; i += 1) {
      if (lines[i].trim()) return lines[i].trim();
    }
    return String(text || "").trim();
  }

  function speakerOf(source) {
    return source === "pickle"
      ? { name: "피클", cls: "pickle", label: "피클 AI" }
      : { name: "뮤즈", cls: "muse", label: "뮤즈 AI" };
  }

  function timeLabel(iso) {
    if (!iso) return "";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    var hh = String(date.getHours()).padStart(2, "0");
    var mm = String(date.getMinutes()).padStart(2, "0");
    return hh + ":" + mm;
  }

  function isAfterClear(iso) {
    var cleared = readString(KEY_CLEARED);
    if (!cleared) return true;
    var clearedAt = Date.parse(cleared);
    if (isNaN(clearedAt)) return true;
    var at = Date.parse(iso || "");
    if (isNaN(at)) return true;
    return at > clearedAt;
  }

  function buildRows(items, options) {
    var rows = [];
    items.forEach(function (item) {
      if (options && options.clearedOnly && !isAfterClear(item.created_at)) return;
      var isMeeting = !!item.meeting_id;
      var turn = item.turn_index || 1;
      var maxTurns = item.max_turns || 1;

      if (isMeeting && turn === 1) {
        rows.push({ kind: "me", text: item.topic || firstLine(item.message), at: item.created_at });
      } else if (isMeeting) {
        rows.push({ kind: "relay", item: item, turn: turn, maxTurns: maxTurns, at: item.created_at });
      } else if (item.source === "web") {
        rows.push({ kind: "me", text: item.message, at: item.created_at });
      }

      if (item.reply) {
        rows.push({ kind: "answer", item: item, at: item.replied_at || item.created_at, badge: isMeeting ? turn + "/" + maxTurns : "" });
      } else if (item.status === "pending") {
        rows.push({ kind: "waiting", item: item, at: item.created_at });
      }
    });
    return rows;
  }

  // ---------------------------------------------------------------- 렌더
  function makeEl(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function renderRow(row) {
    if (row.kind === "relay") {
      var speaker = speakerOf(row.item.source);
      var text = "🔁 회의 " + row.turn + "/" + row.maxTurns + " · " +
        speaker.label + (row.item.status === "done" ? "에게 전달됨" : "에게 전달 중");
      return makeEl("div", "relay", text);
    }

    if (row.kind === "me") {
      var mine = makeEl("div", "row me");
      var mineWho = makeEl("div", "who");
      mineWho.appendChild(makeEl("span", "name-me", "나"));
      mineWho.appendChild(makeEl("span", "time", timeLabel(row.at)));
      mine.appendChild(mineWho);
      mine.appendChild(makeEl("div", "bubble", row.text));
      return mine;
    }

    var speakerInfo = speakerOf(row.item.source);
    var wrap = makeEl("div", "row left " + speakerInfo.cls);
    var who = makeEl("div", "who");
    who.appendChild(makeEl("span", "name-" + speakerInfo.cls, speakerInfo.name));
    if (row.badge) who.appendChild(makeEl("span", "badge", "회의 " + row.badge));
    who.appendChild(makeEl("span", "time", timeLabel(row.at)));
    wrap.appendChild(who);

    if (row.kind === "waiting") {
      wrap.appendChild(makeEl("div", "bubble waiting", "다음 답변을 기다려요"));
    } else {
      wrap.appendChild(makeEl("div", "bubble", row.item.reply));
    }
    return wrap;
  }

  var EMPTY = {
    instructions: {
      title: "아직 지시가 없어요",
      body: "아래에 쓰고 ‘보내기’를 누르면 뮤즈가 답해요.\n‘자동 회의’를 켜면 뮤즈와 피클이 이어서 이야기해요."
    },
    room: {
      title: "대화가 비어 있어요",
      body: "비서실 지시에서 첫 지시를 보내면\n여기에 세 사람의 대화가 차곡차곡 쌓여요."
    }
  };

  function render() {
    renderStream("stream-instructions", buildRows(sortedItems()), "instructions");
    renderStream("stream-room", buildRows(sortedItems(), { clearedOnly: true }), "room");
    updateTabDot();
  }

  function renderStream(id, rows, kind) {
    var stream = $(id);
    if (!stream) return;
    var nearBottom = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 90;
    stream.textContent = "";
    if (!rows.length) {
      var empty = makeEl("div", "empty");
      empty.appendChild(makeEl("strong", null, EMPTY[kind].title));
      empty.appendChild(makeEl("span", null, EMPTY[kind].body));
      stream.appendChild(empty);
      return;
    }
    var fragment = document.createDocumentFragment();
    rows.forEach(function (row) { fragment.appendChild(renderRow(row)); });
    stream.appendChild(fragment);
    if (nearBottom) stream.scrollTop = stream.scrollHeight;
  }

  function updateTabDot() {
    var dot = $("tab-dot");
    if (!dot) return;
    var hasNew = Array.from(state.items.values()).some(function (item) {
      return item.status === "done" && !item.acked;
    });
    dot.hidden = !(hasNew && state.tab !== "instructions");
  }

  // ---------------------------------------------------------------- 폴링
  function schedule() {
    clearTimeout(state.timer);
    state.timer = null;
    if (!state.session || document.hidden) return;
    var wait = state.tab === "room" ? POLL_ROOM : POLL_INSTRUCTIONS;
    state.timer = setTimeout(tick, wait);
  }

  function tick() {
    refresh().then(function () { setConn("ok"); })
      .catch(function (error) {
        if (error && error.code === 401) return;
        setConn("down");
      })
      .then(schedule);
  }

  function refresh(force) {
    if (!currentSession()) return Promise.resolve();
    var path = state.tab === "room"
      ? "/api/agent-chat/feed?limit=100"
      : "/api/muse-chat/replies?status=all&limit=60";
    return api(path).then(function (data) {
      merge(data.items);
      render();
      if (state.tab === "instructions") ackVisible();
      else updateTabDot();
    });
  }

  function ackVisible() {
    var ids = [];
    state.items.forEach(function (item) {
      if (item.status === "done" && !item.acked) ids.push(item.id);
    });
    if (!ids.length) return;
    ids.forEach(function (id) {
      var item = state.items.get(id);
      if (item) item.acked = true;
    });
    api("/api/muse-chat/ack", { method: "POST", body: { ids: ids } }).catch(function () {
      ids.forEach(function (id) {
        var item = state.items.get(id);
        if (item) item.acked = false;
      });
    });
  }

  // ---------------------------------------------------------------- 탭
  function switchTab(tab, immediate) {
    state.tab = tab === "room" ? "room" : "instructions";
    $("tab-instructions").classList.toggle("is-active", state.tab === "instructions");
    $("tab-room").classList.toggle("is-active", state.tab === "room");
    $("tab-instructions").setAttribute("aria-selected", String(state.tab === "instructions"));
    $("tab-room").setAttribute("aria-selected", String(state.tab === "room"));
    $("panel-instructions").hidden = state.tab !== "instructions";
    $("panel-room").hidden = state.tab !== "room";
    render();
    if (!immediate) {
      setConn("idle");
      refresh().then(function () { setConn("ok"); })
        .catch(function (error) { if (!error || error.code !== 401) setConn("down"); })
        .then(schedule);
    }
  }

  // ---------------------------------------------------------------- 입력
  function autosize() {
    var area = $("message");
    if (!area) return;
    area.style.height = "auto";
    area.style.height = Math.min(area.scrollHeight, 132) + "px";
  }

  function updateComposer() {
    var meeting = state.mode === "meeting";
    $("turn-pills").hidden = !meeting;
    Array.prototype.forEach.call(document.querySelectorAll(".seg"), function (button) {
      button.classList.toggle("is-active", button.getAttribute("data-mode") === state.mode);
    });
    Array.prototype.forEach.call(document.querySelectorAll(".pill"), function (button) {
      button.classList.toggle("is-active", Number(button.getAttribute("data-turns")) === state.turns);
    });
    $("message").placeholder = meeting
      ? state.turns + "턴 회의 주제를 적어 주세요"
      : "뮤즈에게 한 번 물어보기";
    $("composer-hint").textContent = meeting
      ? "뮤즈(기획) → 피클(검토) → 뮤즈(보완) … " + state.turns + "턴, 약 " + (state.turns * 2.5) + "분 걸려요."
      : "1회 질문은 뮤즈가 한 번 답해요.";
  }

  function sendMessage() {
    var area = $("message");
    var text = (area.value || "").trim();
    if (!text || state.sending) return;
    var meeting = state.mode === "meeting";
    var turns = meeting ? state.turns : 1;

    state.sending = true;
    $("send").disabled = true;
    api("/api/muse-chat/send", {
      method: "POST",
      body: { message: text, meeting_turns: turns }
    }).then(function (data) {
      if (data && data.item) {
        state.items.set(data.item.id, data.item);
        render();
      }
      area.value = "";
      autosize();
      toast(meeting ? "자동 회의 " + turns + "턴을 시작했어요" : "뮤즈에게 전달했어요");
      return refresh(true);
    }).catch(function (error) {
      if (error && error.code === 401) return;
      toast(error.message || "보내지 못했어요", true);
    }).then(function () {
      state.sending = false;
      $("send").disabled = false;
    });
  }

  // ---------------------------------------------------------------- 정리
  function clearRoom() {
    writeString(KEY_CLEARED, new Date().toISOString());
    render();
    var undo = $("undo-clear");
    undo.hidden = false;
    clearTimeout(state.undo);
    state.undo = setTimeout(function () {
      undo.hidden = true;
      writeString(KEY_CLEARED, "");
    }, 8000);
  }

  function undoClear() {
    writeString(KEY_CLEARED, "");
    clearTimeout(state.undo);
    $("undo-clear").hidden = true;
    render();
    toast("되돌렸어요");
  }

  // ---------------------------------------------------------------- 이벤트
  function bind() {
    $("tab-instructions").addEventListener("click", function () { switchTab("instructions"); });
    $("tab-room").addEventListener("click", function () { switchTab("room"); });

    Array.prototype.forEach.call(document.querySelectorAll(".seg"), function (button) {
      button.addEventListener("click", function () {
        state.mode = button.getAttribute("data-mode") === "meeting" ? "meeting" : "single";
        writeString(KEY_MODE, state.mode);
        updateComposer();
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll(".pill"), function (button) {
      button.addEventListener("click", function () {
        state.turns = pickTurns(button.getAttribute("data-turns"));
        writeString(KEY_TURNS, String(state.turns));
        updateComposer();
      });
    });

    $("send").addEventListener("click", sendMessage);

    $("message").addEventListener("input", autosize);
    $("message").addEventListener("keydown", function (event) {
      var coarse = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
      if (event.key === "Enter" && !event.shiftKey && !coarse) {
        event.preventDefault();
        sendMessage();
      }
    });

    $("signout").addEventListener("click", function () {
      if (window.google && window.google.accounts && window.google.accounts.id) {
        try { window.google.accounts.id.disableAutoSelect(); } catch (e) { /* 무시 */ }
      }
      signOut("");
      toast("로그아웃했어요");
    });

    $("clear-room").addEventListener("click", clearRoom);
    $("undo-clear").addEventListener("click", undoClear);

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) {
        clearTimeout(state.timer);
        state.timer = null;
      } else {
        refresh(true).catch(function () {});
        schedule();
      }
    });
  }

  // ---------------------------------------------------------------- 시작
  function boot() {
    bind();
    updateComposer();

    if (!RELAY || !CLIENT_ID) {
      $("setup").hidden = false;
      $("login").hidden = true;
      $("app").hidden = true;
      setConn("warn");
      return;
    }

    state.session = currentSession();
    if (state.session) {
      enterApp();
    } else {
      showLogin("");
    }

    api("/api/health", { auth: false }).then(function () { setConn("ok"); })
      .catch(function () { setConn("down"); });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
