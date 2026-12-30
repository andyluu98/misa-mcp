// May chu gia lap eSign va WeSign, bam tai lieu MISA (duong dan, header, ten truong, ma 122, dang tra ve). Header hay body sai tai lieu => 400.
import "./no-network.js";
import http from "node:http";
import crypto from "node:crypto";

// Chung thu tu ky, chi dung cho kiem thu (khong kem khoa rieng).
export const CERTS = {
  a: "MIICuDCCAiGgAwIBAgIUBJ5m/2g3t4OG9Ng3YYPZZ63QcdwwDQYJKoZIhvcNAQELBQAwbTELMAkGA1UEBhMCVk4xIDAeBgNVBAoMF0PDlE5HIFRZIFRI4busIE5HSEnhu4ZNMRwwGgYDVQQDDBNOR1VZ4buETiBWxIJOIFRI4busMR4wHAYKCZImiZPyLGQBAQwOTVNUOjAxMDAwMDAwMDAwIBcNMjYwMTAxMDAwMDAwWhgPMjEyNjAxMDEwMDAwMDBaMG0xCzAJBgNVBAYTAlZOMSAwHgYDVQQKDBdDw5RORyBUWSBUSOG7rCBOR0hJ4buGTTEcMBoGA1UEAwwTTkdVWeG7hE4gVsSCTiBUSOG7rDEeMBwGCgmSJomT8ixkAQEMDk1TVDowMTAwMDAwMDAwMIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDFsM2a8PESNNK9HmZ5I3Go/1yelYlwPkltRxojK4+ps0AatVjTYHqdcKlFEIElEDGdKW5Dk67IFYgCEfsWWOpTUeGM1DjG+6s1BbnS1Ia5Lt9H0CGLg8OXVlJ4OADMjC7fJm6znRCH9V3YT7K2qUQE2nodOuMkImgJoCUUem7LuQIDAQABo1MwUTAdBgNVHQ4EFgQUSTDsQnQ69F53uvUbZuAMnQ4nQOgwHwYDVR0jBBgwFoAUSTDsQnQ69F53uvUbZuAMnQ4nQOgwDwYDVR0TAQH/BAUwAwEB/zANBgkqhkiG9w0BAQsFAAOBgQCBcUYf7v9gGMgY90ejbXXwNLOxibABATe+vMiSBEyDRXrVlleyu4rHTkvo6Bkd50JTlpIRgTddI++Uux9LNpWNNHmk2XZLNJqYggHVAOLK3Q+OSGFZE7DyZmL0XVQc7QurE4Djvqp2nvIrJFLXmMj3S831QUVYiFArW+AEt1faaw==", // CN=NGUYEN VAN THU, con han
  b: "MIICMjCCAZugAwIBAgIUGFjKmR7T3e455kNkz/46PoAPLewwDQYJKoZIhvcNAQELBQAwKjELMAkGA1UEBhMCVk4xGzAZBgNVBAMMElRS4bqmTiBUSOG7iiBN4bqqVTAgFw0yNjAxMDEwMDAwMDBaGA8yMTI2MDEwMTAwMDAwMFowKjELMAkGA1UEBhMCVk4xGzAZBgNVBAMMElRS4bqmTiBUSOG7iiBN4bqqVTCBnzANBgkqhkiG9w0BAQEFAAOBjQAwgYkCgYEA1sdSD6/lCFaSrY9dIf6UrWdvNu552uPhp8Db7y50shfzEgWk4kNngS2iTAkx/phUOSbc8VHcmblPxHizYXjcG79AJQBM+sCBmn9xoFWQWvGJxFWS3o9Ujh2GOuSzGL04ojt1OPji6vLxOvLCh7CO8uLxA6F3Di/9UQnMHx71hVUCAwEAAaNTMFEwHQYDVR0OBBYEFFz82NKK0ps+UVtj1YNfFqIsgV9zMB8GA1UdIwQYMBaAFFz82NKK0ps+UVtj1YNfFqIsgV9zMA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZIhvcNAQELBQADgYEAQwBBn6MXHiPZMvary3Hw/IR6KNV/Lzf2A6zzH5702F8RFrR+YkEPFaIz+l6genAQ3RLt9KBciR01MUfqkBY4zpJcgYT8jRwIDTIieGcjRSFU8MsB5R6pCPyjog5ANL5M/jE/tTI0X5IKMVLl+wFV0gXbvlAg3WCylipC/RhHTWg=", // CN=TRAN THI MAU, con han
  c: "MIICPDCCAaWgAwIBAgIUV488rFpTOz5J38uLm+K0hYZaSBMwDQYJKoZIhvcNAQELBQAwMDELMAkGA1UEBhMCVk4xITAfBgNVBAMMGENI4buoTkcgVEjGryBI4bq+VCBI4bqgTjAeFw0yMDAxMDEwMDAwMDBaFw0yMTAxMDEwMDAwMDBaMDAxCzAJBgNVBAYTAlZOMSEwHwYDVQQDDBhDSOG7qE5HIFRIxq8gSOG6vlQgSOG6oE4wgZ8wDQYJKoZIhvcNAQEBBQADgY0AMIGJAoGBANkTu2hLUlfjULLWdZEvx3lEkF8FIkp8A/6SBsufGgCtswZmAoACjEuYswKCUSxxgYI93L96qY3Ouo5aQFnbu80SKRTtRkdi63+/VlCmzz+mmSrooBvpaZSbDcYcY6T42bt0chIjFAGoclXHb4d73ZPl0zGA6Q+YHpzUG/bmiIwlAgMBAAGjUzBRMB0GA1UdDgQWBBRr3aL3Fl9GXy1PX3bcXsOBnoWj1DAfBgNVHSMEGDAWgBRr3aL3Fl9GXy1PX3bcXsOBnoWj1DAPBgNVHRMBAf8EBTADAQH/MA0GCSqGSIb3DQEBCwUAA4GBACHOfotstMgUFIVftzOp8x4eBZka8evgtUNCxwtH6I2GAAGvRpKg7Aa603Zkb1ypSNAO4viUoRmuC1LPksU//ylSOV/1Zhyeys46mVQWf64mfEMk67/Q43KuKOFGcE+aUEkt8swJO06rh9x6oIHt9z+GICzw+txiO49Ik5odMWOA", // het han 2021
};

const jwt = () => `eyJ${crypto.randomBytes(12).toString("hex")}.${crypto.randomBytes(24).toString("hex")}.${crypto.randomBytes(12).toString("hex")}`;
const b64 = (s) => Buffer.from(s).toString("base64");
const INFO = Buffer.from("3031300d060960864801650304020105000420", "hex");
const isB64 = (s) => typeof s === "string" && s.length > 0 && /^[A-Za-z0-9+/]+=*$/.test(s);

export async function startSignStub() {
  const S = {
    hits: [], secret: "cs-bi-mat-ky-so-1", weSecret: "cs-bi-mat-wesign-1",
    // Tai khoan eSign: otp = can ma xac thuc.
    users: { "an@thu.vn": { pw: "MatKhau@An-1", id: crypto.randomUUID(), otp: "482913", certs: [["key-an-0001", "a", "ACTIVE"]] }, "binh@thu.vn": { pw: "MatKhau@Binh-2", id: crypto.randomUUID(), certs: [["key-binh-0001", "b", "ACTIVE"], ["key-binh-0002", "a", "ACTIVE"], ["key-binh-0003", "c", "ACTIVE"], ["key-binh-0004", "a", "INACTIVE"]] } },
    es: new Map(), refresh: new Map(), hashed: new Map(), tx: new Map(), we: new Map(), weRefresh: new Map(), sids: new Map(), docs: new Map(),
    ttl: 2592000, phone: () => "PENDING", override: null, positions: "key",
  };
  const ok = (data) => ({ status: { type: "success", code: 200, message: "success", error: false, errorCode: 0 }, data });
  const no = (code, message) => ({ status: { type: "fail", code: 200, message, error: true, errorCode: code }, data: null });
  const issue = (name) => { const u = S.users[name], t = jwt(), r = jwt(); S.es.set(t, name); S.refresh.set(r, name); return { accessToken: jwt(), remoteSigningAccessToken: t, tokenType: "Bearer", expiresIn: S.ttl, refreshToken: r, user: { id: u.id, email: name, phoneNumber: "", firstName: "", lastName: "", username: name } }; };
  const weIssue = (name) => { const t = jwt(), r = `rf-${crypto.randomBytes(16).toString("hex")}`; S.we.set(t, name); S.weRefresh.set(r, name); return { accessToken: t, acccessExpAt: new Date(Date.now() + (S.weTtl ?? 3600e3)).toISOString(), refreshToken: r }; };
  const need = (c, m) => { if (!c) throw Object.assign(new Error(m), { bad: true }); };

  const route = (method, p, h, body, req) => {
    const key = `${method} ${p}`;
    if (p.startsWith("/esign/")) {
      need(h.clientid === "cid-es" && h.clientsecret === S.secret, "thieu ClientID/ClientSecret");
      const j = body.length ? JSON.parse(body) : {};
      if (key === "POST /esign/v1/auth/login-api") {
        const u = S.users[j.userName];
        if (!u || u.pw !== j.password) return no(100, `Sai tài khoản hoặc mật khẩu ${j.password}`);
        return u.otp ? { ...no(122, "Cần xác thực 2 lớp"), data: { default: { email: true, phoneNumber: false, appAuthenticator: false } } } : ok(issue(j.userName));
      }
      if (key === "POST /esign/v1/auth/two-factor-auth") { need([0, 1].includes(j.otpType) && typeof j.remember === "boolean", "otpType"); return S.users[j.userName]?.otp === j.code ? ok(issue(j.userName)) : no(123, `Mã ${j.code} không đúng`); }
      if (key === "POST /esign/v1/auth/resend-otp-auth") return ok({ user: { username: j.userName } });
      if (key === "POST /esign/v1/auth/refreshtoken") { const n = S.refresh.get(j.refreshToken); if (!n) return { _s: 401 }; S.refresh.delete(j.refreshToken); const { user, ...t } = issue(n); return t; }
      const name = S.es.get(String(h.authorizationrm || "").replace(/^Bearer /, ""));
      const needUser = () => { if (!name) throw Object.assign(new Error("401"), { status: 401 }); return S.users[name]; };
      if (key === "GET /esign/v1/certificates/by-userId") { const u = needUser(); return ok(u.certs.map(([k, c, st]) => ({ userId: u.id, keyAlias: k, appName: "x", keyStatus: st, certificate: CERTS[c], certiticateChain: [CERTS[c], CERTS.b] }))); }
      if (key === "POST /esign/v1/documents/hash") {
        need(isB64(j.certificate) && Array.isArray(j.certificateChain) && j.certificateChain.length, "certificate");
        const out = {};
        for (const [k, l] of Object.entries(j)) if (/Docs$/.test(k)) out[k] = l.map((d) => {
          const s = d.signatureInfo, e = s?.signatureDescription;
          need(d.documentId?.length <= 36 && s?.signatureName && s.hashAlgorithm === "SHA256" && Number.isInteger(s.renderingMode) && e?.signedBy && e.location && e.reason && e.contact, "SignatureInfo");
          const raw = k === "XmlDocs" ? d.FileToSign : (need(isB64(d.FileToSign), "FileToSign"), Buffer.from(d.FileToSign, "base64"));
          const dh = crypto.createHash("sha256").update(raw).update(crypto.randomBytes(4)).digest(), sh = Buffer.concat([Buffer.from("attrs"), dh]);
          const r = { documentId: d.documentId, documentBytes: Buffer.from(raw).toString("base64"), documentHash: dh.toString("base64"), sh: sh.toString("base64"), signatureName: s.signatureName, digest: Buffer.concat([INFO, crypto.createHash("sha256").update(sh).digest()]).toString("base64"), ...(k === "pdfDocs" ? {} : { signatureId: "sid-1" }), ...(/word|excel/.test(k) ? { mainDom: "dom" } : {}) };
          S.hashed.set(d.documentId, { ...r, k });
          return r;
        });
        return ok(out);
      }
      if (key === "POST /esign/v1/signing/hash") {
        const u = needUser();
        need(j.UserId === u.id && u.certs.some(([k]) => k === j.CertAlias) && j.DataToBeDisplayed, "UserId/CertAlias");
        for (const d of j.Documents) need(S.hashed.get(d.DocumentId)?.digest === d.FileToSign && d.DocumentName.length <= 100, "Documents");
        const id = crypto.randomUUID();
        S.tx.set(id, { name, docs: j.Documents.map((d) => d.DocumentId), n: 0 });
        return ok({ transactionId: id });
      }
      const m = /^GET \/esign\/v1\/signing\/status\/([\w-]+)$/.exec(key);
      if (m) {
        needUser();
        const t = S.tx.get(m[1]);
        need(t && t.name === name, "transaction");
        const st = S.phone(++t.n);
        if (st === "SUCCESS") return ok({ status: st, signatures: t.docs.map((d) => ({ documentId: d, signature: b64(`sig:${d}`) })) });
        return ok(st === "FAILED" ? { status: st, errorCode: "4001", errorDescription: "Người dùng từ chối ký" } : { status: st });
      }
      if (key === "POST /esign/v1/documents/attachment") {
        need(isB64(j.certificate) && Array.isArray(j.CertificateChain), "certificate");
        const out = {};
        for (const [k, l] of Object.entries(j)) if (/Docs$/.test(k)) out[k] = l.map((d) => {
          const o = S.hashed.get(d.documentId);
          need(o && o.k === k && ["documentBytes", "documentHash", "sh", "digest", "signatureName", "signatureId", "mainDom"].every((f) => o[f] === d[f]) && d.signature === b64(`sig:${d.documentId}`), "Doc_Attackment");
          return { documentId: d.documentId, document: Buffer.concat([Buffer.from(o.documentBytes, "base64"), Buffer.from(k === "XmlDocs" ? "<!--Signature-->" : "\n%Signature")]).toString("base64") };
        });
        return ok(out);
      }
    }
    if (p.startsWith("/wesign/")) {
      need(h.clientid === "cid-we", "ClientID");
      if (key === "POST /wesign/v1/auth/credentials") { need(h.clientsecret === S.weSecret, "ClientSecret"); const n = S.sids.get(h["x-amis-sid"]); S.sids.delete(h["x-amis-sid"]); return n ? weIssue(n) : { _s: 401, ErrorCode: "Auth:001", UserMsg: `Thông tin xác thực không hợp lệ ${h["x-amis-sid"]}` }; }
      if (key === "POST /wesign/v1/auth/refresh-token") { const n = S.weRefresh.get(h["x-refresh-token"]); S.weRefresh.delete(h["x-refresh-token"]); return n ? weIssue(n) : { _s: 401, ErrorCode: "Auth:003" }; }
      const name = S.we.get(String(h.authorization || "").replace(/^Bearer /, ""));
      if (!name) return { _s: 401, ErrorCode: "Auth:002" };
      if (key === "POST /wesign/v1/File/upload") {
        need(/^multipart\/form-data; boundary=/.test(h["content-type"]), "multipart");
        const t = body.toString("utf8"), data = JSON.parse(/name="Data"\r\n\r\n([^\r]*)/.exec(t)[1]);
        need(/name="Files"; filename="/.test(t), "Files");
        const l = (data[0].listSign || []).filter((s) => t.includes(s.KEY) && body.includes(Buffer.from(`(${s.KEY})`)));
        return [{ objectId: `${crypto.randomUUID()}_encrypt`, isSuccess: true, index: 0, fileName: "a.pdf", numberOfPages: 1, positionSignatures: l.map((s, i) => ({ positionX: 10 + i, positionY: 20, width: s.WIDTH, height: s.HEIGHT, page: 1, ...(S.positions === "key" ? { participantId: s.PARTICIPANTID } : {}) })) }];
      }
      const j = body.length ? JSON.parse(body) : null;
      if (key === "POST /wesign/v1/Documents/signflow") {
        return j.map((d, index) => {
          for (const k of ["document", "listFile", "listDocumentParticipant", "infoEnvelope", "typeSaveSign", "isCheckHour", "folderID", "emailConfig", "includeSignLink", "disableNotification"]) need(d[k] !== undefined, k);
          for (const s of d.listFile[0].listPositionSignature) { for (const k of ["positionX", "positionY", "width", "height", "page", "priority", "level", "isRequiredDigitalSignature"]) need(s[k] !== undefined, k); need(d.listDocumentParticipant.filter((x) => x.priority === s.priority && x.level === s.level && x.role === 0).length === 1, "vi tri khong noi duoc voi mot nguoi ky"); }
          const id = crypto.randomUUID();
          S.docs.set(id, { document: { id, name: d.document.name, status: 0 }, listDocumentParticipant: d.listDocumentParticipant.map((x) => ({ ...x, action: 1, password: "mat-khau-tai-lieu" })) });
          return { index, isSuccess: true, documentId: id, fileInfos: [], participantSignLinks: d.listDocumentParticipant.map((x) => ({ participantName: x.participantName, participantLink: "https://ky.example/bi-mat-link" })) };
        });
      }
      if (key === "POST /wesign/v1/Documents/detail") return j.map((x) => S.docs.get(x)).filter(Boolean);
      if (key === "POST /wesign/v1/Documents/sync-status") return j.map((x) => S.docs.get(`sync:${x}`)).filter(Boolean);
      if (key === "POST /wesign/v1/Documents/cancel") { need(j.reason && j.device, "reason"); for (const i of j.docIds) { if (S.docs.get(i).document.status === 1) return { _s: 400, ErrorCode: "CancelDocument:001" }; S.docs.get(i).document.status = 5; } return {}; }
      if (key === "GET /wesign/v1/Documents/template/mau-0001") return { listDocumentParticipant: [{ participantName: "Giám đốc", participantEmail: "gd@thu.vn", role: 0 }], listMergeFieldValue: ["#diadiem#"] };
      if (key === "POST /wesign/v1/Documents/merge-batch") {
        for (const r of j.mergeDatas) { const a = r.find((x) => x.mappingField === "AsyncID"); need(a.typeMappingField === 0 && /^[0-9a-f-]{36}$/.test(a.value), "AsyncID"); S.docs.set(`sync:${a.value}`, { document: { id: crypto.randomUUID(), name: j.batchName, status: 0 }, listDocumentParticipant: [] }); }
        return { success: true, code: "200", data: j.batchName };
      }
      if (/downloadFileInfos(ByDocumentID)?$/.test(p)) return S.rawZip ? { _bin: Buffer.from("PK\u0003\u0004nhi-phan\u00ff", "latin1") } : { fileContents: b64("PK\u0003\u0004zip"), contentType: "application/zip" };
    }
    return { _s: 404 };
  };
  const server = http.createServer((req, res) => {
    const parts = [];
    req.on("data", (c) => parts.push(c));
    req.on("end", () => {
      const body = Buffer.concat(parts), hit = { method: req.method, url: req.url, headers: req.headers, body: body.toString("utf8") };
      S.hits.push(hit);
      let out;
      try { out = S.override?.(req.url, hit) ?? route(req.method, req.url.split("?")[0], req.headers, body); } catch (e) { out = { _s: e.status || 400, ErrorCode: "Test", UserMsg: e.message }; }
      if (out === "CAT") return req.socket.destroy();
      if (out._bin) return res.writeHead(200, { "Content-Type": "application/zip" }).end(out._bin);
      const { _s = 200, ...rest } = Array.isArray(out) ? {} : out;
      res.writeHead(_s, { "Content-Type": "application/json" }).end(JSON.stringify(Array.isArray(out) ? out : rest));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  S.url = `http://127.0.0.1:${server.address().port}`;
  S.count = (re) => S.hits.filter((x) => re.test(x.url)).length;
  S.close = () => { server.closeAllConnections(); return new Promise((r) => server.close(r)); };
  S.env = { MISA_BASE_URL: S.url, ESIGN_CLIENT_ID: "cid-es", ESIGN_CLIENT_SECRET: S.secret, WESIGN_CLIENT_ID: "cid-we", WESIGN_CLIENT_SECRET: S.weSecret };
  return S;
}
