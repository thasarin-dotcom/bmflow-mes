// ════════════════════════════════════════════════════════════════════════════
// ProFlow Wise MES — "เทียบใบรับกับใบขอซื้อ" (หน้า รับวัตถุดิบ MR · 2026-11-11)
// ผู้ใช้: "ช่วยเช็ครายการรับเข้าของเดือน 10 อันไหนที่ต่างไปจากใบขอซื้อหน่อย" → "ทำเลย" (ทำเป็นรายงานให้เช็คเองทุกเดือน)
// เลือกเดือน → ทุกใบรับ MR ของเดือนนั้น เทียบกับ purchase_request_lines ของ PR ที่อ้าง (mr_receive.PR_Ref, หลาย PR คั่นด้วย , ได้)
//   ⚠ ไม่อ้าง PR       — แยก "ของลูกค้าส่งมา" (ราคา 0 + รหัสลงท้าย C / ซัพเป็นลูกค้า) ออกเป็นกลุ่มปกติ ไม่นับเป็นปัญหา
//   ⚠ หา PR/รหัสไม่เจอ  — PR ที่อ้างไม่มีในระบบ หรือ PR นั้นไม่มีรหัสวัตถุดิบนี้
//   ⚠ จำนวน            — ยอดรับสะสม (ทุกเดือน ทุกใบรับที่อ้าง PR นั้น) ≠ จำนวนที่ขอ
//   ⚠ ราคา             — ราคา/หน่วยในใบรับ ≠ ใน PR (ต่างเกิน 0.5 สตางค์) + มูลค่าส่วนต่าง = (รับ − PR) × จำนวน
//   ⚠ ไม่มีราคา         — ใบรับไม่ได้ใส่ราคา (กระทบต้นทุน/ยอดต้องจ่าย)
//   ⚠ ซัพพลายเออร์       — ชื่อในใบรับไม่ตรงกับใน PR
// อ่านอย่างเดียว ไม่แก้ข้อมูล · ไฟล์นี้ต้องอัปโหลดคู่ index.html (<script src="mrcheck.js?v=...">)
// ════════════════════════════════════════════════════════════════════════════
let _mrc = { month: '', data: null, filter: '' };

function _mrcEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
const _mrcN = (v, d = 2) => (Number(v) || 0).toLocaleString('th-TH', { maximumFractionDigits: d });
const _mrcSupKey = s => String(s || '').replace(/บริษัท|จำกัด|\(มหาชน\)|\s/g, '').toLowerCase();

function _mrcEnsureModal() {
  if (document.getElementById('mrc-modal')) return;
  const div = document.createElement('div');
  div.innerHTML = `<div class="modal fade" id="mrc-modal" tabindex="-1"><div class="modal-dialog modal-xl modal-dialog-scrollable"><div class="modal-content">
    <div class="modal-header" style="background:linear-gradient(90deg,#1e3a8a,#2563eb);color:#fff">
      <h5 class="modal-title"><i class="fas fa-scale-unbalanced me-2"></i>เทียบใบรับวัตถุดิบกับใบขอซื้อ</h5>
      <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button></div>
    <div class="modal-body" id="mrc-body"></div></div></div></div>`;
  document.body.appendChild(div.firstElementChild);
}

async function mrCheckPROpen() {
  _mrcEnsureModal();
  if (!_mrc.month) { const n = new Date(); _mrc.month = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`; }
  bootstrap.Modal.getOrCreateInstance(document.getElementById('mrc-modal')).show();
  await mrCheckPRLoad();
}

async function mrCheckPRLoad() {
  const body = document.getElementById('mrc-body');
  body.innerHTML = '<div class="text-center text-muted py-5"><i class="fas fa-spinner fa-spin me-2"></i>กำลังเทียบข้อมูล…</div>';
  try {
    const [mr, lines, prs] = await Promise.all([
      _fetchAllPaged('mr_receive', '*'),
      _fetchAllPaged('purchase_request_lines', '*'),
      _fetchAllPaged('purchase_requests', 'PR_No,Status'),
    ]);
    if (mr.error) throw new Error(mr.error.message);
    _mrc.data = { mr: mr.data || [], lines: lines.data || [], prs: prs.data || [] };
    mrCheckPRRender();
  } catch (e) { body.innerHTML = `<div class="alert alert-danger">โหลดข้อมูลไม่ได้: ${_mrcEsc(e.message || e)}</div>`; }
}

function _mrcAnalyze(month) {
  const { mr, lines, prs } = _mrc.data;
  const prByNo = Object.fromEntries(prs.map(p => [p.PR_No, p]));
  const recvBy = {};   // ยอดรับสะสม PR+รหัส (ทุกเดือน)
  mr.forEach(r => String(r.PR_Ref || '').split(/[,\s]+/).filter(Boolean).forEach(x => {
    const k = x + '|' + r.MaterialCode; recvBy[k] = (recvBy[k] || 0) + (parseFloat(r.Qty ?? r.QtyIn) || 0);
  }));
  const rows = mr.filter(r => String(r.Date ?? r.ReceiveDate ?? '').startsWith(month)).map(r => {
    const q = parseFloat(r.Qty ?? r.QtyIn) || 0, c = parseFloat(r.UnitCost) || 0;
    const refs = String(r.PR_Ref || '').split(/[,\s]+/).filter(Boolean);
    const issues = [];   // { t: ประเภท, msg, val: มูลค่าผลกระทบ }
    let customer = false;
    if (!refs.length) {
      // ของลูกค้าส่งมา: ไม่มีราคา + (รหัสลงท้าย C หรือ ชื่อซัพเป็นกลุ่มสยามเวลเนส) — ไม่ต้องมี PR
      customer = !c && (/C$/i.test(r.MaterialCode || '') || /สยามเวลเนส/.test(r.Supplier || ''));
      if (!customer) {
        const cand = [...new Set(lines.filter(l => l.MaterialCode === r.MaterialCode).map(l => l.PR_Ref))];
        issues.push({ t: 'nopr', msg: 'ไม่อ้างใบขอซื้อ' + (cand.length ? ` (มี PR ของรหัสนี้: ${cand.slice(-3).join(', ')})` : ' — รหัสนี้ไม่เคยมี PR'), val: q * c });
      }
    } else if (!refs.some(x => prByNo[x])) issues.push({ t: 'notfound', msg: `หาใบขอซื้อ ${refs.join(', ')} ไม่เจอ`, val: q * c });
    else {
      const ls = lines.filter(l => refs.includes(l.PR_Ref) && l.MaterialCode === r.MaterialCode);
      // 2026-12-11 ผูก PR กับของที่ลืมใส่ตอนขอซื้อได้แล้ว (ฟอร์มรับ MR) → แยกเป็น "รับเพิ่มนอกใบ" ไม่ใช่ "หาไม่เจอ"
      if (!ls.length) issues.push({ t: 'extra', msg: `รับเพิ่มนอกใบ — รหัสนี้ไม่มีในใบขอซื้อ ${refs.join(', ')} (ลืมใส่ตอนขอซื้อ?)`, val: q * c });
      else {
        const reqQ = ls.reduce((s, l) => s + (parseFloat(l.RequestQty) || 0), 0);
        const pc = parseFloat(ls[0].UnitCost) || 0;
        const cum = refs.reduce((s, x) => s + (recvBy[x + '|' + r.MaterialCode] || 0), 0);
        if (Math.abs(cum - reqQ) > 0.001) issues.push({ t: 'qty', msg: `จำนวน: ขอ ${_mrcN(reqQ)} · รับสะสม ${_mrcN(cum)} (${cum > reqQ ? 'เกิน' : 'ขาด'} ${_mrcN(Math.abs(cum - reqQ), 3)})`, val: (cum - reqQ) * (c || pc) });
        if (!c) issues.push({ t: 'noprice', msg: 'ใบรับไม่มีราคา' + (pc ? ` (ราคา PR ${_mrcN(pc, 4)})` : ''), val: q * pc });
        else if (pc && Math.abs(pc - c) > 0.005) issues.push({ t: 'price', msg: `ราคา: PR ${_mrcN(pc, 4)} · รับ ${_mrcN(c, 4)} (${c > pc ? '+' : ''}${Math.round((c - pc) / pc * 1000) / 10}%)`, val: (c - pc) * q });
        if (ls[0].Supplier && r.Supplier && _mrcSupKey(ls[0].Supplier) !== _mrcSupKey(r.Supplier)) issues.push({ t: 'sup', msg: `ซัพพลายเออร์: PR "${ls[0].Supplier}" · รับ "${r.Supplier}"`, val: 0 });
      }
    }
    if (!c && !customer && !issues.some(i => i.t === 'noprice')) issues.push({ t: 'noprice', msg: 'ใบรับไม่มีราคา', val: 0 });
    return { r, q, c, refs, issues, customer };
  });
  return rows;
}

const _MRC_TYPES = {
  nopr: ['ไม่อ้างใบขอซื้อ', '#dc2626'], notfound: ['หา PR/รหัสไม่เจอ', '#dc2626'], price: ['ราคาไม่ตรง PR', '#d97706'],
  qty: ['จำนวนไม่ตรง PR', '#2563eb'], extra: ['รับเพิ่มนอกใบ PR', '#ea580c'], noprice: ['ใบรับไม่มีราคา', '#7c3aed'], sup: ['ซัพพลายเออร์ไม่ตรง', '#0891b2'],
};

function mrCheckPRRender() {
  const body = document.getElementById('mrc-body');
  if (!body || !_mrc.data) return;
  const rows = _mrcAnalyze(_mrc.month);
  const flagged = rows.filter(x => x.issues.length), cust = rows.filter(x => x.customer), ok = rows.length - flagged.length - cust.length;
  const cnt = t => flagged.filter(x => x.issues.some(i => i.t === t)).length;
  const priceVal = flagged.reduce((s, x) => s + x.issues.filter(i => i.t === 'price').reduce((a, i) => a + i.val, 0), 0);
  const noprVal = flagged.reduce((s, x) => s + x.issues.filter(i => i.t === 'nopr').reduce((a, i) => a + i.val, 0), 0);
  const shown = _mrc.filter ? flagged.filter(x => x.issues.some(i => i.t === _mrc.filter)) : flagged;
  const months = (() => { const n = new Date(); return Array.from({ length: 12 }, (_, i) => { const d = new Date(n.getFullYear(), n.getMonth() - i, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }); })();
  const ml = ym => new Date(ym + '-01T00:00:00').toLocaleDateString('th-TH', { month: 'short', year: 'numeric' });
  // จัดกลุ่มตามใบรับ (RC_No) ให้อ่านง่าย
  const byDoc = {};
  shown.forEach(x => { const k = (x.r.RC_No || x.r.MR_ID || '(ไม่มีเลขใบรับ)') + '|' + (x.r.Supplier || ''); (byDoc[k] ||= []).push(x); });
  body.innerHTML = `
    <div class="d-flex flex-wrap gap-2 align-items-center mb-3">
      <span class="small text-muted">เดือนที่รับ</span>
      <select class="form-select form-select-sm" style="width:160px" onchange="_mrc.month=this.value;_mrc.filter='';mrCheckPRRender()">
        ${months.map(m => `<option value="${m}" ${m === _mrc.month ? 'selected' : ''}>${ml(m)}</option>`).join('')}</select>
      <span class="ms-auto small text-muted">ใบรับทั้งหมด <b>${rows.length}</b> รายการ · ตรง PR <b class="text-success">${ok}</b> · ของลูกค้าส่งมา ${cust.length} · <b class="text-danger">ต้องตรวจ ${flagged.length}</b></span>
    </div>
    <div class="d-flex flex-wrap gap-2 mb-2">
      <button class="btn btn-sm ${!_mrc.filter ? 'btn-dark' : 'btn-outline-secondary'}" onclick="_mrc.filter='';mrCheckPRRender()">ทั้งหมด ${flagged.length}</button>
      ${Object.entries(_MRC_TYPES).map(([k, [l, col]]) => cnt(k) ? `<button class="btn btn-sm" style="${_mrc.filter === k ? `background:${col};color:#fff` : `border:1px solid ${col};color:${col}`}" onclick="_mrc.filter='${k}';mrCheckPRRender()">${l} ${cnt(k)}</button>` : '').join('')}
    </div>
    <div class="small mb-2">${noprVal ? `<span class="me-3">มูลค่ารับเข้าที่ไม่อ้าง PR <b class="text-danger">฿${_mrcN(noprVal, 0)}</b></span>` : ''}${priceVal ? `<span>ส่วนต่างราคาจาก PR รวม <b class="${priceVal < 0 ? 'text-success' : 'text-danger'}">${priceVal < 0 ? '−' : '+'}฿${_mrcN(Math.abs(priceVal), 0)}</b> (ก่อน VAT · ติดลบ = ถูกกว่า PR)</span>` : ''}</div>
    ${Object.keys(byDoc).length ? Object.entries(byDoc).map(([k, xs]) => {
      const [doc, sup] = k.split('|');
      return `<div class="border rounded mb-2 overflow-hidden"><div class="px-3 py-2" style="background:#f1f5f9"><b>${_mrcEsc(doc)}</b> · ${_mrcEsc(sup || '—')} · <span class="small text-muted">${_fmtDate(String(xs[0].r.Date).slice(0, 10))}</span></div>
        <table class="table table-sm align-middle mb-0"><tbody>${xs.map(x => `<tr>
          <td style="width:34%"><code>${_mrcEsc(x.r.MaterialCode)}</code> ${_mrcEsc(x.r.MaterialName || '')}<div class="small text-muted">Lot ${_mrcEsc(x.r.Lot || '—')} · PR ${_mrcEsc(x.r.PR_Ref || '—')}</div></td>
          <td class="text-end text-nowrap" style="width:16%">${_mrcN(x.q, 3)} ${_mrcEsc(x.r.UOM || '')}<div class="small text-muted">@ ${x.c ? _mrcN(x.c, 4) : '—'}</div></td>
          <td>${x.issues.map(i => `<div class="small"><span class="badge me-1" style="background:${_MRC_TYPES[i.t][1]}">${_MRC_TYPES[i.t][0]}</span>${_mrcEsc(i.msg)}${i.val && i.t === 'price' ? ` <b class="${i.val < 0 ? 'text-success' : 'text-danger'}">(${i.val < 0 ? '−' : '+'}฿${_mrcN(Math.abs(i.val), 0)})</b>` : ''}</div>`).join('')}</td></tr>`).join('')}</tbody></table></div>`;
    }).join('') : '<div class="text-center text-success py-4"><i class="fas fa-check-circle me-1"></i>ไม่มีรายการที่ต่างจากใบขอซื้อ</div>'}
    <div class="small text-muted mt-2">จำนวน = ยอดรับสะสมทุกใบรับที่อ้าง PR นั้น (รวมเดือนอื่น) เทียบกับจำนวนที่ขอ · ราคาเทียบราคา/หน่วยในใบขอซื้อ (ทั้งคู่ก่อน VAT) ·
      "ของลูกค้าส่งมา" = ไม่มีราคา + รหัสลงท้าย C หรือซัพพลายเออร์เป็นกลุ่มสยามเวลเนส (ไม่ต้องมี PR) · รายงานนี้อ่านอย่างเดียว แก้ที่ใบรับ/ใบขอซื้อตามปกติ</div>`;
}
