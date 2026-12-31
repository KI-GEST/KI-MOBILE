// Tests de l'appairage côté PC. Lancer avec : npm test (compile d'abord electron/)
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const WebSocket = require("ws");
const pairing = require("../dist-electron/pairing.js");
const { loadOrCreateIdentity } = require("../dist-electron/tls.js");
const { PairingServer } = require("../dist-electron/pairing-server.js");

const TEST_PORT = 18765;
const now = Date.now();
const offer = { host: "192.168.1.20", port: TEST_PORT, code: "123456", expiresAtMs: now + 60_000, certFingerprint: "" };

test("URI aller-retour et validation", () => {
  const fp = "ab".repeat(32);
  const o = { ...offer, certFingerprint: fp };
  assert.deepEqual(pairing.parsePairingUri(pairing.buildPairingUri(o)), o);
  assert.throws(() => pairing.parsePairingUri(pairing.buildPairingUri(o).replace("v=1", "v=9")), /version/);
  assert.throws(() => pairing.parsePairingUri(pairing.buildPairingUri(o).replace("123456", "12a456")), /code/);
  assert.throws(() => pairing.parsePairingUri(pairing.buildPairingUri(o).replace("192.168.1.20", "x.com/y")), /host/);
});

test("checkCode refuse code faux et offre expirée", () => {
  assert.equal(pairing.checkCode(offer, "123456", now), true);
  assert.equal(pairing.checkCode(offer, "123457", now), false);
  assert.equal(pairing.checkCode(offer, "123456", offer.expiresAtMs), false);
});

test("createOffer génère un code à 6 chiffres et une durée de 2 minutes", () => {
  const o = pairing.createOffer("10.0.0.2", TEST_PORT, "cd".repeat(32), 1_000);
  assert.match(o.code, /^\d{6}$/);
  assert.equal(o.expiresAtMs, 1_000 + pairing.PAIRING_TTL_MS);
});

let dir;
let identity;
let server;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "kimobile-"));
  identity = loadOrCreateIdentity(dir);
  server = new PairingServer({ port: TEST_PORT, cert: identity.cert, key: identity.key });
  await server.start("127.0.0.1");
});

after(async () => {
  await server.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

/**
 * Connexion wss qui épingle l'empreinte du certificat, comme le fera le téléphone.
 * La vérification se fait sur le certificat réel de la socket TLS, après le handshake.
 */
function connect(fingerprint, port = TEST_PORT) {
  const ws = new WebSocket(`wss://127.0.0.1:${port}`, { rejectUnauthorized: false });
  ws.on("upgrade", (res) => {
    const socket = res.socket;
    const fp = crypto.createHash("sha256").update(socket.getPeerCertificate(true).raw).digest("hex");
    if (fp !== fingerprint) {
      socket.destroy();
      ws.emit("error", new Error("empreinte inattendue"));
    }
  });
  return ws;
}

function pairWith(code, fingerprint = identity.fingerprint) {
  return new Promise((resolve, reject) => {
    const ws = connect(fingerprint);
    const messages = [];
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      messages.push(msg);
      // Le téléphone ferme la session après un refus ou une fois le hello reçu.
      if (msg.type === "hello" || (msg.type === "pair_result" && !msg.accepted)) ws.close();
    });
    ws.on("open", () => ws.send(JSON.stringify({ type: "pair", code })));
    ws.on("close", () => resolve(messages));
    ws.on("error", reject);
  });
}

test("code correct : appairage accepté puis code consommé", async () => {
  server.setOffer({ ...offer, certFingerprint: identity.fingerprint });
  const messages = await pairWith("123456");
  assert.equal(messages[0].type, "pair_result");
  assert.equal(messages[0].accepted, true);
  assert.match(messages[0].token, /^[0-9a-f]{64}$/);
  assert.equal(messages[1].type, "hello");

  const again = await pairWith("123456");
  assert.equal(again[0].accepted, false);
});

test("mauvaise empreinte : la connexion est refusée avant l'envoi du code", async () => {
  server.setOffer({ ...offer, certFingerprint: identity.fingerprint });
  const ws = connect("00".repeat(32));
  const err = await new Promise((resolve, reject) => {
    ws.on("error", resolve);
    ws.on("open", () => reject(new Error("connexion acceptée à tort")));
  });
  assert.match(err.message, /empreinte inattendue/);
});

test("après trois codes faux, l'offre est annulée", async () => {
  server.setOffer({ ...offer, certFingerprint: identity.fingerprint });
  for (let i = 0; i < 3; i++) {
    const [result] = await pairWith("000000");
    assert.equal(result.accepted, false);
  }
  const [result] = await pairWith("123456");
  assert.equal(result.accepted, false);
});

test("statut envoyé après appairage : transmis au PC, messages invalides ignorés", async () => {
  const port = TEST_PORT + 1;
  const received = [];
  const srv = new PairingServer({
    port,
    cert: identity.cert,
    key: identity.key,
    onStatus: (status) => received.push(status),
  });
  await srv.start("127.0.0.1");
  try {
    srv.setOffer({ ...offer, port, certFingerprint: identity.fingerprint });
    await new Promise((resolve, reject) => {
      const ws = connect(identity.fingerprint, port);
      ws.on("error", reject);
      ws.on("open", () => ws.send(JSON.stringify({ type: "pair", code: "123456" })));
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type !== "hello") return;
        // Statut invalide (batterie hors bornes) : doit être ignoré.
        ws.send(JSON.stringify({ type: "status", battery_percent: 250, storage_used_gb: 1, storage_total_gb: 2, wifi_connected: true, bluetooth_enabled: true }));
        ws.send(JSON.stringify({ type: "status", battery_percent: 55, storage_used_gb: 10, storage_total_gb: 64, wifi_connected: true, bluetooth_enabled: false }));
        const started = Date.now();
        const wait = setInterval(() => {
          if (received.length > 0 || Date.now() - started > 3000) {
            clearInterval(wait);
            ws.close();
            resolve();
          }
        }, 20);
      });
    });
  } finally {
    await srv.stop();
  }
  assert.equal(received.length, 1);
  assert.equal(received[0].battery_percent, 55);
  assert.equal(received[0].bluetooth_enabled, false);
});

/** Échange une suite de messages sur une connexion pinnée, et renvoie les réponses reçues. */
function exchange(port, messages, expectReplies = 2) {
  return new Promise((resolve, reject) => {
    const ws = connect(identity.fingerprint, port);
    const replies = [];
    ws.on("error", reject);
    ws.on("open", () => messages.forEach((m) => ws.send(JSON.stringify(m))));
    ws.on("message", (raw) => {
      replies.push(JSON.parse(raw.toString()));
      if (replies.length >= expectReplies) {
        ws.close();
        resolve(replies);
      }
    });
    ws.on("close", () => resolve(replies));
  });
}

test("jeton d'appareil : reconnexion, refus d'un faux jeton, persistance, révocation", async () => {
  const port = TEST_PORT + 2;
  const devicesFile = path.join(dir, "devices.json");
  let srv = new PairingServer({ port, cert: identity.cert, key: identity.key, devicesFile });
  await srv.start("127.0.0.1");
  let token;
  try {
    srv.setOffer({ ...offer, port, certFingerprint: identity.fingerprint });
    const first = await exchange(port, [{ type: "pair", code: "123456" }]);
    assert.equal(first[0].accepted, true);
    token = first[0].token;
    assert.match(token, /^[0-9a-f]{64}$/);

    const bad = await exchange(port, [{ type: "resume", token: "00".repeat(32) }], 1);
    assert.equal(bad[0].accepted, false);

    const ok = await exchange(port, [{ type: "resume", token }]);
    assert.equal(ok[0].type, "resume_result");
    assert.equal(ok[0].accepted, true);
    assert.equal(ok[1].type, "hello");
  } finally {
    await srv.stop();
  }

  // Redémarrage : le jeton doit rester valable.
  srv = new PairingServer({ port, cert: identity.cert, key: identity.key, devicesFile });
  assert.equal(srv.hasTrustedDevices(), true);
  await srv.start("127.0.0.1");
  try {
    const again = await exchange(port, [{ type: "resume", token }]);
    assert.equal(again[0].accepted, true);

    srv.forgetAll();
    const revoked = await exchange(port, [{ type: "resume", token }], 1);
    assert.equal(revoked[0].accepted, false);
  } finally {
    await srv.stop();
  }
});

test("notification reçue après appairage : transmise, champs bornés", async () => {
  const port = TEST_PORT + 3;
  const received = [];
  const srv = new PairingServer({
    port,
    cert: identity.cert,
    key: identity.key,
    onNotification: (n) => received.push(n),
  });
  await srv.start("127.0.0.1");
  try {
    srv.setOffer({ ...offer, port, certFingerprint: identity.fingerprint });
    const longBody = "x".repeat(900);
    const replies = await exchange(port, [
      { type: "pair", code: "123456" },
      { type: "notification", app: "SMS", title: "+33 6", body: longBody, timestamp_ms: 42 },
      { type: "notification", title: "incomplète" },
    ], 2);
    assert.equal(replies[0].accepted, true);
    const started = Date.now();
    while (received.length === 0 && Date.now() - started < 3000) {
      await new Promise((r) => setTimeout(r, 20));
    }
  } finally {
    await srv.stop();
  }
  assert.equal(received.length, 1);
  assert.equal(received[0].app, "SMS");
  assert.equal(received[0].body.length, 500);
  assert.equal(received[0].timestamp_ms, 42);
});

test("filtre : liste envoyée à la connexion, sources signalées, notifications bloquées sans autorisation", async () => {
  const port = TEST_PORT + 4;
  const sources = [];
  const received = [];
  const srv = new PairingServer({
    port,
    cert: identity.cert,
    key: identity.key,
    onAppSource: (s) => sources.push(s),
    onNotification: (n) => received.push(n),
  });
  await srv.start("127.0.0.1");
  try {
    srv.setAllowedPackages(["com.android.mms"]);
    srv.setOffer({ ...offer, port, certFingerprint: identity.fingerprint });
    const replies = await exchange(port, [
      { type: "pair", code: "123456" },
      { type: "app_source", package: "com.whatsapp", app: "WhatsApp" },
    ], 3);
    assert.equal(replies[0].accepted, true);
    assert.equal(replies[2].type, "notification_filter");
    assert.deepEqual(replies[2].allowed_packages, ["com.android.mms"]);
    const started = Date.now();
    while (sources.length === 0 && Date.now() - started < 3000) {
      await new Promise((r) => setTimeout(r, 20));
    }
  } finally {
    await srv.stop();
  }
  assert.equal(sources.length, 1);
  assert.equal(sources[0].package, "com.whatsapp");
  assert.equal(received.length, 0);
});

test("annonce DNS-SD : type et empreinte dans les TXT", () => {
  const { buildAdvertisement } = require("../dist-electron/discovery.js");
  const fp = "AB".repeat(32);
  const ad = buildAdvertisement(8765, fp);
  assert.equal(ad.type, "kimobile");
  assert.equal(ad.port, 8765);
  assert.equal(ad.txt.fp, fp.toLowerCase());
  assert.equal(ad.txt.v, "1");
});

test("ping/pong : le PC mesure la latence et répond aux pings du téléphone", async () => {
  const port = TEST_PORT + 5;
  const latencies = [];
  const srv = new PairingServer({
    port,
    cert: identity.cert,
    key: identity.key,
    pingIntervalMs: 40,
    onLatency: (ms) => latencies.push(ms),
  });
  await srv.start("127.0.0.1");
  try {
    srv.setOffer({ ...offer, port, certFingerprint: identity.fingerprint });
    await new Promise((resolve, reject) => {
      let phonePingSent = false;
      const ws = connect(identity.fingerprint, port);
      ws.on("error", reject);
      ws.on("open", () => ws.send(JSON.stringify({ type: "pair", code: "123456" })));
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === "ping") {
          ws.send(JSON.stringify({ type: "pong", id: msg.id }));
          if (!phonePingSent) {
            phonePingSent = true;
            ws.send(JSON.stringify({ type: "ping", id: 777 }));
          }
        } else if (msg.type === "pong" && msg.id === 777) {
          ws.close();
          resolve();
        }
      });
    });
  } finally {
    await srv.stop();
  }
  assert.ok(latencies.length >= 1);
  assert.ok(latencies.every((ms) => ms >= 0 && ms < 5000));
});

test("filtre côté PC : une notification d'un package non autorisé n'est pas transmise", async () => {
  const port = TEST_PORT + 6;
  const received = [];
  const srv = new PairingServer({
    port,
    cert: identity.cert,
    key: identity.key,
    onNotification: (n) => received.push(n),
  });
  await srv.start("127.0.0.1");
  try {
    srv.setAllowedPackages(["com.android.mms"]);
    srv.setOffer({ ...offer, port, certFingerprint: identity.fingerprint });
    await new Promise((resolve, reject) => {
      const ws = connect(identity.fingerprint, port);
      ws.on("error", reject);
      ws.on("open", () => ws.send(JSON.stringify({ type: "pair", code: "123456" })));
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type !== "notification_filter") return;
        ws.send(JSON.stringify({ type: "notification", package: "com.whatsapp", app: "WhatsApp", title: "T", body: "secret", timestamp_ms: 1 }));
        ws.send(JSON.stringify({ type: "notification", package: "com.android.mms", app: "SMS", title: "T", body: "ok", timestamp_ms: 2 }));
        setTimeout(() => {
          ws.close();
          resolve();
        }, 100);
      });
    });
  } finally {
    await srv.stop();
  }
  assert.equal(received.length, 1);
  assert.equal(received[0].package, "com.android.mms");
});

test("notifications all : toutes les applications sont transmises sans liste d'autorisation", async () => {
  const port = TEST_PORT + 20;
  const received = [];
  const srv = new PairingServer({
    port,
    cert: identity.cert,
    key: identity.key,
    onNotification: (n) => received.push(n),
  });
  await srv.start("127.0.0.1");
  try {
    srv.setNotificationsAll(true);
    srv.setOffer({ ...offer, port, certFingerprint: identity.fingerprint });
    await new Promise((resolve, reject) => {
      const ws = connect(identity.fingerprint, port);
      ws.on("error", reject);
      ws.on("open", () => ws.send(JSON.stringify({ type: "pair", code: "123456" })));
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type !== "notification_filter") return;
        assert.equal(msg.notification_all, true);
        ws.send(JSON.stringify({ type: "notification", package: "com.whatsapp", app: "WhatsApp", title: "T", body: "bonjour", timestamp_ms: 1 }));
        ws.send(JSON.stringify({ type: "notification", package: "com.google.android.gm", app: "Gmail", title: "T2", body: "mail", timestamp_ms: 2 }));
        setTimeout(() => {
          ws.close();
          resolve();
        }, 100);
      });
    });
  } finally {
    await srv.stop();
  }
  assert.equal(received.length, 2);
  assert.deepEqual(received.map((n) => n.package).sort(), ["com.google.android.gm", "com.whatsapp"]);
});

test("SMS : désactivé par défaut, puis historique et nouveau SMS bornés", async () => {
  const port = TEST_PORT + 7;
  const received = [];
  const srv = new PairingServer({ port, cert: identity.cert, key: identity.key, onSms: (s) => received.push(s) });
  await srv.start("127.0.0.1");
  try {
    srv.setOffer({ ...offer, port, certFingerprint: identity.fingerprint });
    await new Promise((resolve, reject) => {
      let step = 0;
      const ws = connect(identity.fingerprint, port);
      ws.on("error", reject);
      ws.on("open", () => ws.send(JSON.stringify({ type: "pair", code: "123456" })));
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type !== "sms_sync") return;
        if (step === 0) {
          assert.equal(msg.enabled, false);
          ws.send(JSON.stringify({ type: "sms_message", id: 1, thread_id: 1, address: "+336", body: "bloqué", timestamp_ms: 1, outgoing: false }));
          step = 1;
          // Laisse le serveur traiter le message avant d'activer l'accès.
          setTimeout(() => srv.setSmsEnabled(true), 50);
        } else if (step === 1) {
          assert.equal(msg.enabled, true);
          ws.send(JSON.stringify({
            type: "sms_history",
            messages: [
              { id: 2, thread_id: 1, address: "+336", body: "x".repeat(1200), timestamp_ms: 2, outgoing: false },
              { id: 3, thread_id: "invalide", address: "+336", body: "ignoré", timestamp_ms: 3, outgoing: false },
            ],
          }));
          setTimeout(() => {
            ws.close();
            resolve();
          }, 100);
        }
      });
    });
  } finally {
    await srv.stop();
  }
  assert.equal(received.length, 1);
  assert.equal(received[0].body.length, 1000);
  assert.equal(received[0].address, "+336");
});

test("SMS : demande d'envoi du PC au téléphone et résultat renvoyé", async () => {
  const port = TEST_PORT + 8;
  const results = [];
  const srv = new PairingServer({ port, cert: identity.cert, key: identity.key, onSmsResult: (r) => results.push(r) });
  await srv.start("127.0.0.1");
  try {
    srv.setSmsEnabled(true);
    srv.setOffer({ ...offer, port, certFingerprint: identity.fingerprint });
    await new Promise((resolve, reject) => {
      const ws = connect(identity.fingerprint, port);
      ws.on("error", reject);
      ws.on("open", () => ws.send(JSON.stringify({ type: "pair", code: "123456" })));
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === "sms_sync" && msg.enabled) {
          assert.equal(srv.sendSms(99, "+33612345678", "Bonjour"), true);
        } else if (msg.type === "sms_send") {
          assert.equal(msg.id, 99);
          assert.equal(msg.address, "+33612345678");
          assert.equal(msg.body, "Bonjour");
          ws.send(JSON.stringify({ type: "sms_result", id: msg.id, ok: true }));
          setTimeout(() => {
            ws.close();
            resolve();
          }, 50);
        }
      });
    });
  } finally {
    await srv.stop();
  }
  assert.equal(results.length, 1);
  assert.equal(results[0].id, 99);
  assert.equal(results[0].ok, true);
});

/** Promesse avec délai de sécurité : évite qu'un test reste bloqué sur une attente réseau. */
function gate(timeoutMs = 5_000) {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  const timer = setTimeout(() => reject(new Error("délai dépassé")), timeoutMs);
  return {
    promise,
    done: (value) => { clearTimeout(timer); resolve(value); },
    fail: (err) => { clearTimeout(timer); reject(err); },
  };
}

test("fichiers : PC → téléphone, blocs, nom assaini et empreinte SHA-256", async () => {
  const port = TEST_PORT + 9;
  const results = [];
  const data = Buffer.from("Contenu de test".repeat(5_000)); // > 32 Kio, plusieurs blocs
  const sha256 = crypto.createHash("sha256").update(data).digest("hex");
  const g = gate();
  const srv = new PairingServer({
    port,
    cert: identity.cert,
    key: identity.key,
    onFileResult: (r) => { results.push(r); g.done(); },
  });
  await srv.start("127.0.0.1");
  let ws;
  try {
    srv.setOffer({ ...offer, port, certFingerprint: identity.fingerprint });
    ws = connect(identity.fingerprint, port);
    ws.on("error", g.fail);
    ws.on("open", () => ws.send(JSON.stringify({ type: "pair", code: "123456" })));
    let id = null;
    const chunks = [];
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "file_offer") {
        id = msg.id;
        assert.equal(msg.name, "rapport_final_.txt");
        assert.equal(msg.size, data.length);
        assert.equal(msg.sha256, sha256);
        ws.send(JSON.stringify({ type: "file_accept", id, accepted: true }));
      } else if (msg.type === "file_chunk") {
        assert.equal(msg.id, id);
        assert.equal(msg.seq, chunks.length);
        chunks.push(Buffer.from(msg.data, "base64"));
        if (chunks.reduce((n, c) => n + c.length, 0) === data.length) {
          assert.deepEqual(Buffer.concat(chunks), data);
          ws.send(JSON.stringify({ type: "file_result", id, ok: true }));
        }
      }
    });
    setTimeout(() => {
      const sent = srv.sendFile("C:\\Users\\bob\\..\\rapport:final?.txt", data, "text/plain");
      if (!sent) g.fail(new Error("sendFile a échoué"));
    }, 30);
    await g.promise;
  } finally {
    ws?.close();
    await srv.stop();
  }
  assert.equal(results.length, 1);
  assert.equal(results[0].ok, true);
});

test("fichiers : refus du téléphone sans envoi de blocs", async () => {
  const port = TEST_PORT + 10;
  const results = [];
  let chunks = 0;
  const g = gate();
  const srv = new PairingServer({
    port, cert: identity.cert, key: identity.key,
    onFileResult: (r) => { results.push(r); g.done(); },
  });
  await srv.start("127.0.0.1");
  let ws;
  try {
    srv.setOffer({ ...offer, port, certFingerprint: identity.fingerprint });
    ws = connect(identity.fingerprint, port);
    ws.on("error", g.fail);
    ws.on("open", () => ws.send(JSON.stringify({ type: "pair", code: "123456" })));
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "file_offer") {
        setTimeout(() => ws.send(JSON.stringify({ type: "file_accept", id: msg.id, accepted: false })), 20);
      } else if (msg.type === "file_chunk") {
        chunks++;
      }
    });
    setTimeout(() => srv.sendFile("note.txt", Buffer.from("secret")), 30);
    await g.promise;
  } finally {
    ws?.close();
    await srv.stop();
  }
  assert.equal(chunks, 0);
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /refusé/);
});

test("fichiers : téléphone → PC, réception vérifiée et confirmation", async () => {
  const port = TEST_PORT + 11;
  const received = [];
  const data = Buffer.from("Fichier du téléphone\n".repeat(3_000));
  const sha256 = crypto.createHash("sha256").update(data).digest("hex");
  const g = gate();
  let confirmed = false;
  const srv = new PairingServer({
    port,
    cert: identity.cert,
    key: identity.key,
    onFileOffer: (offer) => srv.respondToFile(offer.id, true),
    onFileReceived: (file) => {
      received.push(file);
      srv.completeReceive(file.id, true);
    },
  });
  await srv.start("127.0.0.1");
  let ws;
  try {
    srv.setOffer({ ...offer, port, certFingerprint: identity.fingerprint });
    ws = connect(identity.fingerprint, port);
    ws.on("error", g.fail);
    ws.on("open", () => ws.send(JSON.stringify({ type: "pair", code: "123456" })));
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "file_accept" && msg.accepted) {
        for (let seq = 0; seq * 32 * 1024 < data.length; seq++) {
          const slice = data.subarray(seq * 32 * 1024, (seq + 1) * 32 * 1024);
          ws.send(JSON.stringify({ type: "file_chunk", id: msg.id, seq, data: slice.toString("base64") }));
        }
      } else if (msg.type === "file_result") {
        confirmed = msg.ok === true;
        g.done();
      }
    });
    setTimeout(() => {
      ws.send(JSON.stringify({
        type: "file_offer", id: 4242, name: "/sdcard/Download/photo:1.jpg",
        size: data.length, mime: "image/jpeg", sha256,
      }));
    }, 30);
    await g.promise;
  } finally {
    ws?.close();
    await srv.stop();
  }
  assert.equal(confirmed, true);
  assert.equal(received.length, 1);
  assert.equal(received[0].name, "photo_1.jpg");
  assert.deepEqual(received[0].data, data);
});

test("fichiers : une empreinte SHA-256 incorrecte est rejetée", async () => {
  const port = TEST_PORT + 12;
  const received = [];
  const results = [];
  const g = gate();
  const srv = new PairingServer({
    port,
    cert: identity.cert,
    key: identity.key,
    onFileOffer: (offer) => srv.respondToFile(offer.id, true),
    onFileReceived: (f) => received.push(f),
    onFileResult: (r) => { results.push(r); g.done(); },
  });
  await srv.start("127.0.0.1");
  let ws;
  try {
    srv.setOffer({ ...offer, port, certFingerprint: identity.fingerprint });
    ws = connect(identity.fingerprint, port);
    ws.on("error", g.fail);
    ws.on("open", () => ws.send(JSON.stringify({ type: "pair", code: "123456" })));
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "file_accept" && msg.accepted) {
        ws.send(JSON.stringify({
          type: "file_chunk", id: msg.id, seq: 0,
          data: Buffer.from("autre contenu").toString("base64"),
        }));
      }
    });
    setTimeout(() => {
      ws.send(JSON.stringify({
        type: "file_offer", id: 4243, name: "piece.txt", size: 13,
        mime: "text/plain", sha256: "00".repeat(32),
      }));
    }, 30);
    await g.promise;
  } finally {
    ws?.close();
    await srv.stop();
  }
  assert.equal(received.length, 0);
  assert.match(results[0].error, /SHA-256/);
});

const { _internal: adbInternal } = require("../dist-electron/adb.js");

test("ADB : parse la sortie de `adb devices -l`", () => {
  const devices = adbInternal.parseDevices([
    "List of devices attached",
    "ABC123\tdevice usb:1-1 product:pixel model:Pixel_8 device:shiba transport_id:1",
    "DEF456\tunauthorized usb:1-2",
    "",
  ].join("\n"));
  assert.deepEqual(devices, [
    { serial: "ABC123", state: "device", model: "Pixel 8" },
    { serial: "DEF456", state: "unauthorized" },
  ]);
});

test("commande PC : message pc_command transmis au callback", async () => {
  const port = TEST_PORT + 13;
  const received = [];
  const results = [];
  const srv = new PairingServer({
    port,
    cert: identity.cert,
    key: identity.key,
    onPcCommand: (command, replyResult) => {
      received.push(command);
      replyResult(command === "lock", command === "lock" ? undefined : "refusé");
    },
  });
  await srv.start("127.0.0.1");
  let ws;
  try {
    srv.setOffer({ ...offer, port, certFingerprint: identity.fingerprint });
    const g = gate();
    ws = connect(identity.fingerprint, port);
    ws.on("error", g.fail);
    ws.on("open", () => ws.send(JSON.stringify({ type: "pair", code: "123456" })));
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "pc_command_result") {
        results.push(msg);
        if (results.length === 2) g.done();
      }
    });
    setTimeout(() => {
      ws.send(JSON.stringify({ type: "pc_command", command: "lock" }));
      ws.send(JSON.stringify({ type: "pc_command", command: "nope" }));
    }, 40);
    await g.promise;
  } finally {
    ws?.close();
    await srv.stop();
  }
  assert.deepEqual(received, ["lock", "nope"]);
  assert.equal(results[0].ok, true);
  assert.equal(results[0].command, "lock");
  assert.equal(results[1].ok, false);
  assert.equal(results[1].command, "nope");
});
