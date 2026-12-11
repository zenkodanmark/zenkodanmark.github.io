/* Oles to-do.
   The page reads a mirror and posts wishes. It never writes the register and never deletes. */
(function () {
  "use strict";

  var API = "https://jauggqxhemjnbxoxkpeh.supabase.co/functions/v1/ole-todo";
  var params = new URLSearchParams(location.search);
  var MOCK = params.get("mock") === "1";
  var LS_PIN = "ole-todo-pin";
  var LS_LIST = "ole-todo-list";
  var LS_QUEUE = "ole-todo-queue";
  var TZ = "Europe/Copenhagen";

  var sessionPin = "";
  var state = {
    view: "pin",
    pinMode: "enter",
    pinDraft: "",
    pinFirst: "",
    pinError: "",
    checking: true,
    filter: "aaben",
    query: "",
    data: null,
    offline: false,
    busy: false,
    queue: [],
    detail: null,
    sheet: null,
    openCards: {},
    actionNr: null,
    draftImage: null,
  };
  var queueWrite = Promise.resolve();
  var imageUrls = {};

  function lsGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function lsSet(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* private mode */ }
  }
  function lsDel(key) {
    try { localStorage.removeItem(key); } catch (e) { /* private mode */ }
  }
  function lsJSON(key) {
    try { return JSON.parse(lsGet(key) || "null"); } catch (e) { return null; }
  }

  function el(tag, attrs, kids) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var val = attrs[key];
        if (val == null || val === false) return;
        if (key === "class") node.className = val;
        else if (key === "text") node.textContent = val;
        else if (key === "hidden") node.hidden = !!val;
        else node.setAttribute(key, val === true ? "" : String(val));
      });
    }
    (kids || []).forEach(function (kid) {
      if (kid == null || kid === false) return;
      node.append(kid);
    });
    return node;
  }

  function $(id) { return document.getElementById(id); }

  function ApiError(code, message) {
    this.code = code;
    this.message = message || code;
  }
  ApiError.prototype = Object.create(Error.prototype);

  function cphToday(date) {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date || new Date());
  }

  function addDays(ymd, n) {
    var parts = ymd.split("-").map(Number);
    var dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + n));
    var mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
    var dd = String(dt.getUTCDate()).padStart(2, "0");
    return dt.getUTCFullYear() + "-" + mm + "-" + dd;
  }

  function daFromYmd(ymd) {
    var p = String(ymd || "").split("-");
    if (p.length < 3) return "";
    return p[2] + "." + p[1] + "." + p[0];
  }

  function showDate(value) {
    var s = String(value || "");
    var iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return iso[3] + "." + iso[2] + "." + iso[1];
    return s;
  }

  function cphClock(iso) {
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    var parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(d);
    var hh = "";
    var mm = "";
    parts.forEach(function (p) {
      if (p.type === "hour") hh = p.value;
      if (p.type === "minute") mm = p.value;
    });
    return hh + ":" + mm;
  }

  function fold(s) {
    return String(s || "")
      .toLowerCase()
      .replace(/æ/g, "ae")
      .replace(/ø/g, "oe")
      .replace(/å/g, "aa");
  }

  function normPriority(p) {
    var s = String(p || "").trim().toUpperCase();
    if (s === "P1" || s === "1") return "P1";
    if (s === "P2" || s === "2") return "P2";
    if (s === "P3" || s === "3") return "P3";
    return "";
  }

  function statusKey(status) {
    var s = String(status || "").trim().toLowerCase();
    if (s === "åben" || s === "aaben" || s === "open" || s === "aben") return "aaben";
    if (s === "afventer" || s === "venter" || s === "waiting") return "afventer";
    if (s === "udført" || s === "udfoert" || s === "done" || s === "færdig" || s === "faerdig" || s === "lukket") return "udfoert";
    if (s === "aflyst" || s === "annulleret" || s === "cancelled" || s === "canceled") return "aflyst";
    if (s === "slettet" || s === "deleted") return "slettet";
    return "other";
  }

  var STATUS_LABEL = {
    aaben: "ÅBEN",
    afventer: "AFVENTER",
    udfoert: "UDFØRT",
    aflyst: "AFLYST",
    slettet: "SLETTET",
  };

  function parseDeadlineDate(todo) {
    var raw = todo.deadline_date;
    if (raw && /^\d{4}-\d{2}-\d{2}/.test(String(raw))) return String(raw).slice(0, 10);
    var m = String(todo.deadline || "").match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
    if (!m) return "";
    return m[3] + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0");
  }

  function normalizeTodo(t) {
    var todo = {
      nr: Number(t.nr),
      title: String(t.title || ""),
      status: String(t.status || ""),
      owner: String(t.owner || ""),
      owner_bot: String(t.owner_bot || ""),
      deadline: String(t.deadline || ""),
      deadline_date: "",
      priority: normPriority(t.priority),
      notes: Array.isArray(t.notes)
        ? t.notes.map(function (n) {
            return { date: String((n && n.date) || ""), text: String((n && n.text) || "") };
          })
        : [],
      images: Array.isArray(t.images)
        ? t.images.map(function (img) {
            return {
              id: String((img && img.id) || ""),
              caption: String((img && img.caption) || ""),
              created_at: String((img && img.created_at) || ""),
            };
          }).filter(function (img) { return img.id; })
        : [],
    };
    todo.deadline_date = parseDeadlineDate(todo);
    if (!todo.deadline && todo.deadline_date) todo.deadline = daFromYmd(todo.deadline_date);
    return todo;
  }

  function normalizePending(p) {
    var status = String(p.status || "pending");
    if (status !== "pending" && status !== "processed" && status !== "rejected") status = "pending";
    return {
      id: p.id == null ? "" : String(p.id),
      kind: String(p.kind || ""),
      nr: p.nr == null || p.nr === "" ? null : Number(p.nr),
      text: String(p.text || ""),
      deadline: p.deadline || null,
      priority: p.priority ? normPriority(p.priority) : null,
      created_at: String(p.created_at || ""),
      status: status,
      result: p.result == null ? null : String(p.result),
      result_nr: p.result_nr == null ? null : p.result_nr,
    };
  }

  function normalizeList(data) {
    data = data || {};
    return {
      updated_at: typeof data.updated_at === "string" ? data.updated_at : new Date().toISOString(),
      next_nr: Number(data.next_nr) || 0,
      todos: (Array.isArray(data.todos) ? data.todos : []).map(normalizeTodo),
      pending: (Array.isArray(data.pending) ? data.pending : []).map(normalizePending),
    };
  }

  function activeStatus(todo) {
    var key = statusKey(todo.status);
    return key === "aaben" || key === "afventer" || key === "other";
  }

  function isOverdue(todo, today) {
    return !!(todo.deadline_date && todo.deadline_date < today && activeStatus(todo));
  }

  function priorityRank(p) {
    if (p === "P1") return 0;
    if (p === "P2") return 1;
    if (p === "P3") return 2;
    return 3;
  }

  function sortTodos(todos) {
    var today = cphToday();
    return todos.slice().sort(function (a, b) {
      var ao = isOverdue(a, today) ? 0 : 1;
      var bo = isOverdue(b, today) ? 0 : 1;
      if (ao !== bo) return ao - bo;
      var ad = a.deadline_date || "9999-12-31";
      var bd = b.deadline_date || "9999-12-31";
      if (ad !== bd) return ad < bd ? -1 : 1;
      var pr = priorityRank(a.priority) - priorityRank(b.priority);
      if (pr) return pr;
      return (a.nr || 0) - (b.nr || 0);
    });
  }

  function deadlineInfo(todo) {
    var ymd = todo.deadline_date || "";
    var label = todo.deadline || (ymd ? daFromYmd(ymd) : "");
    if (!label) return null;
    var tone = "normal";
    var extra = "";
    if (ymd && activeStatus(todo)) {
      var today = cphToday();
      if (ymd < today) {
        tone = "overdue";
        extra = "Overskredet";
      } else if (ymd === today) {
        tone = "soon";
        extra = "I dag";
      } else if (ymd === addDays(today, 1)) {
        tone = "soon";
        extra = "I morgen";
      }
    }
    return { label: label, tone: tone, extra: extra };
  }

  function noteSortKey(raw, index) {
    var s = String(raw || "").trim();
    var key = "0000-00-00 00:00";
    var iso = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/);
    var da = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
    if (iso) key = iso[1] + "-" + iso[2] + "-" + iso[3] + " " + (iso[4] || "00") + ":" + (iso[5] || "00");
    else if (da) {
      key =
        da[3] +
        "-" +
        da[2].padStart(2, "0") +
        "-" +
        da[1].padStart(2, "0") +
        " " +
        String(da[4] || "00").padStart(2, "0") +
        ":" +
        (da[5] || "00");
    }
    return key + "#" + String(index).padStart(6, "0");
  }

  function sortedNotes(notes) {
    return notes
      .map(function (n, i) { return { n: n, i: i }; })
      .sort(function (a, b) {
        var ka = noteSortKey(a.n.date, a.i);
        var kb = noteSortKey(b.n.date, b.i);
        return ka < kb ? 1 : ka > kb ? -1 : 0;
      })
      .map(function (x) { return x.n; });
  }

  function formatNoteDate(raw) {
    var s = String(raw || "").trim();
    if (!s) return "";
    var iso = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/);
    if (iso) return iso[3] + "." + iso[2] + "." + iso[1] + (iso[4] ? " " + iso[4] + ":" + iso[5] : "");
    return s;
  }

  function idb() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open("ole-todo", 1);
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains("kv")) req.result.createObjectStore("kv");
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }
  function idbGet(key) {
    return idb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("kv", "readonly");
        var r = tx.objectStore("kv").get(key);
        r.onsuccess = function () { resolve(r.result); };
        r.onerror = function () { reject(r.error); };
      });
    });
  }
  function idbSet(key, value) {
    return idb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("kv", "readwrite");
        tx.objectStore("kv").put(value, key);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }
  function withoutStaleTextRejects(queue) {
    if (!Array.isArray(queue)) return [];
    return queue.filter(function (item) {
      return !(item && item.status === "rejected" && item.result === "text");
    });
  }
  function loadQueueFromStore() {
    return idbGet("queue").then(function (q) {
      var loaded;
      var persist = false;
      if (Array.isArray(q)) {
        loaded = q;
      } else {
        var old = lsJSON(LS_QUEUE);
        loaded = Array.isArray(old) ? old : [];
        if (loaded.length) {
          lsDel(LS_QUEUE);
          persist = true;
        }
      }
      var cleaned = withoutStaleTextRejects(loaded);
      state.queue = cleaned;
      if (persist || cleaned.length !== loaded.length) {
        return saveQueue().catch(function () { return null; });
      }
    }).catch(function () {
      var old = lsJSON(LS_QUEUE);
      var loaded = Array.isArray(old) ? old : [];
      var cleaned = withoutStaleTextRejects(loaded);
      state.queue = cleaned;
      if (cleaned.length !== loaded.length) lsSet(LS_QUEUE, JSON.stringify(cleaned));
    });
  }
  function saveQueue() {
    var snapshot = state.queue.slice();
    queueWrite = queueWrite.catch(function () { return null; }).then(function () {
      return idbSet("queue", snapshot);
    });
    return queueWrite;
  }
  function loadCache() {
    var data = lsJSON(LS_LIST);
    if (!data || !Array.isArray(data.todos)) return null;
    return normalizeList(data);
  }
  function saveCache(data) {
    lsSet(LS_LIST, JSON.stringify(data));
  }

  function makeId() {
    return "q" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function mockPinIsSet() {
    if (params.get("setup") === "1") return sessionStorage.getItem("ole-todo-mock-pin-set") === "1";
    return true;
  }

  var mockState = null;
  function ensureMock() {
    if (mockState) return mockState;
    var today = cphToday();
    function d(n) { return addDays(today, n); }
    function da(ymd) { return daFromYmd(ymd); }
    mockState = {
      nextNr: 131,
      pending: [],
      files: {},
      todos: [
        {
          nr: 117,
          title: "Bestil stillads til Prøvesten",
          status: "ÅBEN",
          owner: "Ole",
          owner_bot: "To Do",
          deadline: da(d(-3)),
          deadline_date: d(-3),
          priority: "P1",
          notes: [
            { date: da(d(-5)), text: "Bygherre vil have stillads oppe inden weekenden." },
            { date: da(d(-3)) + " 08:10", text: "Fik et tilbud fra Stilladsgruppen. For dyrt." },
            { date: da(d(-1)) + " 16:40", text: "Ringer til Stilladsgruppen i morgen tidlig." },
          ],
          images: [{ id: "mock-117", caption: "Stillads mod gaden", created_at: d(-1) + "T16:40:00" }],
        },
        {
          nr: 112,
          title: "Tjek fuge ved kældervindue",
          status: "ÅBEN",
          owner: "Ole",
          owner_bot: "",
          deadline: da(d(-1)),
          deadline_date: d(-1),
          priority: "P2",
          notes: [{ date: da(d(-1)) + " 07:30", text: "Husk mørtel & tape ved <vindue>." }],
        },
        {
          nr: 121,
          title: "Mød murer på pladsen",
          status: "ÅBEN",
          owner: "Ole",
          owner_bot: "",
          deadline: da(d(0)),
          deadline_date: d(0),
          priority: "P1",
          notes: [],
        },
        {
          nr: 118,
          title: "Send foto af sokkel",
          status: "ÅBEN",
          owner: "Ole",
          owner_bot: "",
          deadline: da(d(0)),
          deadline_date: d(0),
          priority: "P2",
          notes: [],
        },
        {
          nr: 120,
          title: "Afdæk sokkel mod regn",
          status: "ÅBEN",
          owner: "Ole",
          owner_bot: "",
          deadline: da(d(1)),
          deadline_date: d(1),
          priority: "P2",
          notes: [],
        },
        {
          nr: 119,
          title: "Afventer svar om ekstraarbejde",
          status: "AFVENTER",
          owner: "Ole",
          owner_bot: "To Do",
          deadline: da(d(1)),
          deadline_date: d(1),
          priority: "P2",
          notes: [{ date: da(d(-2)), text: "Spørgsmål sendt til bygherre." }],
        },
        {
          nr: 130,
          title: "Hent mørtel til soklen på Prøvesten, og tag også den hvide tape plus ekstra hjørneprofiler med tilbage til pladsen inden frokost",
          status: "ÅBEN",
          owner: "Ole",
          owner_bot: "",
          deadline: da(d(5)),
          deadline_date: d(5),
          priority: "P3",
          notes: [],
        },
        {
          nr: 125,
          title: "Ring om faktura",
          status: "ÅBEN",
          owner: "Ole",
          owner_bot: "",
          deadline: "",
          deadline_date: null,
          priority: "P1",
          notes: [],
        },
        {
          nr: 104,
          title: "Ryd containerplads",
          status: "UDFØRT",
          owner: "Ole",
          owner_bot: "",
          deadline: da(d(-6)),
          deadline_date: d(-6),
          priority: "P2",
          notes: [{ date: da(d(-6)) + " 15:00", text: "Pladsen er ryddet." }],
        },
        {
          nr: 99,
          title: "Syn med ingeniør",
          status: "AFLYST",
          owner: "Ole",
          owner_bot: "",
          deadline: da(d(2)),
          deadline_date: d(2),
          priority: "P2",
          notes: [],
        },
        {
          nr: 88,
          title: "Gammel trailer-note",
          status: "SLETTET",
          owner: "Ole",
          owner_bot: "",
          deadline: "",
          deadline_date: null,
          priority: "P3",
          notes: [],
        },
      ],
    };
    var paint = document.createElement("canvas");
    paint.width = 120;
    paint.height = 90;
    var g = paint.getContext("2d");
    g.fillStyle = "#ffc107";
    g.fillRect(0, 0, 120, 90);
    g.fillStyle = "#1a1408";
    g.fillRect(18, 22, 84, 46);
    mockState.files["mock-117"] = { mime: "image/png", b64: paint.toDataURL("image/png").split(",")[1] };
    return mockState;
  }

  function mockApi(body) {
    var mock = ensureMock();
    if (body.action === "status") return { pin_set: mockPinIsSet() };
    if (body.action === "set_pin") {
      if (mockPinIsSet()) throw new ApiError("reject", "PIN er allerede sat");
      if (!/^\d{4,8}$/.test(String(body.pin || ""))) throw new ApiError("reject", "PIN skal være 4–8 cifre");
      try { sessionStorage.setItem("ole-todo-mock-pin-set", "1"); } catch (e) { /* ignore */ }
      return { ok: true };
    }
    if (sessionPin === "9999") throw new ApiError("pin", "pin");
    if (body.action === "image") {
      var file = mock.files[String(body.id || "")];
      if (!file) throw new ApiError("reject", "Ukendt billede");
      var bin = atob(file.b64);
      var arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new Blob([arr], { type: file.mime || "image/jpeg" });
    }
    if (body.action === "list") {
      return {
        updated_at: new Date().toISOString(),
        next_nr: mock.nextNr,
        todos: mock.todos,
        pending: mock.pending,
      };
    }
    if (body.action === "submit") {
      try {
        window.__oleSubmits = window.__oleSubmits || [];
        window.__oleSubmits.push(JSON.parse(JSON.stringify(body)));
      } catch (e) { /* test hook */ }
      if (body.image && body.image.data) {
        var storedId = "up-" + Math.random().toString(36).slice(2, 8);
        mock.files[storedId] = { mime: body.image.mime || "image/jpeg", b64: body.image.data };
      }
      var id = "p" + Math.random().toString(36).slice(2, 10);
      mock.pending.unshift({
        id: id,
        kind: body.kind,
        nr: body.nr == null ? null : body.nr,
        text: body.text || "",
        deadline: body.deadline || null,
        priority: body.priority || null,
        created_at: new Date().toISOString(),
        status: "pending",
        result: null,
        result_nr: null,
      });
      return { ok: true, id: id };
    }
    throw new ApiError("reject", "Ukendt handling");
  }

  function api(body, opts) {
    var withPin = !opts || opts.pin !== false;
    if (navigator.onLine === false) return Promise.reject(new ApiError("network", "offline"));
    if (MOCK) {
      try { return Promise.resolve(mockApi(body)); }
      catch (err) { return Promise.reject(err); }
    }
    var headers = { "Content-Type": "application/json" };
    if (withPin) headers["x-todo-pin"] = sessionPin;
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 12000);
    return fetch(API, {
      method: "POST",
      headers: headers,
      body: JSON.stringify(body),
      cache: "no-store",
      credentials: "omit",
      signal: ctrl.signal,
    })
      .then(function (res) {
        if (body.action === "image") {
          if (res.status === 401) throw new ApiError("pin", "pin");
          if (res.status === 413) throw new ApiError("reject", "Billedet er for stort");
          if (!res.ok) throw new ApiError(res.status >= 500 ? "network" : "reject", "Kunne ikke hente billede");
          return res.blob();
        }
        return res.json().catch(function () { return null; }).then(function (data) {
          if (res.status === 401 || (data && data.error === "pin")) throw new ApiError("pin", "pin");
          if (res.status === 413) throw new ApiError("reject", "Billedet er for stort");
          if (!res.ok) {
            var msg = data && typeof data.error === "string" ? data.error : "Noget gik galt";
            throw new ApiError(res.status >= 500 ? "network" : "reject", msg);
          }
          return data || {};
        });
      })
      .catch(function (err) {
        if (err && (err instanceof ApiError || err.code === "pin" || err.code === "reject" || err.code === "network")) throw err;
        throw new ApiError("network", "offline");
      })
      .finally(function () { clearTimeout(timer); });
  }

  function submitBody(item) {
    var text = item.text || "";
    if (item.kind === "udfoert" && !String(text).trim()) text = "Udført";
    var body = { action: "submit", kind: item.kind, text: text };
    if (item.kind !== "ny" && item.nr != null) body.nr = item.nr;
    if (item.kind === "ny") {
      body.priority = item.priority || "P2";
      if (item.deadline) body.deadline = item.deadline;
    }
    if (item.image && item.image.data && item.image.mime) {
      body.image = { data: item.image.data, mime: item.image.mime };
    }
    return body;
  }

  function wishLanded(q) {
    var todos = (state.data && state.data.todos) || [];
    if (q.kind === "udfoert" && q.nr != null) {
      var done = todos.find(function (t) { return t.nr === q.nr; });
      return !!(done && statusKey(done.status) === "udfoert");
    }
    if (q.kind === "note" && q.nr != null) {
      var host = todos.find(function (t) { return t.nr === q.nr; });
      if (!host) return false;
      return host.notes.some(function (n) { return n.text.trim() === String(q.text || "").trim(); });
    }
    if (q.kind === "ny") {
      return todos.some(function (t) { return t.title.trim() === String(q.text || "").trim(); });
    }
    return false;
  }

  function reconcile(fromNetwork) {
    if (!fromNetwork || !state.data) return;
    var server = state.data.pending || [];
    var byId = {};
    server.forEach(function (p) { byId[String(p.id)] = p; });
    state.queue = state.queue.filter(function (q) {
      if (!q.serverId) return true;
      var remote = byId[String(q.serverId)];
      if (remote) return false;
      return !wishLanded(q);
    });
    saveQueue();
  }

  function sameWish(local, remote) {
    if (local.serverId && String(remote.id) === String(local.serverId)) return true;
    if (local.kind !== remote.kind) return false;
    var ln = local.nr == null ? null : Number(local.nr);
    var rn = remote.nr == null ? null : Number(remote.nr);
    if (ln !== rn) return false;
    return String(local.text || "") === String(remote.text || "");
  }

  function visibleRequests() {
    var server = (state.data && state.data.pending) || [];
    var remote = server.filter(function (p) { return p.status === "pending" || p.status === "rejected"; });
    var local = state.queue.filter(function (q) {
      return !remote.some(function (r) { return sameWish(q, r); });
    }).map(function (q) {
      return {
        id: q.serverId || q.localId,
        kind: q.kind,
        nr: q.nr == null ? null : Number(q.nr),
        text: q.text || "",
        deadline: q.deadline || null,
        priority: q.priority || null,
        created_at: q.created_at || "",
        status: q.status === "rejected" ? "rejected" : "pending",
        result: q.result || null,
        queued: !q.serverId && q.status !== "rejected",
        image: !!(q.image && q.image.data),
      };
    });
    return local.concat(remote.map(function (p) {
      return {
        id: p.id,
        kind: p.kind,
        nr: p.nr,
        text: p.text,
        deadline: p.deadline,
        priority: p.priority,
        created_at: p.created_at,
        status: p.status,
        result: p.result,
        queued: false,
      };
    })).sort(function (a, b) {
      return String(b.created_at).localeCompare(String(a.created_at));
    });
  }

  function requestsFor(nr) {
    return visibleRequests().filter(function (r) { return r.nr === nr && r.kind !== "ny"; });
  }

  function flushQueue() {
    if (navigator.onLine === false) return Promise.resolve(false);
    var sent = false;
    var chain = Promise.resolve();
    state.queue.forEach(function (item) {
      chain = chain.then(function () {
        if (item.serverId || item.sent || item.status === "rejected") return;
        return api(submitBody(item)).then(function (res) {
          item.serverId = res && res.id ? String(res.id) : null;
          item.sent = true;
          item.status = "pending";
          sent = true;
          saveQueue();
        }).catch(function (err) {
          if (err.code === "pin") throw err;
          if (err.code === "reject") {
            item.status = "rejected";
            item.result = err.message || "Afvist";
            saveQueue();
            return;
          }
          state.offline = true;
          saveQueue();
          throw err;
        });
      });
    });
    return chain.then(function () { return sent; }).catch(function (err) {
      if (err.code === "pin") throw err;
      return sent;
    });
  }

  function refresh(opts) {
    opts = opts || {};
    if (!opts.silent) {
      state.busy = true;
      renderStatus();
    }
    return api({ action: "list" }).then(function (data) {
      state.data = normalizeList(data);
      state.offline = false;
      saveCache(state.data);
      reconcile(true);
      return flushQueue();
    }).then(function (sent) {
      if (!sent) return;
      return api({ action: "list" }).then(function (data) {
        state.data = normalizeList(data);
        state.offline = false;
        saveCache(state.data);
        reconcile(true);
      });
    }).finally(function () {
      state.busy = false;
      if (opts.render !== false) render();
    });
  }

  function refreshSafe(opts) {
    return refresh(opts).catch(function (err) {
      state.busy = false;
      if (err && err.code === "pin") {
        handlePinError();
        return;
      }
      state.offline = true;
      if (!state.data) {
        var cache = loadCache();
        if (cache) state.data = cache;
      }
      render();
    });
  }

  function handlePinError() {
    sessionPin = "";
    lsDel(LS_PIN);
    state.view = "pin";
    state.pinMode = "enter";
    state.pinError = "Forkert PIN. Prøv igen.";
    state.pinDraft = "";
    state.checking = false;
    state.sheet = null;
    render();
    shakeDots();
  }

  function enqueue(fields) {
    state.queue.push({
      localId: makeId(),
      kind: fields.kind,
      nr: fields.nr == null ? null : Number(fields.nr),
      text: fields.text || "",
      deadline: fields.deadline || null,
      priority: fields.priority || null,
      created_at: new Date().toISOString(),
      status: "queued",
      serverId: null,
      sent: false,
      result: null,
      image: fields.image && fields.image.data ? { data: fields.image.data, mime: fields.image.mime } : null,
    });
    saveQueue();
    render();
    return flushQueue().then(function () {
      if (navigator.onLine === false) {
        state.offline = true;
        render();
        return;
      }
      return refresh({ silent: true }).catch(function (err) {
        if (err && err.code === "pin") handlePinError();
        else {
          state.offline = true;
          render();
        }
      });
    }).catch(function (err) {
      if (err && err.code === "pin") handlePinError();
      else {
        state.offline = true;
        render();
      }
    });
  }

  function acceptPin(candidate) {
    sessionPin = candidate;
    state.checking = true;
    renderPin();
    return refresh({ silent: true, render: false }).then(function () {
      lsSet(LS_PIN, candidate);
      state.view = "list";
      state.pinError = "";
      state.pinDraft = "";
      state.checking = false;
      render();
    }).catch(function (err) {
      sessionPin = "";
      state.checking = false;
      state.pinDraft = "";
      state.view = "pin";
      state.pinMode = "enter";
      if (err && err.code === "pin") state.pinError = "Forkert PIN. Prøv igen.";
      else state.pinError = "Ingen forbindelse. Prøv igen.";
      render();
      shakeDots();
    });
  }

  function onPinOk() {
    var digits = state.pinDraft;
    if (!/^\d{4,8}$/.test(digits)) {
      state.pinError = "PIN skal være 4–8 cifre.";
      renderPin();
      shakeDots();
      return;
    }
    if (state.pinMode === "choose") {
      state.pinFirst = digits;
      state.pinDraft = "";
      state.pinMode = "confirm";
      state.pinError = "";
      renderPin();
      return;
    }
    if (state.pinMode === "confirm") {
      if (digits !== state.pinFirst) {
        state.pinError = "PIN-koderne er ikke ens. Prøv igen.";
        state.pinMode = "choose";
        state.pinFirst = "";
        state.pinDraft = "";
        renderPin();
        shakeDots();
        return;
      }
      state.checking = true;
      renderPin();
      api({ action: "set_pin", pin: digits }, { pin: false }).then(function () {
        sessionPin = digits;
        lsSet(LS_PIN, digits);
        return refresh({ silent: true, render: false });
      }).then(function () {
        state.view = "list";
        state.pinError = "";
        state.pinDraft = "";
        state.checking = false;
        render();
      }).catch(function (err) {
        state.checking = false;
        state.pinDraft = "";
        if (err && err.code === "reject" && /allerede/i.test(err.message || "")) {
          state.pinMode = "enter";
          state.pinError = "PIN er allerede sat. Indtast den.";
        } else if (err && err.code === "reject") {
          state.pinError = err.message || "Kunne ikke gemme PIN.";
        } else {
          state.pinError = "Ingen forbindelse. Prøv igen.";
        }
        render();
        shakeDots();
      });
      return;
    }
    acceptPin(digits);
  }

  function shakeDots() {
    var dots = $("pin-dots");
    dots.classList.remove("shake");
    void dots.offsetWidth;
    dots.classList.add("shake");
  }

  function pressPin(key) {
    if (state.checking) return;
    if (key === "ok") { onPinOk(); return; }
    if (key === "bs") {
      state.pinDraft = state.pinDraft.slice(0, -1);
      state.pinError = "";
      renderPin();
      return;
    }
    if (state.pinDraft.length >= 8) return;
    state.pinDraft += key;
    state.pinError = "";
    renderPin();
  }

  function boot() {
    sessionPin = lsGet(LS_PIN) || "";
    loadQueueFromStore().then(loadStoredLogo).catch(function () { return null; }).then(startBoot);
  }

  function startBoot() {
    var cache = loadCache();
    if (sessionPin && cache) {
      state.data = cache;
      state.view = "list";
      state.checking = false;
      state.offline = navigator.onLine === false;
      render();
    } else {
      state.view = "pin";
      state.checking = true;
      render();
    }
    if (navigator.onLine === false) {
      state.checking = false;
      if (!(sessionPin && state.data)) {
        state.view = "pin";
        state.pinMode = "enter";
        state.pinError = "Ingen forbindelse. Prøv igen.";
      }
      render();
      return;
    }
    api({ action: "status" }, { pin: false }).then(function (st) {
      state.checking = false;
      if (!st || !st.pin_set) {
        sessionPin = "";
        lsDel(LS_PIN);
        state.view = "pin";
        state.pinMode = "choose";
        state.pinDraft = "";
        state.pinFirst = "";
        state.pinError = "";
        state.data = null;
        render();
        return;
      }
      if (!sessionPin) {
        state.view = "pin";
        state.pinMode = "enter";
        render();
        return;
      }
      return refresh({ silent: true, render: false }).then(function () {
        state.view = "list";
        render();
      });
    }).catch(function (err) {
      state.checking = false;
      if (err && err.code === "pin") {
        handlePinError();
        return;
      }
      state.offline = true;
      if (sessionPin && (state.data || loadCache())) {
        if (!state.data) state.data = loadCache();
        state.view = "list";
      } else {
        state.view = "pin";
        state.pinMode = "enter";
        state.pinError = "Ingen forbindelse. Prøv igen.";
      }
      render();
    });
  }

  function syncScreens() {
    var pin = state.view === "pin";
    var detail = state.view === "detail";
    $("screen-pin").hidden = !pin;
    $("screen-app").hidden = pin || detail;
    $("screen-detail").hidden = !detail;
    $("sheet").hidden = !state.sheet;
    document.body.classList.toggle("sheet-open", !!state.sheet);
  }

  function renderPin() {
    var title = "Indtast PIN-kode";
    var help = "4–8 cifre. Koden gemmes kun på denne telefon.";
    if (state.checking) {
      title = "Henter…";
      help = "";
    } else if (state.pinMode === "choose") {
      title = "Vælg en PIN-kode";
      help = "Vælg 4–8 cifre, og skriv den to gange.";
    } else if (state.pinMode === "confirm") {
      title = "Gentag PIN-koden";
      help = "Skriv den samme PIN igen.";
    }
    $("pin-title").textContent = title;
    $("pin-help").textContent = help;
    var err = $("pin-error");
    err.textContent = state.pinError || "";
    err.hidden = !state.pinError;
    $("pin-keys").hidden = !!state.checking;
    $("pin-dots").hidden = !!state.checking;
    var dots = $("pin-dots");
    dots.replaceChildren();
    var count = Math.min(8, Math.max(4, state.pinDraft.length));
    for (var i = 0; i < count; i++) {
      dots.append(el("span", { class: i < state.pinDraft.length ? "dot on" : "dot" }));
    }
    var ok = $("pin-ok");
    ok.classList.toggle("is-ready", state.pinDraft.length >= 4);
  }

  function renderStatus() {
    var line = $("status-line");
    if (!line) return;
    var iso = state.data && state.data.updated_at;
    if (state.busy) {
      line.textContent = "Opdaterer…";
    } else if (!iso) {
      line.textContent = (state.offline ? "Offline · " : "") + "Sidst opdateret kl. —";
    } else {
      line.textContent = (state.offline ? "Offline · " : "") + "Sidst opdateret kl. " + cphClock(iso);
    }
    if (iso) line.setAttribute("data-updated-at", iso);
  }

  function renderFilters() {
    Array.prototype.forEach.call($("filters").querySelectorAll("button"), function (btn) {
      var on = btn.getAttribute("data-filter") === state.filter;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function waitBox(req) {
    var rejected = req.status === "rejected";
    var box = el("div", { class: rejected ? "wait bad" : "wait" });
    box.append(el("div", { text: rejected ? "Afvist af To Do" : "Sendt – venter på To Do" }));
    if (req.text) box.append(el("div", { class: "wait-text", text: req.text }));
    if (req.image) box.append(el("div", { class: "wait-text", text: "Billede vedhæftet" }));
    if (rejected && req.result) box.append(el("div", { class: "wait-text", text: req.result }));
    return box;
  }

  function badge(priority) {
    if (!priority) return null;
    return el("span", { class: priority === "P1" ? "badge badge-p1" : "badge", text: priority });
  }

  function deadlineNode(info) {
    if (!info) return null;
    var line = el("p", { class: "deadline " + (info.tone === "normal" ? "" : info.tone) });
    line.append(document.createTextNode(info.label + (info.extra ? " · " + info.extra : "")));
    return line;
  }

  function cardEdge(todo) {
    var info = deadlineInfo(todo);
    if (info && info.tone === "overdue") return "is-overdue";
    if (todo.priority === "P1") return "is-p1";
    if (info && info.tone === "soon") return "is-soon";
    return "";
  }

  function notesList(notes) {
    var ul = el("ul", { class: "notes card-notes" });
    sortedNotes(notes).forEach(function (note) {
      var li = el("li");
      if (note.date) li.append(el("time", { text: formatNoteDate(note.date) }));
      li.append(el("p", { text: note.text }));
      ul.append(li);
    });
    return ul;
  }

  function thumbButton(img) {
    var btn = el("button", {
      type: "button",
      class: "thumb",
      "data-act": "thumb",
      "data-id": img.id,
      "aria-label": img.caption || "Billede",
    });
    btn.append(el("img", { alt: img.caption || "Billede", "data-src-id": img.id }));
    return btn;
  }

  function renderCard(todo) {
    var key = statusKey(todo.status);
    var label = STATUS_LABEL[key] || String(todo.status || "").toUpperCase() || "ÅBEN";
    var owner = todo.owner || todo.owner_bot;
    var reqs = requestsFor(todo.nr);
    var images = todo.images || [];
    var extra = todo.notes.length + images.length;
    var open = !!state.openCards[String(todo.nr)];
    var card = el("article", {
      class: "card " + cardEdge(todo) + (key === "slettet" ? " is-slettet" : ""),
      "data-nr": String(todo.nr),
      "data-extra": String(extra),
    });
    var fold = el("button", {
      type: "button",
      class: "btn-fold",
      "data-act": "fold",
      text: open ? "Luk" : "Åben",
      hidden: !open && extra === 0 && String(todo.title || "").length < 80,
    });
    card.append(el("div", { class: "card-top" }, [
      el("div", { class: "nr", text: "#" + todo.nr }),
      fold,
    ]));
    card.append(el("p", { class: open ? "title" : "title clamp", text: todo.title || "(uden titel)" }));
    card.append(el("div", { class: "meta" }, [
      el("span", { class: "chip chip-" + key, text: label }),
      badge(todo.priority),
    ]));
    var info = deadlineInfo(todo);
    var dline = deadlineNode(info);
    if (dline) card.append(dline);
    if (owner) card.append(el("p", { class: "owner", text: "Ejer " + owner }));
    if (images.length) {
      card.append(el("p", { class: "pic-count", text: images.length === 1 ? "1 billede" : images.length + " billeder" }));
    }
    reqs.forEach(function (req) { card.append(waitBox(req)); });
    if (open) {
      if (todo.notes.length) card.append(notesList(todo.notes));
      if (images.length) {
        var thumbs = el("div", { class: "thumbs" });
        images.forEach(function (img) { thumbs.append(thumbButton(img)); });
        card.append(thumbs);
      }
    }
    var donePending = hasPendingDone(todo.nr);
    card.append(el("div", { class: "card-actions" }, [
      el("button", { type: "button", class: "act-note", "data-act": "note", text: "Note" }),
      el("button", { type: "button", class: "act-image", "data-act": "image", text: "Billede" }),
      el("button", {
        type: "button",
        class: "act-done",
        "data-act": "done",
        text: donePending ? "Sendt" : "Udført",
        disabled: donePending,
      }),
    ]));
    return card;
  }

  function renderPendingNew(req) {
    var ymd = "";
    var raw = String(req.deadline || "");
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) ymd = raw.slice(0, 10);
    var fake = {
      status: "ÅBEN",
      deadline: showDate(req.deadline || ""),
      deadline_date: ymd,
      priority: normPriority(req.priority || ""),
    };
    var card = el("article", {
      class: "card is-pending",
      "data-pending": String(req.id),
    });
    var top = el("div", { class: "card-top" }, [
      el("div", { class: "pending-label", text: "Venter på nummer fra To Do" }),
      badge(fake.priority),
    ]);
    card.append(top);
    card.append(el("p", { class: "title", text: req.text || "(uden titel)" }));
    var info = deadlineInfo(fake);
    var dline = deadlineNode(info);
    if (dline) card.append(dline);
    card.append(waitBox(req));
    return card;
  }

  function matchesQuery(blob, query) {
    if (!query) return true;
    return fold(blob).indexOf(fold(query)) !== -1;
  }

  function renderList() {
    var list = $("list");
    if (!list) return;
    var todos = (state.data && state.data.todos) || [];
    var filter = state.filter;
    var query = state.query.trim();
    var news = visibleRequests().filter(function (r) {
      if (r.kind !== "ny") return false;
      if (filter === "afventer" || filter === "udfoert") return false;
      var blob = [r.text, r.deadline, r.priority].join(" ");
      return matchesQuery(blob, query);
    });
    var shown = sortTodos(todos.filter(function (todo) {
      var key = statusKey(todo.status);
      if (filter === "aaben" && key !== "aaben" && key !== "other") return false;
      if (filter === "afventer" && key !== "afventer") return false;
      if (filter === "udfoert" && key !== "udfoert") return false;
      var blob = [todo.title, todo.owner, todo.owner_bot, todo.deadline, String(todo.nr), todo.priority]
        .concat(todo.notes.map(function (n) { return n.text; }))
        .join(" ");
      return matchesQuery(blob, query);
    }));
    list.replaceChildren();
    news.forEach(function (req) { list.append(renderPendingNew(req)); });
    shown.forEach(function (todo) { list.append(renderCard(todo)); });
    if (!news.length && !shown.length) {
      list.append(el("p", {
        class: "empty",
        text: query ? "Ingen to-dos matcher søgningen." : "Ingen to-dos her.",
      }));
    }
    requestAnimationFrame(measureFolds);
    hydrateThumbs(list);
  }

  function measureFolds() {
    Array.prototype.forEach.call(document.querySelectorAll("#list .card[data-nr]"), function (card) {
      var btn = card.querySelector(".btn-fold");
      if (!btn) return;
      var nr = card.getAttribute("data-nr");
      if (state.openCards[nr]) return;
      if (Number(card.getAttribute("data-extra") || "0") > 0) {
        btn.hidden = false;
        return;
      }
      var title = card.querySelector(".title");
      btn.hidden = !(title && title.scrollHeight > title.clientHeight + 2);
    });
  }

  function currentTodo() {
    if (!state.detail || state.detail.type !== "todo" || !state.data) return null;
    var nr = state.detail.nr;
    return state.data.todos.find(function (t) { return t.nr === nr; }) || null;
  }

  function renderDetail() {
    var body = $("detail-body");
    var actions = $("detail-actions");
    body.replaceChildren();
    if (!state.detail) {
      actions.hidden = true;
      return;
    }
    if (state.detail.type === "pending") {
      var req = visibleRequests().find(function (r) { return String(r.id) === String(state.detail.id); });
      actions.hidden = true;
      if (!req) {
        body.append(el("p", { class: "empty", text: "Ønsket er ikke i listen længere." }));
        return;
      }
      body.append(el("p", { class: "pending-label", text: "Venter på nummer fra To Do" }));
      body.append(el("h2", { class: "detail-title", text: req.text || "(uden titel)" }));
      if (req.priority) body.append(el("div", { class: "meta" }, [badge(req.priority)]));
      if (req.deadline) {
        var fake = { status: "ÅBEN", deadline: showDate(req.deadline), deadline_date: String(req.deadline).slice(0, 10), priority: req.priority || "" };
        var dline = deadlineNode(deadlineInfo(fake));
        if (dline) body.append(dline);
      }
      body.append(waitBox(req));
      return;
    }
    var todo = currentTodo();
    if (!todo) {
      actions.hidden = true;
      body.append(el("p", { class: "empty", text: "To-doen er ikke i listen." }));
      return;
    }
    var key = statusKey(todo.status);
    var label = STATUS_LABEL[key] || String(todo.status || "").toUpperCase();
    body.append(el("p", { class: "detail-nr", text: "#" + todo.nr }));
    body.append(el("h2", { class: "detail-title", text: todo.title || "(uden titel)" }));
    var meta = el("div", { class: "meta" }, [
      el("span", { class: "chip chip-" + key, text: label }),
      badge(todo.priority),
    ]);
    body.append(meta);
    var info = deadlineInfo(todo);
    var line = deadlineNode(info);
    if (line) body.append(line);
    var owner = todo.owner || todo.owner_bot;
    if (owner) body.append(el("p", { class: "owner", text: "Ejer " + owner }));
    var reqs = requestsFor(todo.nr);
    reqs.forEach(function (req) { body.append(waitBox(req)); });
    body.append(el("h3", { class: "notes-h", text: "Noter" }));
    if (!todo.notes.length) body.append(el("p", { class: "empty", text: "Ingen noter endnu." }));
    else body.append(notesList(todo.notes));
    if (todo.images && todo.images.length) {
      body.append(el("h3", { class: "notes-h", text: "Billeder" }));
      var thumbs = el("div", { class: "thumbs" });
      todo.images.forEach(function (img) { thumbs.append(thumbButton(img)); });
      body.append(thumbs);
      hydrateThumbs(body);
    }
    var doneBtn = $("btn-done");
    var donePending = hasPendingDone(todo.nr);
    doneBtn.hidden = false;
    doneBtn.disabled = donePending;
    doneBtn.textContent = donePending ? "Sendt" : "Udført";
    actions.hidden = false;
  }

  function render() {
    syncScreens();
    renderPin();
    renderStatus();
    renderFilters();
    renderList();
    if (state.view === "detail") renderDetail();
  }

  function openDetail(detail) {
    state.detail = detail;
    state.view = "detail";
    closeSheet();
    render();
    window.scrollTo(0, 0);
  }

  function hintNode() {
    return el("p", { class: "hint", text: "Du kan diktere med mikrofonen på tastaturet." });
  }

  function sheetActions(cancelLabel, goLabel, onGo) {
    var row = el("div", { class: "sheet-actions" });
    var cancel = el("button", { type: "button", class: "btn-ghost", text: cancelLabel });
    var go = el("button", { type: "button", class: "btn-go", id: "sheet-go", text: goLabel });
    cancel.addEventListener("click", closeSheet);
    go.addEventListener("click", onGo);
    row.append(cancel, go);
    return row;
  }

  function openSheet(kind) {
    state.sheet = kind;
    var title = $("sheet-title");
    var body = $("sheet-body");
    body.replaceChildren();
    if (kind === "image") {
      title.textContent = "Billede til #" + state.actionNr;
      var pick = el("button", { type: "button", class: "btn-go pick-btn", id: "f-pick", text: "Vælg billede" });
      var file = el("input", { id: "f-file", type: "file", accept: "image/*", hidden: true });
      var preview = el("div", { class: "preview-row", id: "f-preview", hidden: true });
      var img = el("img", { id: "f-preview-img", alt: "Forhåndsvisning" });
      var remove = el("button", { type: "button", class: "btn-ghost", id: "f-remove", text: "Fjern" });
      preview.append(img, remove);
      pick.addEventListener("click", function () { file.click(); });
      file.addEventListener("change", function () {
        var chosen = file.files && file.files[0];
        file.value = "";
        if (!chosen) return;
        prepareTodoImage(chosen).then(function (packed) {
          clearDraft();
          state.draftImage = packed;
          img.src = packed.previewUrl;
          preview.hidden = false;
          sheetError("");
        }).catch(function () {
          sheetError("Billedet kunne ikke bruges. Vælg et mindre JPEG, PNG eller WebP.");
        });
      });
      remove.addEventListener("click", function () {
        clearDraft();
        preview.hidden = true;
        img.removeAttribute("src");
      });
      body.append(
        pick,
        file,
        preview,
        el("label", { for: "f-caption", text: "Billedtekst (valgfri)" }),
        el("textarea", { id: "f-caption", lang: "da", maxlength: "500", placeholder: "Kort tekst til billedet" }),
        el("p", { id: "sheet-error", class: "sheet-error", hidden: true }),
        sheetActions("Annuller", "Send billede", submitImage)
      );
    } else if (kind === "note") {
      title.textContent = "Note til #" + state.actionNr;
      body.append(
        el("label", { for: "f-text", text: "Note" }),
        el("textarea", {
          id: "f-text",
          lang: "da",
          maxlength: "4000",
          placeholder: "Skriv eller dikter med mikrofonen på tastaturet.",
        }),
        hintNode(),
        el("p", { id: "sheet-error", class: "sheet-error", hidden: true }),
        sheetActions("Annuller", "Send note", submitNote)
      );
      requestAnimationFrame(function () {
        var field = $("f-text");
        if (field) field.focus();
      });
    } else if (kind === "new") {
      title.textContent = "Ny to-do";
      clearDraft();
      var pri = el("div", { class: "pri", role: "radiogroup", "aria-label": "Prioritet" });
      ["P1", "P2", "P3"].forEach(function (p) {
        pri.append(el("button", {
          type: "button",
          class: p === "P2" ? "pri-btn is-on" : "pri-btn",
          "data-p": p,
          role: "radio",
          "aria-checked": p === "P2" ? "true" : "false",
          text: p,
        }));
      });
      pri.addEventListener("click", function (e) {
        var b = e.target.closest("button");
        if (!b) return;
        Array.prototype.forEach.call(pri.querySelectorAll("button"), function (btn) {
          var on = btn === b;
          btn.classList.toggle("is-on", on);
          btn.setAttribute("aria-checked", on ? "true" : "false");
        });
      });
      body.append(
        imagePickerBlock(),
        el("label", { for: "f-text", text: "Hvad skal gøres?" }),
        el("textarea", {
          id: "f-text",
          lang: "da",
          maxlength: "2000",
          placeholder: "Skriv eller dikter med mikrofonen på tastaturet.",
        }),
        hintNode(),
        el("label", { for: "f-date", text: "Frist (valgfri)" }),
        el("input", { id: "f-date", type: "date" }),
        el("p", { class: "field-label", text: "Prioritet" }),
        pri,
        el("p", { id: "sheet-error", class: "sheet-error", hidden: true }),
        sheetActions("Annuller", "Send til To Do", submitNew)
      );
    }
    $("sheet").hidden = false;
    document.body.classList.add("sheet-open");
    liftSheet();
  }

  function closeSheet() {
    state.sheet = null;
    $("sheet").hidden = true;
    document.body.classList.remove("sheet-open");
    var body = $("sheet-body");
    if (body) body.replaceChildren();
    liftSheet();
  }

  function sheetError(message) {
    var err = $("sheet-error");
    if (!err) return;
    err.hidden = !message;
    err.textContent = message || "";
  }

  function loadImageElement(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("billede")); };
      img.src = url;
    });
  }

  function drawScaled(img, maxSide) {
    var longest = Math.max(img.width, img.height) || 1;
    var scale = Math.min(1, maxSide / longest);
    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function canvasBlob(canvas, mime, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (!blob) reject(new Error("blob"));
        else resolve(blob);
      }, mime, quality);
    });
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var s = String(reader.result || "");
        var i = s.indexOf(",");
        resolve(i >= 0 ? s.slice(i + 1) : s);
      };
      reader.onerror = function () { reject(reader.error); };
      reader.readAsDataURL(blob);
    });
  }

  function resizeLogo(file) {
    var mime = file.type === "image/png" || file.type === "image/webp" || file.type === "image/jpeg" ? file.type : "image/jpeg";
    return loadImageElement(file).then(function (img) {
      return canvasBlob(drawScaled(img, 512), mime, 0.85);
    });
  }

  function prepareTodoImage(file) {
    var steps = [
      { side: 1280, q: 0.7 },
      { side: 1280, q: 0.6 },
      { side: 1280, q: 0.5 },
      { side: 1024, q: 0.7 },
      { side: 1024, q: 0.6 },
      { side: 1024, q: 0.5 },
    ];
    return loadImageElement(file).then(function (img) {
      var index = 0;
      var best = null;
      function next() {
        if (index >= steps.length) return best;
        var step = steps[index++];
        return canvasBlob(drawScaled(img, step.side), "image/jpeg", step.q).then(function (blob) {
          best = blob;
          if (blob.size <= 350 * 1024) return blob;
          return next();
        });
      }
      return next();
    }).then(function (blob) {
      if (!blob || blob.size > 4 * 1024 * 1024) throw new Error("stor");
      return blobToBase64(blob).then(function (data) {
        return { data: data, mime: "image/jpeg", previewUrl: URL.createObjectURL(blob) };
      });
    });
  }

  function clearDraft() {
    if (state.draftImage && state.draftImage.previewUrl) URL.revokeObjectURL(state.draftImage.previewUrl);
    state.draftImage = null;
  }

  function imagePickerBlock() {
    var pick = el("button", { type: "button", class: "btn-go pick-btn", text: "Tilføj billede" });
    var file = el("input", { type: "file", accept: "image/*", hidden: true });
    var preview = el("div", { class: "preview-row", hidden: true });
    var img = el("img", { alt: "Forhåndsvisning" });
    var remove = el("button", { type: "button", class: "btn-ghost", text: "Fjern" });
    preview.append(img, remove);
    pick.addEventListener("click", function () { file.click(); });
    file.addEventListener("change", function () {
      var chosen = file.files && file.files[0];
      file.value = "";
      if (!chosen) return;
      prepareTodoImage(chosen).then(function (packed) {
        clearDraft();
        state.draftImage = packed;
        img.src = packed.previewUrl;
        preview.hidden = false;
        sheetError("");
      }).catch(function () {
        sheetError("Billedet kunne ikke bruges. Vælg et mindre JPEG, PNG eller WebP.");
      });
    });
    remove.addEventListener("click", function () {
      clearDraft();
      preview.hidden = true;
      img.removeAttribute("src");
    });
    var wrap = el("div");
    wrap.append(pick, file, preview);
    return wrap;
  }

  function showLogoBlob(blob) {
    if (state.logoUrl) URL.revokeObjectURL(state.logoUrl);
    state.logoUrl = URL.createObjectURL(blob);
    Array.prototype.forEach.call(document.querySelectorAll(".logo-img"), function (img) {
      img.src = state.logoUrl;
      img.hidden = false;
    });
    Array.prototype.forEach.call(document.querySelectorAll(".logo-label"), function (node) {
      node.textContent = "Skift logo";
    });
  }

  function loadStoredLogo() {
    return idbGet("logo").then(function (blob) {
      if (blob && blob.size) showLogoBlob(blob);
    }).catch(function () { return null; });
  }

  function toggleFold(nr) {
    var key = String(nr);
    state.openCards[key] = !state.openCards[key];
    renderList();
  }

  function hydrateThumbs(root) {
    if (!root) return;
    Array.prototype.forEach.call(root.querySelectorAll("img[data-src-id]"), function (img) {
      var id = img.getAttribute("data-src-id");
      loadTodoImage(id).then(function (url) {
        if (img.isConnected) img.src = url;
      }).catch(function () {});
    });
  }

  function loadTodoImage(id) {
    if (imageUrls[id]) return Promise.resolve(imageUrls[id]);
    var key = "/ole-todo/image-cache/" + encodeURIComponent(id);
    return caches.open("ole-todo-images-v1").then(function (cache) {
      return cache.match(key).then(function (hit) {
        if (hit) return hit.blob();
        return api({ action: "image", id: id }).then(function (blob) {
          var copy = blob.slice(0, blob.size, blob.type || "image/jpeg");
          return cache.put(key, new Response(copy, { headers: { "Content-Type": blob.type || "image/jpeg" } })).catch(function () {}).then(function () {
            return blob;
          });
        });
      });
    }).then(function (blob) {
      var url = URL.createObjectURL(blob);
      imageUrls[id] = url;
      return url;
    });
  }

  function openLightbox(id, alt) {
    var box = $("lightbox");
    var img = $("lightbox-img");
    img.alt = alt || "Billede";
    img.removeAttribute("src");
    box.hidden = false;
    loadTodoImage(id).then(function (url) {
      if (!box.hidden) img.src = url;
    }).catch(function () {});
  }

  function closeLightbox() {
    $("lightbox").hidden = true;
    $("lightbox-img").removeAttribute("src");
  }

  function hasPendingDone(nr) {
    nr = Number(nr);
    if (!nr) return false;
    var local = state.queue.some(function (q) {
      return q && q.kind === "udfoert" && Number(q.nr) === nr && q.status !== "rejected";
    });
    if (local) return true;
    var server = (state.data && state.data.pending) || [];
    return server.some(function (p) {
      return p && p.kind === "udfoert" && Number(p.nr) === nr && p.status === "pending";
    });
  }

  function markDone(nr) {
    if (nr == null) nr = state.actionNr;
    nr = Number(nr);
    if (!nr) return;
    if (hasPendingDone(nr)) return;
    state.actionNr = nr;
    enqueue({ kind: "udfoert", nr: nr, text: "Udført" });
  }

  function openNote(nr) {
    state.actionNr = Number(nr);
    openSheet("note");
  }

  function openImage(nr) {
    state.actionNr = Number(nr);
    clearDraft();
    openSheet("image");
  }

  function submitNote() {
    var nr = state.actionNr;
    if (nr == null) return;
    var text = ($("f-text").value || "").trim();
    if (!text) {
      sheetError("Skriv en note.");
      var field = $("f-text");
      if (field) field.focus();
      return;
    }
    var go = $("sheet-go");
    if (go) go.disabled = true;
    closeSheet();
    enqueue({ kind: "note", nr: nr, text: text });
  }

  function submitImage() {
    var nr = state.actionNr;
    if (nr == null) return;
    if (!state.draftImage) {
      sheetError("Vælg et billede.");
      return;
    }
    var caption = ($("f-caption") && $("f-caption").value || "").trim();
    var image = { data: state.draftImage.data, mime: state.draftImage.mime };
    var go = $("sheet-go");
    if (go) go.disabled = true;
    clearDraft();
    closeSheet();
    enqueue({ kind: "billede", nr: nr, text: caption, image: image });
  }

  function submitNew() {
    var text = ($("f-text").value || "").trim();
    var deadline = $("f-date").value || "";
    var priBtn = document.querySelector("#sheet-body .pri-btn.is-on");
    var priority = priBtn ? priBtn.getAttribute("data-p") : "P2";
    if (!text) {
      sheetError("Skriv hvad der skal gøres.");
      var field = $("f-text");
      if (field) field.focus();
      return;
    }
    var image = state.draftImage ? { data: state.draftImage.data, mime: state.draftImage.mime } : null;
    var go = $("sheet-go");
    if (go) go.disabled = true;
    clearDraft();
    closeSheet();
    state.view = "list";
    state.detail = null;
    enqueue({ kind: "ny", nr: null, text: text, deadline: deadline || null, priority: priority, image: image });
    window.scrollTo(0, 0);
  }

  function liftSheet() {
    var sheet = document.querySelector(".sheet");
    if (!sheet) return;
    if (!state.sheet) {
      sheet.style.marginBottom = "";
      sheet.style.maxHeight = "";
      return;
    }
    var vv = window.visualViewport;
    if (!vv) return;
    var overlap = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    sheet.style.marginBottom = overlap ? overlap + "px" : "";
    sheet.style.maxHeight = Math.max(280, vv.height - 8) + "px";
  }

  $("pin-keys").addEventListener("click", function (e) {
    var btn = e.target.closest("button");
    if (!btn) return;
    pressPin(btn.getAttribute("data-k"));
  });

  document.addEventListener("keydown", function (e) {
    if (state.view !== "pin") {
      if (e.key === "Escape" && state.sheet) closeSheet();
      return;
    }
    if (state.checking) return;
    if (e.key >= "0" && e.key <= "9") pressPin(e.key);
    else if (e.key === "Backspace") { e.preventDefault(); pressPin("bs"); }
    else if (e.key === "Enter") pressPin("ok");
  });

  $("btn-refresh").addEventListener("click", function () { refreshSafe(); });
  $("filters").addEventListener("click", function (e) {
    var btn = e.target.closest("button");
    if (!btn) return;
    state.filter = btn.getAttribute("data-filter");
    renderFilters();
    renderList();
  });
  $("q").addEventListener("input", function (e) {
    state.query = e.target.value;
    renderList();
  });
  $("list").addEventListener("click", function (e) {
    var card = e.target.closest(".card");
    if (!card) return;
    var act = e.target.closest("[data-act]");
    if (act) {
      var name = act.getAttribute("data-act");
      if (name === "thumb") {
        openLightbox(act.getAttribute("data-id"), act.querySelector("img") && act.querySelector("img").alt);
        return;
      }
      var nr = Number(card.getAttribute("data-nr"));
      if (name === "fold") toggleFold(nr);
      else if (name === "note") openNote(nr);
      else if (name === "image") openImage(nr);
      else if (name === "done") {
        if (act.disabled) return;
        markDone(nr);
      }
      return;
    }
    if (card.getAttribute("data-pending")) {
      openDetail({ type: "pending", id: card.getAttribute("data-pending") });
      return;
    }
    if (card.getAttribute("data-nr") && e.target.closest(".nr, .title, .chip, .deadline, .owner, .pic-count")) {
      openDetail({ type: "todo", nr: Number(card.getAttribute("data-nr")) });
    }
  });
  $("btn-add").addEventListener("click", function () { openSheet("new"); });
  $("btn-back").addEventListener("click", function () {
    state.view = "list";
    state.detail = null;
    closeSheet();
    render();
  });
  $("btn-done").addEventListener("click", function () {
    var todo = currentTodo();
    if (todo) markDone(todo.nr);
  });
  $("btn-note").addEventListener("click", function () {
    var todo = currentTodo();
    if (todo) openNote(todo.nr);
  });
  $("detail-body").addEventListener("click", function (e) {
    var act = e.target.closest("[data-act='thumb']");
    if (!act) return;
    openLightbox(act.getAttribute("data-id"), act.querySelector("img") && act.querySelector("img").alt);
  });
  document.addEventListener("click", function (e) {
    if (e.target.closest("[data-logo]")) $("logo-file").click();
  });
  $("logo-file").addEventListener("change", function () {
    var file = this.files && this.files[0];
    this.value = "";
    if (!file) return;
    resizeLogo(file).then(function (blob) {
      return idbSet("logo", blob).then(function () { return blob; });
    }).then(function (blob) {
      showLogoBlob(blob);
      var err = $("logo-error");
      if (err) err.hidden = true;
    }).catch(function () {
      var err = $("logo-error");
      if (!err) return;
      err.hidden = false;
      err.textContent = "Logoet kunne ikke gemmes. Prøv et mindre billede.";
    });
  });
  $("lightbox-close").addEventListener("click", closeLightbox);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !$("lightbox").hidden) closeLightbox();
  });

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", liftSheet);
    window.visualViewport.addEventListener("scroll", liftSheet);
  }

  var pullStart = null;
  var pullDy = 0;
  window.addEventListener("touchstart", function (e) {
    if (state.view !== "list" || state.sheet) return;
    if (window.scrollY > 8) return;
    if (e.target.closest("button, input, textarea, a")) return;
    pullStart = e.touches[0].clientY;
    pullDy = 0;
  }, { passive: true });
  window.addEventListener("touchmove", function (e) {
    if (pullStart == null) return;
    pullDy = e.touches[0].clientY - pullStart;
    var pull = $("pull");
    if (pullDy > 24 && window.scrollY <= 8) {
      pull.hidden = false;
      pull.textContent = pullDy > 72 ? "Slip for at opdatere" : "Træk ned for at opdatere";
    }
  }, { passive: true });
  window.addEventListener("touchend", function () {
    if (pullStart == null) return;
    var should = pullDy > 72 && state.view === "list";
    pullStart = null;
    pullDy = 0;
    $("pull").hidden = true;
    if (should) refreshSafe();
  });

  window.addEventListener("online", function () {
    if (!sessionPin || state.view === "pin") return;
    refreshSafe({ silent: true });
  });
  window.addEventListener("offline", function () {
    state.offline = true;
    renderStatus();
  });

  setInterval(function () {
    if (document.visibilityState !== "visible") return;
    if (state.view === "pin" || !sessionPin) return;
    refreshSafe({ silent: true });
  }, 60000);

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState !== "visible") return;
    if (state.view === "pin" || !sessionPin) return;
    refreshSafe({ silent: true });
  });

  if ("serviceWorker" in navigator && location.protocol.indexOf("http") === 0) {
    navigator.serviceWorker.register("/ole-todo/sw.js", { scope: "/ole-todo/" }).catch(function () {});
  }

  boot();
})();
