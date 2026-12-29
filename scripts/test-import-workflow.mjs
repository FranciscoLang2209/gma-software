// Circuito SINTÉTICO por HTTP de Next y PostgreSQL real; Auth/transporte/bytes Storage son locales.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { parse } from "csv-parse/sync";
import { historicalRows } from "../tests/fixtures/imports/historical.ts";
import { HEADERS } from "../src/lib/imports/contracts.ts";
import { xlsx } from "../tests/fixtures/imports/build.ts";
import { verifyImportQuality } from "./test-import-quality-http.mjs";

export async function verifyImportWorkflow({ request, appOrigin, sql, asRole, adminSub, sub, interruptStorage, interruptHistory }) {
  const json = async (response, status = 200) => {
    const data = await response.json(); assert.equal(response.status, status, JSON.stringify(data)); return data;
  };
  const post = (path, data, admin = true) => request(path, admin, { method: "POST", headers: { Origin: appOrigin, "Content-Type": "application/json" }, body: JSON.stringify(data) });
  const model = async (entity, input, target_id = null) => {
    const preview = await json(await post("/api/modelo", { operation: "preview", entity, target_id, input, reason: "Circuito integral SINTETICO" }));
    const saved = await json(await post("/api/modelo", { operation: "save", review_id: preview.review_id }));
    return saved.id;
  };
  const custodians = [];
  for (const code of ["SYN-E2E-A", "SYN-E2E-B"]) custodians.push({ id: await model("custodians", { code, name: `Custodio ${code}`, active: true }), code });
  const teams = [];
  for (const name of ["Equipo SINTETICO enero", "\t=EQUIPO_SINTETICO_FEBRERO"]) teams.push(await model("teams", { name, active: true }));
  const csv = (source, rows) => Buffer.from([HEADERS[source], ...rows.map((r) => HEADERS[source].map((h) => r[h] ?? ""))].map((r) => r.map((v) => `"${v.replaceAll('"', '""')}"`).join(",")).join("\r\n"));
  const upload = async (source, period, custodian, rows, requestId = randomUUID()) => {
    const options = { source, period, custodianId: custodian.id, custodianCode: custodian.code, sheet: "CSV", numericFormat: "dot", delimiter: "," };
    const form = new FormData(); form.set("file", new File([csv(source, rows)], "SINTETICO-integral.csv")); form.set("requestId", requestId); form.set("options", JSON.stringify(options));
    const uploaded = await json(await request("/api/importaciones", true, { method: "POST", headers: { Origin: appOrigin }, body: form }));
    let done = false;
    for (let attempt = 0; attempt < 25 && !done; attempt++) done = (await json(await post(`/api/importaciones/${uploaded.id}`, { options }))).done;
    assert.ok(done, "preparación finaliza");
    return uploaded.id;
  };
  const inspect = async (id) => json(await request(`/api/importaciones/${id}/gestion`, true));
  const manage = (id, operation, input) => post(`/api/importaciones/${id}/gestion`, { operation, input });
  const resolve = async (id, accounts = {}, advisor = null) => {
    const detail = await inspect(id);
    for (let page = 0; page * 25 < detail.batch.rows; page++) {
      const { rows } = page ? await json(await request(`/api/importaciones/${id}/gestion?page=${page}`, true)) : detail;
      for (const row of rows) {
        const reference = row.cells.ACCOUNT ?? row.cells["Holding Account Number"];
        const resolution = await json(await manage(id, "resolve", { row_id: row.id, custodian_id: detail.batch.custodian_id,
          account_id: accounts[reference] ?? null, ...(advisor ? { new_advisor: advisor } : {}), evidence: "Equivalencia acreditada SINTETICA, sin inferir por nombre" }));
        accounts[reference] = resolution.account_id;
      }
    }
    return accounts;
  };
  const review = async (id, extra = {}) => {
    const detail = await inspect(id);
    const result = await json(await manage(id, "review", { complete_scope: true, period: detail.batch.period, custodian_id: detail.batch.custodian_id, expected_active_id: detail.comparison.active?.id ?? null, ...extra }));
    if (detail.batch.source !== "fa") assert.equal(result.comparison.file.total, result.comparison.candidate.total, "archivo y candidata concilian exactamente");
    return result.token;
  };
  const publish = async (id, extra = {}) => {
    const token = await review(id, extra); await json(await manage(id, "publish", { token })); return token;
  };
  const range = "desde=2028-01&hasta=2028-02";
  const report = async (extra = "") => json(await request(`/api/consultas?${range}${extra}`));
  const aum = (month, value, account = "000123") => ({ "Top Level Holding Account": "Cliente SINTETICO privado", "Holding Account Number": account, "Account Number bd_REV": `REV-${account}`, "Value (USD)": value, mes: month, año: "2028" });
  const revenue = (month, value, custodian = custodians[0], account = "000123") => ({ CUSTODIO: custodian.code, MES: month, AÑO: "2028", ACCOUNT: account, NAME: "SECRETO SINTETICO DE ARCHIVO", "Payout broker": value });

  for (const month of ["01", "02", "03"]) {
    const period = `2029-${month}-01`;
    const form = new FormData();
    form.set("file", new File([csv("aum", [{ ...aum(month, "100"), año: "2029" }])], `SINTETICO-pendiente-${month}.csv`));
    form.set("requestId", randomUUID());
    form.set("options", JSON.stringify({ source: "aum", period, custodianId: custodians[0].id, custodianCode: custodians[0].code, sheet: "CSV", numericFormat: "dot", delimiter: "," }));
    await json(await request("/api/importaciones", true, { method: "POST", headers: { Origin: appOrigin }, body: form }));
  }
  const refreshedImports = await (await request("/importaciones", true)).text();
  for (const month of ["01", "02", "03"]) assert.ok(refreshedImports.includes(`SINTETICO-pendiente-${month}.csv`));
  assert.match(refreshedImports, /Original registrado/);
  assert.equal((await json(await request("/api/consultas?desde=2029-01&hasta=2029-03"))).total.aum_usd, null);
  assert.ok(!(await (await request("/importaciones")).text()).includes("SINTETICO-pendiente"));

  await verifyImportQuality({ request, appOrigin, sql, asRole, adminSub, custodian: custodians[0] });

  const fa = await upload("fa", "2028-01-01", custodians[0], [{ "ACC # Addepar": "000AD", ACCOUNT: "000123", "Owner Name payout": "Conservar SINTETICO", Broker: "Comercial SINTETICO integral", Grupo: "Referencia SINTETICA", "OLD Owner Name payout": "No acredita historia", Client: "Cliente SINTETICO privado" }]);
  const accounts = await resolve(fa, {}, "Comercial SINTETICO integral");
  await publish(fa, { commercial_column: "Broker", valid_from: "2028-01-01", valid_to: "2028-03-01" });
  const advisor = (await inspect(fa)).rows[0].resolution.advisor_id;
  await model("memberships", { advisor_id: advisor, group_id: teams[0], valid_from: "2028-01-01", valid_to: "2028-02-01", evidence: "Vigencia SINTETICA explícita" });
  await model("memberships", { advisor_id: advisor, group_id: teams[1], valid_from: "2028-02-01", valid_to: "2028-03-01", evidence: "Cambio SINTETICO sin reatribuir enero" });
  assert.equal((await report(`&cuenta=${accounts["000123"]}`)).total.revenue_usd, null);

  let originalRevenue;
  for (const [month, amount, payouts] of [["01", "100", ["2", "3", "5"]], ["02", "120", ["12"]]]) {
    const aid = await upload("aum", `2028-${month}-01`, custodians[0], [aum(month, amount)]);
    await resolve(aid, accounts); await publish(aid);
    const rid = await upload("revenue", `2028-${month}-01`, custodians[0], payouts.map((p) => revenue(month, p)));
    await resolve(rid, accounts); await publish(rid); if (month === "01") originalRevenue = rid;
  }
  const account = accounts["000123"];
  const financial = await report(`&cuenta=${account}`);
  assert.equal(financial.total.aum_usd, "120"); assert.equal(financial.total.revenue_usd, "22");
  const ranking = await report(`&cuenta=${account}&agrupar=team`);
  assert.equal(ranking.rows.find((r) => r.key === teams[0]).revenue_usd, "10");
  assert.equal(ranking.rows.find((r) => r.key === teams[1]).revenue_usd, "12");
  const detail = await (await request(`/cuentas/${account}?${range}`)).text();
  assert.ok(detail.includes("USD 120") && detail.includes("USD 22") && detail.includes("000123"));
  assert.ok(!detail.includes("SECRETO SINTETICO DE ARCHIVO"));
  for (const path of ["/", "/analisis-comercial"]) {
    const html = await (await request(`${path}?${range}&cuenta=${account}&agrupar=team`)).text();
    assert.ok(html.includes("USD 120") && html.includes("USD 22") && html.includes("CSV completo"));
  }
  const response = await request(`/api/consultas?${range}&cuenta=${account}&agrupar=team&formato=csv-completo&revision=${ranking.revision}`);
  assert.equal(response.status, 200);
  const records = parse(await response.text(), { bom: true, relax_column_count: true });
  assert.deepEqual(records.find((r) => r[0] === "total").slice(3, 5), ["120", "22"]);
  assert.ok(records.some((r) => r[0] === "fila" && r[2] === "'\t=EQUIPO_SINTETICO_FEBRERO"));
  assert.ok(records.some((r) => r[0] === "filtro" && r[2] === account));

  const retryRequest = randomUUID();
  const january = ["2", "3", "5"].map((p) => revenue("01", p));
  const repeated = await upload("revenue", "2028-01-01", custodians[0], january, retryRequest);
  assert.equal(await upload("revenue", "2028-01-01", custodians[0], january, retryRequest), repeated, "misma solicitud no crea otro lote");
  await resolve(repeated, accounts); assert.equal((await inspect(repeated)).comparison.same_file, true);
  const retryToken = await publish(repeated); await json(await manage(repeated, "publish", { token: retryToken }));
  assert.equal(await upload("revenue", "2028-01-01", custodians[0], january, retryRequest), repeated, "retry después de publicar conserva lote y hechos");
  assert.equal((await report(`&cuenta=${account}`)).total.revenue_usd, "22");
  assert.equal((await inspect(originalRevenue)).batch.status, "superseded");

  const other = await upload("revenue", "2028-01-01", custodians[1], [revenue("01", "9", custodians[1])]);
  const otherAccounts = await resolve(other); await publish(other);
  assert.notEqual(otherAccounts["000123"], account, "mismo número en otro custodio no se fusiona");
  const before = await report(`&custodio=${custodians[1].id}`);
  const correction = await upload("revenue", "2028-01-01", custodians[0], [revenue("01", "11")]);
  await resolve(correction, accounts); await publish(correction);
  assert.deepEqual((await report(`&custodio=${custodians[1].id}`)).total, before.total);
  assert.equal((await report(`&cuenta=${account}`)).total.revenue_usd, "23");
  assert.equal((await inspect(repeated)).batch.status, "superseded");
  assert.equal((await request(`/api/fuentes/${repeated}`, true)).status, 200, "fuente anterior conservada");
  assert.equal((await request(`/api/consultas?${range}&formato=csv-completo&revision=${ranking.revision}`)).status, 409);
  const prior = await report();
  const invalid = await upload("aum", "2028-02-01", custodians[0], [aum("02", "=1+1")]);
  assert.equal((await inspect(invalid)).batch.status, "failed");
  assert.equal((await manage(invalid, "review", {})).status, 409);
  assert.deepEqual((await report()).total, prior.total);
  for (const operation of ["resolve", "review", "publish"])
    assert.equal((await post(`/api/importaciones/${correction}/gestion`, { operation, input: {} }, false)).status, 403);
  assert.equal((await request(`/api/fuentes/${correction}`)).status, 403);
  assert.equal((await post("/api/modelo", { operation: "preview", entity: "teams", input: { name: "DENEGADO" }, reason: "SINTETICO" }, false)).status, 403);
  assert.equal((await fetch(`${appOrigin}/api/consultas?${range}&formato=csv-completo`)).status, 401);
  assert.equal(sql(asRole(sub, "select count(*) from storage.objects where bucket_id='app-papa-imports'")).trim(), "0", "RLS real oculta archivos al lector");
  assert.throws(() => sql(asRole(sub, `update app_private.user_profiles set role='admin' where id='${sub}'`)), /permission denied/);

  // Más de una página SQL: ceros, ajustes, ausencias y sin clasificar por el mismo circuito de carga.
  const onlyAum = await upload("aum", "2028-01-01", custodians[1], [aum("01", "5", "00SOLO-AUM")]);
  await resolve(onlyAum); await publish(onlyAum);
  const manyRows = Array.from({ length: 251 }, (_, i) => revenue("02", i === 0 ? "0" : i === 1 ? "-0.05" : "0.01", custodians[1], `00M${i}`));
  const many = await upload("revenue", "2028-02-01", custodians[1], manyRows);
  await resolve(many); await publish(many);
  const largeReport = await report(`&custodio=${custodians[1].id}&limite=1`);
  assert.equal(largeReport.row_count, 253); assert.equal(largeReport.rows.length, 1);
  assert.equal(largeReport.total.aum_usd, null); assert.equal(largeReport.total.revenue_usd, "11.44");
  const download = await request(`/api/consultas?${range}&custodio=${custodians[1].id}&formato=csv-completo&revision=${largeReport.revision}`);
  assert.equal(download.status, 200); assert.equal(download.headers.get("x-next-offset"), "");
  const largeCsv = parse(await download.text(), { bom: true, relax_column_count: true });
  const rows = largeCsv.filter((r) => r[0] === "fila");
  assert.equal(rows.length, 253); assert.equal(new Set(rows.map((r) => r[1])).size, 253);
  assert.deepEqual(largeCsv.find((r) => r[0] === "total").slice(3, 5), ["N/D", "11.44"]);
  assert.equal(rows.filter((r) => r[4] === "N/D").length, 1);
  assert.equal(rows.filter((r) => r[4] === "0").length, 1);
  assert.ok(rows.some((r) => r[4] === "-0.05"));
  assert.equal(sql(asRole(adminSub, `select count(*) from public.admin_revenue_entries where batch_id='${repeated}'`)).trim(), "3", "versión anterior conserva todas sus filas");
  // Historia real por Next → SQL; Auth y bytes Storage continúan siendo sintéticos.
  const history = async (custodian) => {
    const options = { source: "aum", custodianId: custodian.id, custodianCode: custodian.code, sheet: "CSV", numericFormat: "dot", delimiter: "," };
    const raw = Buffer.from([HEADERS.aum, ...historicalRows()].map((row) => row.map((v) => `"${v.replaceAll('"', '""')}"`).join(",")).join("\r\n"));
    const requestId = randomUUID();
    const form = () => { const f = new FormData(); f.set("file", new File([raw], "SINTETICO-36-meses.csv")); f.set("options", JSON.stringify(options)); f.set("requestId", requestId); return f; };
    const endpoint = "/api/importaciones/historicas";
    assert.equal((await request(endpoint, false, { method: "POST", headers: { Origin: appOrigin }, body: form() })).status, 403);
    interruptStorage();
    const interrupted = await json(await request(endpoint, true, { method: "POST", headers: { Origin: appOrigin }, body: form() }), 502);
    assert.equal(interrupted.id, requestId, "interrupción Storage conserva operación registrada");
    const pending = await json(await request(`${endpoint}/${requestId}`, true));
    const pendingChild = pending.children[0];
    assert.equal((await post(`/api/importaciones/${pendingChild.id}`, { options: { ...options, period: pendingChild.period } })).status, 502, "original ausente deja bloque reintentable");
    assert.equal((await post(`/api/importaciones/${pendingChild.id}`, { options: { ...options, period: pendingChild.period, sheet: "OTRA" } })).status, 409, "configuración histórica no se modifica desde hijo");
    assert.ok((await json(await request(`${endpoint}/${requestId}`, true))).children.every((c) => c.status === "uploaded"));
    const { id } = await json(await request(endpoint, true, { method: "POST", headers: { Origin: appOrigin }, body: form() }));
    const refreshedHistory = await (await request("/importaciones?modo=historical", true)).text();
    assert.match(refreshedHistory, /Archivos históricos recientes/);
    assert.match(refreshedHistory, /SINTETICO-36-meses\.csv/);
    const retry = await json(await request(endpoint, true, { method: "POST", headers: { Origin: appOrigin }, body: form() })); assert.equal(retry.id, id);
    const requestHistory = () => request(`${endpoint}/${id}`, true);
    const historical = async (operation, input) => json(await post(`${endpoint}/${id}`, { operation, input }));
    let state = await json(await requestHistory());
    assert.equal(state.children.length, 36);
    const firstParentPreparation = await json(await post(`${endpoint}/${id}`, { operation: "prepare", input: {} }));
    assert.equal(firstParentPreparation.children.length, 5, "máximo cinco alcances por lectura del original");
    for (const child of state.children) {
      const result = await json(await post(`/api/importaciones/${child.id}`, { options: { ...options, period: child.period } }));
      assert.ok(result.done);
    }
    state = await json(await requestHistory());
    assert.ok(state.children.every((c) => c.status === "needs_resolution"));
    assert.equal((await post(`${endpoint}/${id}`, { operation: "review", input: { confirm_all: true } })).status, 409);
    const historyAccounts = {};
    for (const child of state.children) { await resolve(child.id, historyAccounts); await review(child.id); }
    const child = await inspect(state.children[0].id);
    assert.equal(child.batch.upload_id, id);
    assert.equal((await manage(child.batch.id, "publish", { token: child.batch.review.token })).status, 409);
    state = await historical("review", { confirm_all: true });
    const reviewedToken = state.upload.review.token;
    state = await historical("publish", { token: reviewedToken });
    assert.equal(state.upload.status, "published");
    await historical("publish", { token: reviewedToken });
    const result = await json(await request(`/api/consultas?desde=2023-01&hasta=2025-12&custodio=${custodian.id}`));
    assert.equal(result.total.aum_usd, "0.25"); assert.equal(result.total.revenue_usd, null);
    assert.equal(result.months.length, 36);
    assert.ok(result.months.every((m) => m.aum_usd === "0.25"));
    assert.equal((await request(`${endpoint}/${id}`, false)).status, 403);
    const parentOriginal = await request(`${endpoint}/${id}?original=1`, true); assert.equal(parentOriginal.status, 200); assert.deepEqual(Buffer.from(await parentOriginal.arrayBuffer()), raw);
    assert.equal((await request(`${endpoint}/${id}?original=1`, false)).status, 403);
    const original = await request(`/api/fuentes/${child.batch.id}`, true); assert.equal(original.status, 200); assert.deepEqual(Buffer.from(await original.arrayBuffer()), raw);
    assert.equal((await request(`/api/fuentes/${child.batch.id}`, false)).status, 403);
    return historyAccounts;
  };
  // Un único original por fuente con varios custodios; REF como evidencia privada de AUM.
  const multiAccounts = Object.fromEntries(custodians.map((c) => [c.id, {}]));
  const referencesRaw = csv("fa", custodians.map((c, i) => ({ "ACC # Addepar": "000MULTI", ACCOUNT: `MULTI-REV-${i}`, Broker: c.code })));
  const multi = async (source) => {
    const options = { source, multiCustodian: true, sheet: "CSV", numericFormat: "dot", delimiter: ",", excludedRows: [7], exclusionReason: "Anotación SINTETICA sin datos" };
    const financialRows = custodians.flatMap((c, i) => ["1", "2"].map((m) => source === "aum"
      ? { "Top Level Holding Account": "SINTETICO", "Holding Account Number": "000MULTI", "Account Number bd_REV": `MULTI-REV-${i}`, "Value (USD)": m === "1" ? "100" : "120", mes: m, año: "2029" }
      : { CUSTODIO: c.code, ACCOUNT: `MULTI-REV-${i}`, "Payout broker": m === "1" ? "2" : "3", MES: m, AÑO: "2029" }));
    const raw = Buffer.concat([Buffer.from('"Título SINTETICO"\r\n'), csv(source, financialRows), Buffer.from('\r\n"NOTA SINTETICA"')]);
    const requestId = randomUUID(), endpoint = "/api/importaciones/historicas";
    const form = () => { const f = new FormData(); f.set("file", new File([raw], "SINTETICO-multi.csv"));
      f.set("options", JSON.stringify(options)); f.set("requestId", requestId);
      if (source === "aum") f.set("references", new File([referencesRaw], "SINTETICO-REF.csv")); return f; };
    assert.equal((await request(endpoint, false, { method: "POST", headers: { Origin: appOrigin }, body: form() })).status, 403);
    if (source === "revenue") {
      interruptHistory();
      const timeout = await json(await request(endpoint, true, { method: "POST", headers: { Origin: appOrigin }, body: form() }), 503);
      assert.equal(timeout.id, requestId); assert.equal(timeout.retryable, true);
      assert.ok(timeout.error.includes("tiempo disponible") && !timeout.error.includes("SYNTHETIC PRIVATE"));
      assert.equal(sql(asRole(adminSub, `select count(*) from public.admin_import_uploads where id='${requestId}'`)).trim(), "0");
    }
    await json(await request(endpoint, true, { method: "POST", headers: { Origin: appOrigin }, body: form() }));
    if (source === "aum") await model("custodians", { code: "SYN-E2E-RETRY-ADDED", name: "Custodio SINTETICO posterior", active: true });
    await json(await request(endpoint, true, { method: "POST", headers: { Origin: appOrigin }, body: form() }));
    let state = await json(await request(`${endpoint}/${requestId}`, true));
    assert.equal(state.children.length, 4);
    assert.equal(state.upload.manifest.headerRow, 2);
    assert.equal(state.upload.manifest.excludedRows[0].number, 7);
    assert.equal(state.upload.manifest.unroutable.length, 0);
    assert.equal(new Set(state.children.map((c) => c.custodian_id)).size, 2);
    assert.equal((await post(`${endpoint}/${requestId}`, { operation: "prepare", input: {} }, false)).status, 403);
    const preparedTogether = await json(await post(`${endpoint}/${requestId}`, { operation: "prepare", input: {} }));
    assert.equal(preparedTogether.children.length, 4);
    assert.ok(preparedTogether.children.every((c) => c.status === "needs_resolution"));
    const preparedRetry = await json(await post(`${endpoint}/${requestId}`, { operation: "prepare", input: {} }));
    assert.deepEqual(preparedRetry, { children: [], done: true });
    for (const child of state.children) {
      {
        const path = `${endpoint}/${requestId}`;
        const input = { child_id: child.id, evidence: "Pares exactos e identidad por custodio SINTETICOS revisados", confirm_exact: true };
        assert.equal((await post(path, { operation: "resolve", input }, false)).status, 403);
        assert.equal((await post(path, { operation: "resolve", input: { ...input, confirm_exact: false } })).status, 400);
        const resolved = await json(await post(path, { operation: "resolve", input }));
        assert.ok(resolved.done);
        const retry = await json(await post(path, { operation: "resolve", input }));
        assert.deepEqual(retry, resolved);
        const inspected = await inspect(child.id);
        assert.ok(inspected.rows.every((r) => r.resolution));
        if (source === "aum") multiAccounts[child.custodian_id]["000MULTI"] = inspected.rows[0].resolution.account_id;
        else assert.equal(inspected.rows[0].resolution.account_id, multiAccounts[child.custodian_id]["000MULTI"], "reutiliza la equivalencia REV acreditada antes por AUM+REF");
      }
      await review(child.id);
    }
    assert.notEqual(multiAccounts[custodians[0].id]["000MULTI"], multiAccounts[custodians[1].id]["000MULTI"]);
    state = await json(await post(`${endpoint}/${requestId}`, { operation: "review", input: { confirm_all: true } }));
    const token = state.upload.review.token;
    await json(await post(`${endpoint}/${requestId}`, { operation: "publish", input: { token } }));
    await json(await post(`${endpoint}/${requestId}`, { operation: "publish", input: { token } }));
    if (source === "aum") {
      const response = await request(`${endpoint}/${requestId}?original=1&reference=1`, true);
      assert.equal(response.status, 200); assert.deepEqual(Buffer.from(await response.arrayBuffer()), referencesRaw);
      assert.equal((await request(`${endpoint}/${requestId}?original=1&reference=1`, false)).status, 403);
      // Sólo operador del clúster sintético: no JWT ni credenciales privilegiadas en runtime.
      sql(`select app_private.apply_reference_snapshot(gen_random_uuid(),:'upload',u.options->'references'->>'fileHash',
        (select jsonb_agg(p||jsonb_build_object('client','=CLIENTE REF SINTETICO','advisor','COMERCIAL REF SINTETICO','team','EQUIPO REF SINTETICO','old_owner',null,'group_error',false))
         from jsonb_array_elements(u.options->'references'->'pairs')p),
        'Aplicar referencia SINTETICA revisada sin vigencia histórica') from app_private.import_uploads u where id=:'upload';`, ["-v", `upload=${requestId}`]);
    }
    const total = await json(await request("/api/consultas?desde=2029-01&hasta=2029-02"));
    assert.equal(total.total.aum_usd, "240");
    assert.equal(total.total.revenue_usd, source === "aum" ? null : "10");
    assert.equal(total.reference_classification.matched_accounts, 2);
    assert.equal(total.reference_classification.groups[0].aum_usd, "240");
    assert.equal(total.reference_classification.groups[0].revenue_usd, source === "aum" ? null : "10");
    const refHtml = await (await request("/analisis-comercial?desde=2029-01&hasta=2029-02&agrupar=client")).text();
    assert.ok(refHtml.includes("Clasificación según REF") && refHtml.includes("=CLIENTE REF SINTETICO"));
    const refDetail = await (await request(`/cuentas/${multiAccounts[custodians[0].id]["000MULTI"]}?desde=2029-01&hasta=2029-02`)).text();
    assert.ok(refDetail.includes("COMERCIAL REF SINTETICO") && refDetail.includes("sin vigencia histórica"));
    const refCsv = await (await request("/api/consultas?desde=2029-01&hasta=2029-02&agrupar=client&formato=csv-completo")).text();
    assert.ok(refCsv.includes("clasificacion_REF") && refCsv.includes("\"'=CLIENTE REF SINTETICO\""));
  };
  await multi("aum"); await multi("revenue");
  {
    const endpoint = "/api/importaciones/historicas";
    const rows = [
      ["View Name:", "Acc AUMs"], ["Date Range:", "02-01-2032 to 02-29-2032"], ["Portfolio:", "All clients"],
      ["Holding Account Number", "Financial institution ", "Value (USD)", "Top Level Holding Account"],
      ["001", "SYNTHETIC ALPHA", { n: "100.1" }, ""],
      ["001", "SYNTHETIC BETA", { n: "-0.1" }, ""],
      ["009", "SYNTHETIC ALPHA", { n: "0.01" }, ""],
      ["Total", "", { n: "100.01000000000002" }, ""],
    ];
    const uploadAddepar = async (sourceRows, withRef = false, keepPending = false) => {
      const id = randomUUID();
      const file = new File([xlsx([{ name: "Portfolio View", rows: sourceRows }])], "SINTETICO-Addepar.xlsx");
      const send = (addepar, admin = true) => {
        const form = new FormData();
        form.set("requestId", id); form.set("file", file);
        form.set("options", JSON.stringify({ source: "aum", multiCustodian: true, numericFormat: "undefined", delimiter: ",", addepar }));
        if (withRef) form.set("references", new File([csv("fa", [{ "ACC # Addepar": "009", ACCOUNT: "SYN-REV-009", Broker: custodians[0].code }])], "SINTETICO-REF.csv"));
        return request(endpoint, admin, { method: "POST", headers: { Origin: appOrigin }, body: form });
      };
      assert.equal((await send({ preview: true }, false)).status, 403);
      const { preview } = await json(await send({ preview: true }));
      assert.equal(preview.period, "2032-02-01");
      const institutions = preview.institutions.map(({ name }, i) => ({ name, code: custodians[i].code }));
      assert.equal((await send({ hash: preview.hash, institutions, confirmed: false })).status, 400);
      await json(await send({ hash: preview.hash, institutions, confirmed: true, keepPending }));
      const state = await json(await request(`${endpoint}/${id}`, true));
      assert.equal(state.children.length, 2);
      assert.equal(state.upload.manifest.addepar.sum, "100.01");
      await json(await post(`${endpoint}/${id}`, { operation: "prepare", input: {} }));
      return state;
    };
    const blocked = await uploadAddepar(rows.map((r, i) => i === 6 ? ["No Holding Account", "", r[2], ""] : r));
    assert.equal(blocked.upload.manifest.unroutable.length, 1);
    const resolveAddepar = (state, child) => post(`${endpoint}/${state.upload.id}`, { operation: "resolve",
      input: { child_id: child.id, evidence: "Addepar sintético, custodio verificado", confirm_exact: true } });
    assert.equal((await resolveAddepar(blocked, blocked.children[0])).status, 409);
    assert.equal((await post(`${endpoint}/${blocked.upload.id}`, { operation: "review", input: { confirm_all: true } })).status, 409);
    for (const [withRef, keepPending] of [[false, true], [false, false], [true, false]]) {
      const sourceRows = keepPending ? [...rows.slice(0, 6), ["No Holding Account", "", { n: "0.01" }, ""], rows[7]] : rows;
      const state = await uploadAddepar(sourceRows, withRef, keepPending);
      for (const child of state.children) {
        assert.equal((await json(await resolveAddepar(state, child))).done, true);
        await review(child.id);
      }
      const path = `${endpoint}/${state.upload.id}`;
      const ready = await json(await post(path, { operation: "review", input: { confirm_all: true } }));
      await json(await post(path, { operation: "publish", input: { token: ready.upload.review.token } }));
      const result = await json(await request("/api/consultas?desde=2032-02&hasta=2032-02"));
      assert.equal(result.total.aum_usd, keepPending ? "100.0" : "100.01");
      const pending = JSON.parse(sql(asRole(sub, "select public.published_addepar_pending('2032-02-01','2032-02-01')")));
      assert.deepEqual(pending, keepPending ? [{ period: "2032-02-01", amount: "0.01" }] : []);
      if (keepPending) {
        const html = await (await request("/?desde=2032-02&hasta=2032-02")).text();
        assert.match(html, /AUM pendiente de asignar/);
        assert.match(html, /USD 100,01/);
        const filtered = await (await request(`/?desde=2032-02&hasta=2032-02&custodio=${custodians[0].id}`)).text();
        assert.doesNotMatch(filtered, /AUM pendiente de asignar/);
      }
      assert.equal(sql(asRole(adminSub, `select count(distinct account_id) from app_private.aum_current where period='2032-02-01'`)).trim(), keepPending ? "2" : "3");
      assert.equal(sql(asRole(adminSub, `select count(*) from app_private.account_identifiers where source='revenue' and account_id in (select account_id from app_private.aum_current where period='2032-02-01')`)).trim(), withRef ? "1" : "0");
    }
    console.log("OK Addepar sintético: dos custodios, AUM sin REF, REF opcional, rechazo de saldo no identificado y cierre conciliado.");
  }
  {
    const id = randomUUID(), endpoint = "/api/importaciones/historicas";
    const options = { source: "revenue", multiCustodian: true, sheet: "SINTETICO", numericFormat: "dot", delimiter: ",",
      sourceReview: { missingRevenueAsUnknown: true, numericIdentifiersAsWritten: true, metadataErrorsAsWarnings: true, reason: "SINTETICO: literales acreditados y cobertura incompleta revisada" } };
    const cells = (amount) => HEADERS.revenue.map((h) => ({ CUSTODIO: custodians[0].code, MES: "1", AÑO: "2030", ACCOUNT: { n: "12345" },
      "Nacho GMA": { formula: "NA()", cached: "#N/A", type: "e" }, "Payout broker": amount }[h] ?? ""));
    const raw = xlsx([{ name: "SINTETICO", rows: [[...HEADERS.revenue], cells("0.1"), cells("")] }]);
    const form = (review = options.sourceReview) => { const f = new FormData(); f.set("file", new File([raw], "SINTETICO-revisado.xlsx"));
      f.set("requestId", id); f.set("options", JSON.stringify({ ...options, sourceReview: review })); return f; };
    await json(await request(endpoint, true, { method: "POST", headers: { Origin: appOrigin }, body: form() }));
    assert.equal((await request(endpoint, true, { method: "POST", headers: { Origin: appOrigin }, body: form({ ...options.sourceReview, missingRevenueAsUnknown: false }) })).status, 409, "reintento no modifica decisiones congeladas");
    let state = await json(await request(`${endpoint}/${id}`, true));
    const child = state.children[0];
    assert.equal(state.upload.manifest.partitions[0].summary.blockingErrors, 0);
    assert.equal(state.upload.manifest.partitions[0].summary.missingValues, 1);
    await json(await post(`/api/importaciones/${child.id}`, { options: { source: "revenue", sheet: "SINTETICO", numericFormat: "dot", delimiter: ",", period: child.period, custodianId: child.custodian_id, custodianCode: custodians[0].code } }));
    await resolve(child.id); await review(child.id);
    state = await json(await post(`${endpoint}/${id}`, { operation: "review", input: { confirm_all: true } }));
    await json(await post(`${endpoint}/${id}`, { operation: "publish", input: { token: state.upload.review.token } }));
    assert.equal(sql(asRole(adminSub, `select count(*)||'/'||count(payout_broker_usd)||'/'||sum(payout_broker_usd) from app_private.revenue_entries where batch_id='${child.id}'`)).trim(), "2/1/0.1");
    const report = await json(await request("/api/consultas?desde=2030-01&hasta=2030-01"));
    assert.equal(report.total.revenue_usd, "0.1");
    assert.equal((await request(`${endpoint}/${id}?original=1`, false)).status, 403);
    console.log("OK revisión HTTP/SQL SINTETICA: decisiones congeladas, cuenta numérica literal, error descriptivo conservado, 2 movimientos/1 importe conocido, publicación con NULL y suma 0.1 sin cero inventado.");
  }
  console.log("OK multi HTTP/SQL SINTETICO: AUM+REF y Revenue, headers desplazados, dos custodios, catálogo congelado, revisión/publicación conjunta, originales por rol y cierre 240 / Revenue 10.");
  const historicalA = await history(custodians[0]);
  const historicalB = await history(custodians[1]);
  assert.notEqual(historicalA["00001"], historicalB["00001"], "custodios mantienen identidades diferentes");
  console.log("OK histórico SINTÉTICO HTTP/SQL: 36 meses × 3 cuentas × 2 custodios, original privado, retry, resolución, bypass, publicación atómica y dashboard cierre 0.25 sin sumar meses.");
  console.log("OK integral SINTÉTICO: FA con vigencias, cargas CSV por Next, conciliación/publicación de dos meses, 120/22 en resumen/ranking/cuenta/exportación, retry/reimportación, corrección aislada/historia, archivo inválido, roles/RLS y CSV completo de 253 cuentas con faltantes/negativos.");
}
